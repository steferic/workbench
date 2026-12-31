//! Authenticated loopback HTTP + WebSocket bridge for `workbench daemon`.

use super::machine;
use super::protocol::{
    decode_pty_frame, encode_pty_frame, ClientMessage, ServerMessage, TAG_PTY_INPUT,
    TAG_PTY_OUTPUT, TAG_PTY_REPLAY,
};
use super::pty_stream::PtyStreamHub;
use crate::media::Library as MediaLibrary;
use anyhow::Result;
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path as AxumPath, Query, State,
    },
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use futures::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::{broadcast, mpsc, oneshot, watch};
use uuid::Uuid;

/// Requests sent from HTTP/WebSocket handlers into the single-threaded daemon
/// event loop that owns `AppState`.
pub enum DaemonRequest {
    Command {
        method: String,
        params: Value,
        /// Sent by another Mac's desktop app (see `remote::tunnel`).
        from_peer: bool,
        reply: oneshot::Sender<Result<Value, String>>,
    },
    PtyInput {
        session_id: Uuid,
        bytes: Vec<u8>,
    },
    RegisterWorkspace {
        path: String,
        name: Option<String>,
        reply: oneshot::Sender<Result<Value, String>>,
    },
    Shutdown,
}

#[derive(Clone)]
pub struct ServerState {
    pub token: Arc<String>,
    pub snapshot_rx: watch::Receiver<Arc<String>>,
    pub event_tx: broadcast::Sender<Arc<String>>,
    pub pty_hub: PtyStreamHub,
    pub req_tx: mpsc::UnboundedSender<DaemonRequest>,
    pub media_library: MediaLibrary,
}

#[derive(Deserialize, Default)]
pub(super) struct TokenQuery {
    token: Option<String>,
    /// "1" when another Mac's desktop app is connecting.
    peer: Option<String>,
}

pub(super) fn check_auth(headers: &HeaderMap, query: &TokenQuery, expected: &str) -> bool {
    if let Some(auth) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        if let Some(tok) = auth.strip_prefix("Bearer ") {
            if tok == expected {
                return true;
            }
        }
    }
    if let Some(tok) = query.token.as_deref() {
        if tok == expected {
            return true;
        }
    }
    false
}

fn cors_headers(headers: &HeaderMap) -> Vec<(header::HeaderName, HeaderValue)> {
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .filter(|o| {
            o.starts_with("tauri://")
                || o.starts_with("http://tauri.localhost")
                || o.starts_with("https://tauri.localhost")
                || o.starts_with("http://localhost:")
                || o.starts_with("http://127.0.0.1:")
                || *o == "http://localhost"
                || *o == "http://127.0.0.1"
        })
        .unwrap_or("http://localhost");
    vec![
        (
            header::ACCESS_CONTROL_ALLOW_ORIGIN,
            HeaderValue::from_str(origin).unwrap_or_else(|_| HeaderValue::from_static("*")),
        ),
        (
            header::ACCESS_CONTROL_ALLOW_METHODS,
            HeaderValue::from_static("GET, POST, OPTIONS"),
        ),
        (
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            HeaderValue::from_static("Authorization, Content-Type, Range"),
        ),
    ]
}

pub(super) fn with_cors(headers: &HeaderMap, mut resp: Response) -> Response {
    for (k, v) in cors_headers(headers) {
        resp.headers_mut().insert(k, v);
    }
    resp
}

pub async fn bind_and_spawn(
    state: ServerState,
) -> Result<(SocketAddr, tokio::task::JoinHandle<()>)> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;

    let app = Router::new()
        .route("/health", get(health_handler))
        .route("/api/cmd", post(cmd_handler).options(options_handler))
        .route("/api/workspace", post(register_workspace_handler).options(options_handler))
        .route("/api/shutdown", post(shutdown_handler).options(options_handler))
        .route("/api/media/{id}", get(media_handler))
        .route("/api/media/{id}/poster", get(media_poster_handler))
        .route("/ws", get(ws_handler))
        .route("/machine/{name}/ws", get(machine::ws))
        .route("/machine/{name}/media/{id}/{mode}", get(machine::media))
        .with_state(state);

    let handle = tokio::spawn(async move {
        if let Err(err) = axum::serve(listener, app).await {
            crate::logger::warn(format!("daemon HTTP server stopped: {err}"));
        }
    });

    Ok((addr, handle))
}

