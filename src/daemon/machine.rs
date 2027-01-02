//! Your other Macs in the desktop app: the connection to each one's daemon
//! (see `remote::tunnel` for the far end), and what connects and forgets them.
//!
//! The app never sees another Mac's address or token. It asks its own daemon
//! for `/machine/mbp6/ws`, and from there speaks to that Mac's daemon exactly
//! as it speaks to this one.

use super::server::{check_auth, with_cors, ServerState, TokenQuery};
use crate::app::AppState;
use crate::config::user_config::{load_user_config, save_user_config, MachineConfig};
use crate::remote::{hub, pair, peers, share, sync, transfer, tunnel};
use axum::{
    body::{Body, Bytes},
    extract::{
        ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade},
        Path, Query, State,
    },
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use futures::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_tungstenite::tungstenite::{self, protocol::WebSocketConfig};

/// Another Mac gets the project list this often at most. Terminals are not
/// part of it: their bytes go out as they come.
pub const SNAPSHOT_EVERY: Duration = Duration::from_millis(400);

const PING_EVERY: Duration = Duration::from_secs(15);
/// Three pings without an answer: it went to sleep or off the network.
const SILENCE: Duration = Duration::from_secs(45);

/// What the phone server accepts for one upload.
const MAX_UPLOAD: u64 = 25 * 1024 * 1024;

fn machine(name: &str) -> Option<MachineConfig> {
    Some(peers::get()?.config(name)?.0)
}

// ---------------------------------------------------------------------------
// The connection
// ---------------------------------------------------------------------------

pub async fn ws(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Query(query): Query<TokenQuery>,
    Path(name): Path<String>,
    ws: WebSocketUpgrade,
) -> Response {
    if !check_auth(&headers, &query, &state.token) {
        return with_cors(&headers, StatusCode::UNAUTHORIZED.into_response());
    }
    let Some(config) = machine(&name) else {
        return with_cors(&headers, StatusCode::NOT_FOUND.into_response());
    };
    ws.on_upgrade(move |socket| relay(socket, config))
}

async fn relay(mut app: WebSocket, config: MachineConfig) {
    let url = format!(
        "{}{}?t={}",
        config.url.replacen("http://", "ws://", 1),
        tunnel::PATH,
        peers::encode(&config.token)
    );
    // No Nagle: each keystroke is a small message that must not wait.
    let connecting =
        tokio_tungstenite::connect_async_with_config(&url, Some(WebSocketConfig::default()), true);
    let far = match tokio::time::timeout(Duration::from_secs(8), connecting).await {
        Ok(Ok((far, _))) => far,
        failed => {
            // Not the error itself: it can quote the url, token and all.
            let reason = match failed {
                Ok(_) => format!("{} refused the connection", config.name),
                Err(_) => format!("{} did not answer", config.name),
            };
            let close = CloseFrame {
                code: 1013,
                reason: reason.into(),
            };
            let _ = app.send(Message::Close(Some(close))).await;
            return;
        }
    };
    let (mut to_far, mut from_far) = far.split();
    let (mut to_app, mut from_app) = app.split();
    // Two tasks, so a burst of output never holds up what you type.
    let mut up = tokio::spawn(async move {
        let mut ping = tokio::time::interval(PING_EVERY);
        loop {
            let message = tokio::select! {
                message = from_app.next() => match message {
                    Some(Ok(Message::Text(text))) => {
                        tungstenite::Message::Text(text.as_str().into())
                    }
                    Some(Ok(Message::Binary(bytes))) => tungstenite::Message::Binary(bytes),
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                    Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                },
                _ = ping.tick() => tungstenite::Message::Ping(Bytes::new()),
            };
            if to_far.send(message).await.is_err() {
                break;
            }
        }
        let _ = to_far.close().await;
    });
    let mut down = tokio::spawn(async move {
        while let Ok(Some(Ok(message))) = tokio::time::timeout(SILENCE, from_far.next()).await {
            let message = match message {
                tungstenite::Message::Text(text) => Message::Text(text.as_str().into()),
                tungstenite::Message::Binary(bytes) => Message::Binary(bytes),
                tungstenite::Message::Close(_) => break,
                _ => continue,
            };
            if to_app.send(message).await.is_err() {
                break;
            }
        }
        let _ = to_app.close().await;
    });
    tokio::select! {
        _ = &mut up => down.abort(),
        _ = &mut down => up.abort(),
    }
}