async fn options_handler(headers: HeaderMap) -> Response {
    with_cors(&headers, StatusCode::NO_CONTENT.into_response())
}

async fn health_handler(headers: HeaderMap) -> Response {
    let body = Json(json!({
        "ok": true,
        "pid": std::process::id(),
        "version": env!("CARGO_PKG_VERSION"),
    }));
    with_cors(&headers, body.into_response())
}

#[derive(Deserialize)]
struct CmdBody {
    method: String,
    #[serde(default)]
    params: Value,
}

async fn cmd_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Query(query): Query<TokenQuery>,
    Json(body): Json<CmdBody>,
) -> Response {
    if !check_auth(&headers, &query, &state.token) {
        return with_cors(&headers, StatusCode::UNAUTHORIZED.into_response());
    }
    let (tx, rx) = oneshot::channel();
    if state
        .req_tx
        .send(DaemonRequest::Command {
            method: body.method,
            params: body.params,
            from_peer: query.peer.as_deref() == Some("1"),
            reply: tx,
        })
        .is_err()
    {
        return with_cors(&headers, StatusCode::SERVICE_UNAVAILABLE.into_response());
    }
    match rx.await {
        Ok(Ok(val)) => with_cors(&headers, Json(val).into_response()),
        Ok(Err(err)) => with_cors(
            &headers,
            (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
        ),
        Err(_) => with_cors(&headers, StatusCode::INTERNAL_SERVER_ERROR.into_response()),
    }
}

#[derive(Deserialize)]
struct RegisterWorkspaceBody {
    path: String,
    #[serde(default)]
    name: Option<String>,
}

async fn register_workspace_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Query(query): Query<TokenQuery>,
    Json(body): Json<RegisterWorkspaceBody>,
) -> Response {
    if !check_auth(&headers, &query, &state.token) {
        return with_cors(&headers, StatusCode::UNAUTHORIZED.into_response());
    }
    let (tx, rx) = oneshot::channel();
    if state
        .req_tx
        .send(DaemonRequest::RegisterWorkspace {
            path: body.path,
            name: body.name,
            reply: tx,
        })
        .is_err()
    {
        return with_cors(&headers, StatusCode::SERVICE_UNAVAILABLE.into_response());
    }
    match rx.await {
        Ok(Ok(val)) => with_cors(&headers, Json(val).into_response()),
        Ok(Err(err)) => with_cors(
            &headers,
            (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
        ),
        Err(_) => with_cors(&headers, StatusCode::INTERNAL_SERVER_ERROR.into_response()),
    }
}

async fn shutdown_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Query(query): Query<TokenQuery>,
) -> Response {
    if !check_auth(&headers, &query, &state.token) {
        return with_cors(&headers, StatusCode::UNAUTHORIZED.into_response());
    }
    let _ = state.req_tx.send(DaemonRequest::Shutdown);
    with_cors(&headers, Json(json!({ "ok": true })).into_response())
}

async fn media_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Query(query): Query<TokenQuery>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    if !check_auth(&headers, &query, &state.token) {
        return with_cors(&headers, StatusCode::UNAUTHORIZED.into_response());
    }
    let Some(artifact) = state.media_library.get(&id) else {
        return with_cors(&headers, StatusCode::NOT_FOUND.into_response());
    };
    let resp = serve_file_with_range(artifact.file.path(), artifact.mime, &headers);
    with_cors(&headers, resp)
}

async fn media_poster_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Query(query): Query<TokenQuery>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    if !check_auth(&headers, &query, &state.token) {
        return with_cors(&headers, StatusCode::UNAUTHORIZED.into_response());
    }
    let Some(artifact) = state.media_library.get(&id) else {
        return with_cors(&headers, StatusCode::NOT_FOUND.into_response());
    };
    let Some(poster) = &artifact.poster else {
        return with_cors(&headers, StatusCode::NOT_FOUND.into_response());
    };
    let resp = serve_file_with_range(poster.path(), "image/jpeg", &headers);
    with_cors(&headers, resp)
}