/// The part of a snapshot another Mac's app shows. Themes, sounds, settings
/// and which project is selected belong to this Mac's own window.
pub fn for_peer(snapshot: &str) -> String {
    const SHOWN: [&str; 5] = [
        "version",
        "workspaces",
        "sessions",
        "media",
        "agents_config",
    ];
    let Ok(mut message) = serde_json::from_str::<Value>(snapshot) else {
        return snapshot.to_string();
    };
    if let Some(state) = message.get_mut("state").and_then(Value::as_object_mut) {
        state.retain(|key, _| SHOWN.contains(&key.as_str()));
        let agents = state.get_mut("agents_config").and_then(Value::as_array_mut);
        for agent in agents.into_iter().flatten() {
            // How this Mac fetches its API key is nobody else's to read.
            agent["api_key_cmd"] = Value::Null;
        }
    }
    message.to_string()
}

/// A preview an agent on another Mac presented, passed through with ranges
/// so video can seek.
pub async fn media(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Query(query): Query<TokenQuery>,
    Path((name, id, mode)): Path<(String, String, String)>,
) -> Response {
    if !check_auth(&headers, &query, &state.token) {
        return with_cors(&headers, StatusCode::UNAUTHORIZED.into_response());
    }
    let Some(config) = machine(&name).filter(|_| matches!(mode.as_str(), "file" | "poster")) else {
        return with_cors(&headers, StatusCode::NOT_FOUND.into_response());
    };
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let response = fetch_media(&config, &id, &mode, range)
        .await
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response());
    with_cors(&headers, response)
}

async fn fetch_media(
    config: &MachineConfig,
    id: &str,
    mode: &str,
    range: Option<&str>,
) -> anyhow::Result<Response> {
    let url = url::Url::parse(&config.url)?;
    let host = url.host_str().unwrap_or_default();
    let port = url.port().unwrap_or(80);
    let mut request = format!(
        "GET /media/{}/{mode}?t={} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n",
        peers::encode(id),
        peers::encode(&config.token)
    );
    if let Some(range) = range {
        request.push_str(&format!("Range: {range}\r\n"));
    }
    request.push_str("\r\n");
    let limit = Duration::from_secs(20);
    let connect = tokio::net::TcpStream::connect((host, port));
    let mut stream = tokio::time::timeout(limit, connect).await??;
    stream.write_all(request.as_bytes()).await?;

    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        anyhow::ensure!(head.len() < 32 * 1024, "headers too large");
        head.push(tokio::time::timeout(limit, stream.read_u8()).await??);
    }
    let mut fields = [httparse::EMPTY_HEADER; 32];
    let mut parsed = httparse::Response::new(&mut fields);
    parsed.parse(&head)?;
    let mut response = Response::builder().status(parsed.code.unwrap_or(502));
    for field in parsed.headers.iter() {
        let kept = [
            "content-type",
            "content-length",
            "content-range",
            "accept-ranges",
        ];
        if kept.contains(&field.name.to_ascii_lowercase().as_str()) {
            response = response.header(field.name, field.value);
        }
    }
    let body = futures::stream::unfold(stream, |mut stream| async move {
        let mut chunk = vec![0u8; 64 * 1024];
        match stream.read(&mut chunk).await {
            Ok(0) => None,
            Ok(read) => {
                chunk.truncate(read);
                Some((Ok(Bytes::from(chunk)), stream))
            }
            Err(err) => Some((Err(err), stream)),
        }
    });
    Ok(response.body(Body::from_stream(body))?)
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// What another Mac's app may do here: work with projects and sessions. Not
/// change this Mac's settings, or what its own window shows.
pub fn allowed(method: &str) -> bool {
    let area = method.split('.').next().unwrap_or_default();
    let window = [
        "workspace.select",
        "workspace.open_canvas",
        "session.activate",
        "session.toggle_split",
    ];
    ["pty", "session", "workspace", "todo", "parallel"].contains(&area) && !window.contains(&method)
}

/// Run a command from another Mac without moving this Mac's own window: many
/// select the project they act on, or activate what they create.
pub fn in_background<T>(state: &mut AppState, run: impl FnOnce(&mut AppState) -> T) -> T {
    let project = state.selected_workspace().map(|w| w.id);
    let session = state.active_session_id();
    let result = run(state);
    let at = |state: &AppState| {
        let id = project?;
        state.data.workspaces.iter().position(|w| w.id == id)
    };
    if let Some(at) = at(state) {
        if state.ui.selected_workspace_idx != at {
            state.ui.selected_workspace_idx = at;
            state.ws_ui_mut();
        }
        let gone = session.is_some_and(|id| state.get_session(id).is_none());
        if !gone && state.active_session_id() != session {
            state.set_active_session_id(session);
        }
    }
    result
}

/// Commands that wait on the network, to run off the event loop. `None` for
/// any other.
pub fn slow_command(
    state: &AppState,
    method: &str,
    params: &Value,
) -> Option<Box<dyn FnOnce() -> Result<Value, String> + Send>> {
    let text = |key: &str| {
        let value = params.get(key).and_then(Value::as_str).unwrap_or_default();
        value.trim().to_string()
    };
    let port = state.system.user_config.remote_port;
    Some(match method {
        "machines.discover" => Box::new(move || {
            let port = if port == 0 {
                crate::config::user_config::DEFAULT_REMOTE_PORT
            } else {
                port
            };
            pair::discover(port)
                .map(|found| json!({ "machines": found }))
                .map_err(|err| format!("{err:#}"))
        }),
        "machines.add_link" => {
            let (name, link) = (text("name"), text("link"));
            Box::new(move || {
                pair::add_link(name, &link)
                    .map(|()| json!({ "ok": true }))
                    .map_err(|err| format!("{err:#}"))
            })
        }
        "machines.upload" => {
            let (name, agent) = (text("machine"), text("agent"));
            let paths = texts(params, "paths");
            Box::new(move || {
                let sent: Result<Vec<String>, String> = paths
                    .iter()
                    .map(|path| upload(&name, &agent, path))
                    .collect();
                Ok(json!({ "paths": sent? }))
            })
        }
        "repos.overview" => {
            let fetch = params.get("fetch").and_then(Value::as_bool);
            Box::new(move || to_json(Ok(sync::overview(fetch.unwrap_or(false)))))
        }
        "repos.sync" => {
            let (key, branch, main) = (text("key"), text("branch"), text("main"));
            let macs = texts(params, "macs");
            Box::new(move || to_json(Ok(sync::sync(&key, &branch, &main, &macs))))
        }
        "repos.act" => {
            let mac = text("mac");
            let act: share::Act = serde_json::from_value(params.clone()).unwrap_or_default();
            Box::new(move || to_json(sync::act_on(&mac, &act)))
        }
        "hub.overview" => {
            let cached = params.get("cached").and_then(Value::as_bool);
            Box::new(move || {
                to_json(Ok(match cached {
                    Some(true) => hub::remembered(),
                    _ => hub::overview(),
                }))
            })
        }
        "hub.project" => {
            let folder = std::path::PathBuf::from(text("path"));
            Box::new(move || to_json(Ok(hub::project_in(&folder))))
        }
        "hub.act" => {
            let (mac, job, action) = (text("mac"), text("slug"), text("action"));
            Box::new(move || to_json(hub::act(&mac, &job, &action)))
        }
        "hub.log" => {
            let (mac, job) = (text("mac"), text("slug"));
            let number = |key: &str| params.get(key).and_then(Value::as_u64);
            let at = number("offset").zip(number("length"));
            Box::new(move || to_json(hub::log(&mac, &job, at)))
        }
        "hub.history" => {
            let (mac, job) = (text("mac"), text("slug"));
            Box::new(move || to_json(hub::history(&mac, &job)))
        }
        "hub.fix" => {
            let (mac, job) = (text("mac"), text("slug"));
            let agent = params.get("agent").and_then(Value::as_str).map(str::to_string);
            Box::new(move || to_json(hub::fix(&mac, &job, agent.as_deref())))
        }
        "hub.move" => {
            let (job, to) = (text("job"), text("to"));
            let check = params.get("check").and_then(Value::as_bool);
            Box::new(move || to_json(hub::move_job(&job, &to, None, check.unwrap_or(true))))
        }
        "files.list" => {
            let (mac, path) = (text("mac"), text("path"));
            Box::new(move || to_json(sync::list_files(&mac, &path)))
        }
        "files.copy" => {
            let (from, to) = (text("from"), text("to"));
            let paths = texts(params, "paths");
            Box::new(move || copy(&from, &paths, &to))
        }
        _ => return None,
    })
}