fn serve_file_with_range(path: &std::path::Path, mime: &str, headers: &HeaderMap) -> Response {
    let Ok(mut file) = std::fs::File::open(path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(meta) = file.metadata() else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    let total = meta.len();

    if let Some(range_hdr) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        if let Some(spec) = range_hdr.strip_prefix("bytes=") {
            if let Some((start_s, end_s)) = spec.split_once('-') {
                let start: u64 = start_s.parse().unwrap_or(0);
                let end: u64 = if end_s.is_empty() {
                    total.saturating_sub(1)
                } else {
                    end_s.parse().unwrap_or(total.saturating_sub(1)).min(total.saturating_sub(1))
                };
                if start <= end && start < total {
                    let len = (end - start + 1) as usize;
                    let mut buf = vec![0u8; len];
                    if file.seek(SeekFrom::Start(start)).is_ok() && file.read_exact(&mut buf).is_ok()
                    {
                        let mut resp = (StatusCode::PARTIAL_CONTENT, buf).into_response();
                        let h = resp.headers_mut();
                        h.insert(
                            header::CONTENT_TYPE,
                            HeaderValue::from_str(mime)
                                .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
                        );
                        h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
                        if let Ok(cr) = HeaderValue::from_str(&format!("bytes {start}-{end}/{total}")) {
                            h.insert(header::CONTENT_RANGE, cr);
                        }
                        return resp;
                    }
                }
            }
        }
    }

    let mut buf = Vec::with_capacity(total as usize);
    if file.read_to_end(&mut buf).is_err() {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let mut resp = (StatusCode::OK, buf).into_response();
    let h = resp.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(mime)
            .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
    );
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    resp
}

async fn ws_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Query(query): Query<TokenQuery>,
    ws: WebSocketUpgrade,
) -> Response {
    if !check_auth(&headers, &query, &state.token) {
        return with_cors(&headers, StatusCode::UNAUTHORIZED.into_response());
    }
    let peer = query.peer.as_deref() == Some("1");
    ws.on_upgrade(move |socket| handle_ws(socket, state, peer))
}

async fn handle_ws(socket: WebSocket, state: ServerState, peer: bool) {
    let (mut ws_tx, mut ws_rx) = socket.split();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Message>();

    // Writer task drains outbound WS frames so neither snapshots nor PTY bursts
    // block command processing.
    let writer = tokio::spawn(async move {
        while let Some(msg) = out_rx.recv().await {
            if ws_tx.send(msg).await.is_err() {
                break;
            }
        }
    });

    // Send initial snapshot immediately.
    let mut snap_rx = state.snapshot_rx.clone();
    {
        let initial = snap_rx.borrow_and_update().clone();
        let initial = if peer {
            machine::for_peer(&initial)
        } else {
            (*initial).clone()
        };
        let _ = out_tx.send(Message::Text(initial.into()));
    }

    // Forward subsequent snapshots.
    let snap_out = out_tx.clone();
    let snap_task = tokio::spawn(async move {
        let mut last = String::new();
        while snap_rx.changed().await.is_ok() {
            let next = snap_rx.borrow_and_update().clone();
            if peer {
                let next = machine::for_peer(&next);
                if next != last {
                    last.clone_from(&next);
                    if snap_out.send(Message::Text(next.into())).is_err() {
                        break;
                    }
                }
                tokio::time::sleep(machine::SNAPSHOT_EVERY).await;
                continue;
            }
            if snap_out.send(Message::Text((*next).clone().into())).is_err() {
                break;
            }
        }
    });

    // Forward broadcast daemon events (toasts, blocked alerts, focus_window).
    let mut event_rx = state.event_tx.subscribe();
    let event_out = out_tx.clone();
    let event_task = tokio::spawn(async move {
        // They are about this Mac's window: raise it, split it, show a
        // preview in it. The other Mac finds out about blocked agents itself.
        if peer {
            return;
        }
        loop {
            match event_rx.recv().await {
                Ok(text) => {
                    if event_out.send(Message::Text((*text).clone().into())).is_err() {
                        break;
                    }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    });

    // Per-connection active PTY subscription tasks.
    let mut pty_subs: HashMap<Uuid, tokio::task::JoinHandle<()>> = HashMap::new();

    while let Some(Ok(msg)) = ws_rx.next().await {
        match msg {
            Message::Binary(bytes) => {
                if let Some((TAG_PTY_INPUT, session_id, payload)) = decode_pty_frame(&bytes) {
                    let _ = state.req_tx.send(DaemonRequest::PtyInput {
                        session_id,
                        bytes: payload.to_vec(),
                    });
                }
            }
            Message::Text(text) => {
                let Ok(ClientMessage::Cmd { id, method, params }) =
                    serde_json::from_str::<ClientMessage>(&text)
                else {
                    continue;
                };

                // Handle connection-local PTY subscriptions directly.
                if method == "pty.subscribe" {
                    let reply = match params
                        .get("session_id")
                        .and_then(Value::as_str)
                        .and_then(|s| Uuid::parse_str(s).ok())
                    {
                        Some(session_id) => {
                            if let Some(old) = pty_subs.remove(&session_id) {
                                old.abort();
                            }
                            // Build the replay snapshot off the reader task: a panic in the
                            // emulator must fail only this subscription, not kill the
                            // connection's command loop and freeze the desktop app.
                            let hub = state.pty_hub.clone();
                            let subscribed =
                                tokio::task::spawn_blocking(move || hub.subscribe(session_id)).await;
                            let (replay, mut live_rx) = match subscribed {
                                Ok(sub) => sub,
                                Err(err) => {
                                    crate::logger::error(format!(
                                        "pty.subscribe {session_id} failed building replay: {err}"
                                    ));
                                    let reply = ServerMessage::Res {
                                        id,
                                        ok: false,
                                        result: None,
                                        error: Some("failed to attach terminal".into()),
                                    };
                                    if let Ok(json) = serde_json::to_string(&reply) {
                                        let _ = out_tx.send(Message::Text(json.into()));
                                    }
                                    continue;
                                }
                            };
                            let sub_out = out_tx.clone();
                            let handle = tokio::spawn(async move {
                                if !replay.is_empty() {
                                    let frame = encode_pty_frame(TAG_PTY_REPLAY, session_id, &replay);
                                    if sub_out.send(Message::Binary(frame.into())).is_err() {
                                        return;
                                    }
                                }
                                loop {
                                    match live_rx.recv().await {
                                        Ok(chunk) => {
                                            let frame =
                                                encode_pty_frame(TAG_PTY_OUTPUT, session_id, &chunk);
                                            if sub_out.send(Message::Binary(frame.into())).is_err() {
                                                break;
                                            }
                                        }
                                        Err(broadcast::error::RecvError::Lagged(_)) => continue,
                                        Err(broadcast::error::RecvError::Closed) => break,
                                    }
                                }
                            });
                            pty_subs.insert(session_id, handle);
                            ServerMessage::Res {
                                id,
                                ok: true,
                                result: Some(json!({ "subscribed": true })),
                                error: None,
                            }
                        }
                        None => ServerMessage::Res {
                            id,
                            ok: false,
                            result: None,
                            error: Some("invalid session_id".into()),
                        },
                    };
                    if let Ok(json) = serde_json::to_string(&reply) {
                        let _ = out_tx.send(Message::Text(json.into()));
                    }
                    continue;
                }

                if method == "pty.unsubscribe" {
                    if let Some(session_id) = params
                        .get("session_id")
                        .and_then(Value::as_str)
                        .and_then(|s| Uuid::parse_str(s).ok())
                    {
                        if let Some(old) = pty_subs.remove(&session_id) {
                            old.abort();
                        }
                    }
                    let reply = ServerMessage::Res {
                        id,
                        ok: true,
                        result: Some(json!({ "unsubscribed": true })),
                        error: None,
                    };
                    if let Ok(json) = serde_json::to_string(&reply) {
                        let _ = out_tx.send(Message::Text(json.into()));
                    }
                    continue;
                }

                // Forward all other commands to the daemon event loop.
                let (tx, rx) = oneshot::channel();
                if state
                    .req_tx
                    .send(DaemonRequest::Command {
                        method,
                        params,
                        from_peer: peer,
                        reply: tx,
                    })
                    .is_err()
                {
                    break;
                }
                let reply_out = out_tx.clone();
                tokio::spawn(async move {
                    let msg = match rx.await {
                        Ok(Ok(val)) => ServerMessage::Res {
                            id,
                            ok: true,
                            result: Some(val),
                            error: None,
                        },
                        Ok(Err(err)) => ServerMessage::Res {
                            id,
                            ok: false,
                            result: None,
                            error: Some(err),
                        },
                        Err(_) => ServerMessage::Res {
                            id,
                            ok: false,
                            result: None,
                            error: Some("daemon busy or shutting down".into()),
                        },
                    };
                    if let Ok(json) = serde_json::to_string(&msg) {
                        let _ = reply_out.send(Message::Text(json.into()));
                    }
                });
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    for (_, handle) in pty_subs {
        handle.abort();
    }
    snap_task.abort();
    event_task.abort();
    writer.abort();
}