fn texts(params: &Value, key: &str) -> Vec<String> {
    params
        .get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|p| p.as_str().map(str::to_string))
        .collect()
}

fn to_json<T: serde::Serialize>(answer: anyhow::Result<T>) -> Result<Value, String> {
    answer
        .and_then(|answer| Ok(serde_json::to_value(answer)?))
        .map_err(|err| format!("{err:#}"))
}

/// The copy that is running, for the window to show and to stop.
struct Running {
    name: String,
    sent: u64,
    total: u64,
    stop: Arc<AtomicBool>,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

fn running() -> std::sync::MutexGuard<'static, Option<Running>> {
    RUNNING.lock().unwrap_or_else(|e| e.into_inner())
}

/// Copy files between two Macs, one copy at a time.
fn copy(from: &str, paths: &[String], to: &str) -> Result<Value, String> {
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut running = running();
        if running.is_some() {
            return Err("Another copy is still running.".into());
        }
        *running = Some(Running {
            name: String::new(),
            sent: 0,
            total: 0,
            stop: stop.clone(),
        });
    }
    /// Also when the copy panics, or no other could ever start.
    struct Done;
    impl Drop for Done {
        fn drop(&mut self) {
            *running() = None;
        }
    }
    let _done = Done;
    let copying = transfer::Copying {
        from,
        paths,
        to,
        into: None,
        stop: &stop,
    };
    let sent = copying.run(&mut |p| {
        if let Some(running) = running().as_mut() {
            if running.name != p.name {
                running.name = p.name.to_string();
            }
            running.sent = p.sent;
            running.total = p.total;
        }
    });
    match sent {
        Ok(sent) => Ok(json!({
            "paths": sent.paths,
            "folder": sent.folder,
            "bytes": sent.bytes,
        })),
        Err(_) if stop.load(Ordering::Relaxed) => Err("Stopped.".into()),
        Err(err) => Err(format!("{err:#}")),
    }
}

/// Put a file dropped on a remote terminal onto that Mac, and return its
/// path there: the path here would mean nothing to the agent.
fn upload(name: &str, agent: &str, path: &str) -> Result<String, String> {
    let config = machine(name).ok_or_else(|| format!("{name} is not connected"))?;
    let file = std::path::Path::new(path);
    let shown = file
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let meta = std::fs::metadata(file).map_err(|err| format!("{shown}: {err}"))?;
    if !meta.is_file() || meta.len() > MAX_UPLOAD {
        return Err(format!(
            "{shown} is a folder or over 25 MB. Send it with: workbench send {name} …"
        ));
    }
    let bytes = std::fs::read(file).map_err(|err| format!("{shown}: {err}"))?;
    let url = format!(
        "/api/upload?agent={}&name={}&session=1&t={}",
        peers::encode(agent),
        peers::encode(&shown),
        peers::encode(&config.token)
    );
    let response = peers::request(&config.url, "POST", &url, &[], Some(&bytes))
        .map_err(|_| format!("Could not send {shown} to {name}."))?;
    if response.status != 200 {
        return Err(format!("{name} refused {shown}: {}", response.text()));
    }
    serde_json::from_slice::<Value>(&response.body)
        .ok()
        .and_then(|body| Some(body.get("path")?.as_str()?.to_string()))
        .ok_or_else(|| format!("{name} did not say where it put {shown}"))
}

/// The commands that need no waiting. `None` when it is not one of them.
pub fn command(
    state: &mut AppState,
    method: &str,
    params: &Value,
) -> Option<Result<Value, String>> {
    let text = |key: &str| {
        params
            .get(key)
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| format!("missing `{key}`"))
    };
    let done = Ok(json!({ "ok": true }));
    Some(match method {
        "machines.pair" => (|| {
            let (name, url) = (text("name")?, text("url")?);
            let mine = state.system.remote.as_ref().map(|remote| pair::Mine {
                port: remote.config.addr.port(),
                token: remote.config.token.clone(),
            });
            pair::ask(name, url, mine);
            done
        })(),
        "machines.pair_dismiss" => {
            pair::dismiss();
            done
        }
        "machines.pair_answer" => (|| {
            let allow = params.get("allow").and_then(Value::as_bool);
            pair::decide(&text("code")?, allow.unwrap_or(false)).map_err(|err| err.to_string())?;
            done
        })(),
        "repos.make_main" => (|| {
            let now = chrono::Utc::now().timestamp().max(1) as u64;
            let mut config = load_user_config();
            config.sync_main_since = now;
            save_user_config(&config).map_err(|err| err.to_string())?;
            state.system.user_config.sync_main_since = now;
            done
        })(),
        "files.progress" => Ok(match running().as_ref() {
            Some(r) => json!({ "name": r.name, "sent": r.sent, "total": r.total }),
            None => Value::Null,
        }),
        "files.stop" => {
            if let Some(running) = running().as_ref() {
                running.stop.store(true, Ordering::Relaxed);
            }
            done
        }
        "machines.remove" => (|| {
            let name = text("name")?;
            edit_machines(state, |machines| machines.retain(|m| m.name != name))?;
            peers::disconnect(&name);
            done
        })(),
        _ => return None,
    })
}

/// Save the Macs that finished connecting since the last tick.
pub fn save_connected(state: &mut AppState) -> bool {
    let connected = pair::take_connected();
    if connected.is_empty() {
        return false;
    }
    let mut names = Vec::new();
    let saved = edit_machines(state, |machines| {
        names = connected
            .into_iter()
            .map(|machine| pair::merge(machines, machine))
            .collect();
    });
    if let Err(err) = saved {
        crate::logger::warn(format!("could not save the connected Macs: {err}"));
    }
    for machine in &state.system.user_config.machines {
        if names.contains(&machine.name) {
            peers::connect(machine.clone());
        }
    }
    true
}

/// Change the list of Macs in the config file, from what is on disk: you may
/// have edited it since this daemon started.
fn edit_machines(
    state: &mut AppState,
    edit: impl FnOnce(&mut Vec<MachineConfig>),
) -> Result<(), String> {
    let mut config = load_user_config();
    edit(&mut config.machines);
    state.system.user_config.machines = config.machines.clone();
    save_user_config(&config).map_err(|err| err.to_string())
}

// ---------------------------------------------------------------------------
// Agents there that need you
// ---------------------------------------------------------------------------

/// Notices when an agent on another Mac stops to wait for you.
#[derive(Default)]
pub struct Watch {
    blocked: HashSet<String>,
    checked: Option<Instant>,
}

impl Watch {
    /// The `agent_blocked` events to send for what changed since last time.
    pub fn newly_blocked(&mut self) -> Vec<Value> {
        // The lists are read every two seconds; copying them on each tick
        // would find nothing new.
        if self
            .checked
            .is_some_and(|at| at.elapsed() < Duration::from_secs(1))
        {
            return Vec::new();
        }
        self.checked = Some(Instant::now());
        self.update(crate::app::machines::rows())
    }

    fn update(&mut self, rows: Vec<crate::app::machines::Row>) -> Vec<Value> {
        let blocked: Vec<_> = rows
            .into_iter()
            .filter(|row| row.agent.status == "blocked")
            .collect();
        let events = blocked
            .iter()
            .filter(|row| !self.blocked.contains(&row.key()))
            .map(|row| {
                let agent = &row.agent;
                json!({
                    "machine": row.machine,
                    "workspace_name": peers::project_name(&agent.project, &row.machine),
                    "label": agent.alias.as_ref().unwrap_or(&agent.provider),
                    "reason": agent.reason,
                })
            })
            .collect();
        self.blocked = blocked.iter().map(|row| row.key()).collect();
        events
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AgentType, Session, Workspace};

    #[test]
    fn another_mac_gets_projects_but_not_this_macs_settings() {
        let sent = for_peer(
            r#"{"type":"snapshot","state":{"version":"1","workspaces":[1],"sessions":{},
                "phone_url":"http://x/?t=secret","theme":{},"selected_workspace_id":"a",
                "agents_config":[{"command":"claude","api_key_cmd":"cat ~/secret"}]}}"#,
        );
        assert!(sent.contains(r#""type":"snapshot""#) && sent.contains(r#""workspaces":[1]"#));
        assert!(sent.contains("claude"));
        assert!(!sent.contains("secret") && !sent.contains("theme") && !sent.contains("selected"));

        for method in ["pty.input", "session.create", "session.diff", "todo.add"] {
            assert!(allowed(method), "{method}");
        }
        for method in [
            "daemon.shutdown",
            "config.save_agents",
            "machines.remove",
            "theme.set",
            "session.activate",
            "workspace.select",
            "files.copy",
            "repos.sync",
        ] {
            assert!(!allowed(method), "{method}");
        }
    }

    #[test]
    fn a_command_from_another_mac_leaves_this_window_where_it_was() {
        let mut state = AppState::default();
        let (here, there) = (
            Workspace::new("here".into(), "/tmp/a".into()),
            Workspace::new("there".into(), "/tmp/b".into()),
        );
        let (mine, theirs) = (
            Session::new(here.id, AgentType::Claude, false),
            Session::new(there.id, AgentType::Claude, false),
        );
        let (here_id, there_id, mine_id, theirs_id) = (here.id, there.id, mine.id, theirs.id);
        state.add_workspace(here);
        state.add_workspace(there);
        state.add_session(mine);
        state.add_session(theirs);
        let index = |state: &AppState, id| {
            state
                .data
                .workspaces
                .iter()
                .position(|w| w.id == id)
                .unwrap()
        };
        state.ui.selected_workspace_idx = index(&state, here_id);
        state.set_active_session_id(Some(mine_id));

        in_background(&mut state, |state| {
            state.ui.selected_workspace_idx = index(state, there_id);
            state.set_active_session_id(Some(theirs_id));
        });
        assert_eq!(state.selected_workspace().unwrap().id, here_id);
        assert_eq!(state.active_session_id(), Some(mine_id));
    }

    #[test]
    fn you_hear_once_about_each_agent_that_needs_you() {
        let row = |id: &str, status: &str| crate::app::machines::Row {
            machine: "mbp6".into(),
            agent: crate::remote::AgentView {
                id: id.into(),
                status: status.into(),
                project: "zeta".into(),
                provider: "codex".into(),
                ..Default::default()
            },
            loaded: false,
        };
        let mut watch = Watch::default();
        assert!(watch.update(vec![row("a", "working")]).is_empty());
        let events = watch.update(vec![row("a", "blocked"), row("b", "idle")]);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["workspace_name"], "zeta @ mbp6");
        assert_eq!(events[0]["label"], "codex");
        assert!(watch.update(vec![row("a", "blocked")]).is_empty());
        assert!(watch.update(vec![row("a", "working")]).is_empty());
        assert_eq!(watch.update(vec![row("a", "blocked")]).len(), 1);
    }
}
