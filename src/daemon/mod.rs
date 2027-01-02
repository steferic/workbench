//! Headless Workbench daemon (`workbench daemon`) and local client helpers.
//!
//! Runs the full Workbench orchestration core (`AppState`, PTYs, worktrees,
//! comms, TODO queue, jobs, servers, control socket, Tailscale phone server,
//! media library, repo map canvas) without touching a host terminal, exposing
//! an authenticated loopback HTTP + WebSocket bridge for desktop clients.

pub mod diff;
mod machine;
pub mod protocol;
pub mod pty_stream;
pub mod server;

use crate::agent_status::Activity;
use crate::app::{
    process_action, process_startup_queue, queue_selected_workspace_sessions,
    start_workspace_sessions, Action, AppState,
};
use crate::audio::{AudioPlayer, LoopingAudio, Radio};
use crate::models::{AgentType, SessionStatus, Workspace};
use crate::persistence;
use crate::pty::PtyManager;
use crate::theme::ThemeMode;
use anyhow::{bail, Context, Result};
use protocol::{build_snapshot, DaemonInfo, ServerMessage};
use pty_stream::PtyStreamHub;
use serde_json::{json, Value};
use server::{DaemonRequest, ServerState};
use std::collections::HashSet;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, mpsc, watch};
use uuid::Uuid;

const WRTI_STREAM_URL: &str = "https://wrti-live.streamguys1.com/classical-mp3";
const OCEAN_WAV: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/assets/sounds/ocean_waterside.wav"
);
const CHIMES_WAV: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/assets/sounds/wind_chimes.wav");
const RAIN_WAV: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/assets/sounds/rainforest_rain.wav"
);

pub fn runtime_dir() -> Result<PathBuf> {
    let root = dirs::config_dir()
        .context("no config directory")?
        .join("workbench");
    let dir = root.join("runtime");
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&dir)?;
    }
    #[cfg(not(unix))]
    {
        std::fs::create_dir_all(&dir)?;
    }
    Ok(dir)
}

pub fn daemon_info_path() -> Result<PathBuf> {
    Ok(runtime_dir()?.join("daemon.json"))
}

pub fn pty_snapshots_dir() -> Result<PathBuf> {
    Ok(runtime_dir()?.join("pty-snapshots"))
}

fn all_session_ids(state: &AppState) -> HashSet<Uuid> {
    state
        .data
        .sessions
        .values()
        .flatten()
        .map(|s| s.id)
        .collect()
}

fn write_daemon_info(info: &DaemonInfo) -> Result<()> {
    let path = daemon_info_path()?;
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_vec_pretty(info)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)?;
        f.write_all(&json)?;
        f.sync_all()?;
    }
    #[cfg(not(unix))]
    {
        std::fs::write(&tmp, &json)?;
    }
    std::fs::rename(tmp, path)?;
    Ok(())
}

fn remove_daemon_info_if_mine(pid: u32) {
    if let Ok(path) = daemon_info_path() {
        if let Ok(raw) = std::fs::read(&path) {
            if let Ok(info) = serde_json::from_slice::<DaemonInfo>(&raw) {
                if info.pid == pid {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
    }
}

pub fn read_daemon_info() -> Option<DaemonInfo> {
    let path = daemon_info_path().ok()?;
    let raw = std::fs::read(path).ok()?;
    serde_json::from_slice(&raw).ok()
}

/// Minimal synchronous loopback HTTP helper so CLI commands (`workbench .`,
/// `workbench daemon status/stop`, `workbench capture/type/run`) need no
/// external HTTP client dependency.
fn loopback_http_timeout(
    port: u16,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: Option<&[u8]>,
    timeout: Duration,
) -> Result<(u16, String)> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(500))?;
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(Duration::from_secs(3)))?;

    let body_bytes = body.unwrap_or(&[]);
    let mut req = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\nContent-Length: {}\r\n",
        body_bytes.len()
    );
    if !body_bytes.is_empty() {
        req.push_str("Content-Type: application/json\r\n");
    }
    if let Some(tok) = token {
        req.push_str(&format!("Authorization: Bearer {tok}\r\n"));
    }
    req.push_str("\r\n");

    stream.write_all(req.as_bytes())?;
    if !body_bytes.is_empty() {
        stream.write_all(body_bytes)?;
    }
    stream.flush()?;

    let mut resp = String::new();
    stream.read_to_string(&mut resp)?;
    let status = resp
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(0);
    let body_out = resp
        .split_once("\r\n\r\n")
        .map(|(_, b)| b.to_string())
        .unwrap_or_default();
    Ok((status, body_out))
}

fn loopback_http(
    port: u16,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: Option<&[u8]>,
) -> Result<(u16, String)> {
    loopback_http_timeout(port, method, path, token, body, Duration::from_secs(3))
}

/// Invoke an authenticated daemon command via `POST /api/cmd`.
pub fn call_daemon_cmd(method: &str, params: Value, timeout: Duration) -> Result<Value> {
    let Some(info) = running_info() else {
        bail!("workbench daemon is not running (launch the desktop app or run `workbench daemon start`)");
    };
    let payload = serde_json::to_vec(&json!({
        "method": method,
        "params": params,
    }))?;
    let (status, body) = loopback_http_timeout(
        info.port,
        "POST",
        "/api/cmd",
        Some(&info.token),
        Some(&payload),
        timeout,
    )?;
    if status != 200 {
        if let Ok(val) = serde_json::from_str::<Value>(&body) {
            if let Some(err) = val.get("error").and_then(Value::as_str) {
                bail!("{err}");
            }
        }
        bail!("daemon command `{method}` failed (HTTP {status}): {body}");
    }
    serde_json::from_str(&body).context("parse daemon command response")
}

/// Returns `Some(DaemonInfo)` if a live daemon responds on its advertised port.
pub fn running_info() -> Option<DaemonInfo> {
    let info = read_daemon_info()?;
    let (status, body) = loopback_http(info.port, "GET", "/health", None, None).ok()?;
    if status != 200 {
        return None;
    }
    let val: Value = serde_json::from_str(&body).ok()?;
    if val.get("ok").and_then(Value::as_bool) == Some(true)
        && val.get("pid").and_then(Value::as_u64) == Some(info.pid as u64)
    {
        Some(info)
    } else {
        None
    }
}

/// Ensure a background `workbench daemon` is running, spawning one detached if needed.
pub fn ensure_running(initial_workspace: Option<&Path>) -> Result<DaemonInfo> {
    if let Some(info) = running_info() {
        if let Some(ws) = initial_workspace {
            let _ = register_workspace(&info, ws, None);
        }
        return Ok(info);
    }

    let exe = std::env::current_exe().context("locate workbench executable")?;
    let mut cmd = std::process::Command::new(exe);
    crate::pty::sanitize_std_command_env(&mut cmd);
    cmd.arg("daemon").arg("run");
    if let Some(ws) = initial_workspace {
        cmd.arg("--workspace").arg(ws);
    }
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
    }
    cmd.spawn().context("spawn workbench daemon")?;

    let deadline = Instant::now() + Duration::from_secs(6);
    while Instant::now() < deadline {
        if let Some(info) = running_info() {
            return Ok(info);
        }
        std::thread::sleep(Duration::from_millis(60));
    }
    bail!("timed out waiting for workbench daemon to start")
}

pub fn register_workspace(info: &DaemonInfo, path: &Path, name: Option<&str>) -> Result<Value> {
    let abs = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()?.join(path)
    };
    let payload = serde_json::to_vec(&json!({
        "path": abs.display().to_string(),
        "name": name,
    }))?;
    let (status, body) = loopback_http(
        info.port,
        "POST",
        "/api/workspace",
        Some(&info.token),
        Some(&payload),
    )?;
    if status != 200 {
        bail!("daemon rejected workspace registration ({status}): {body}");
    }
    Ok(serde_json::from_str(&body).unwrap_or(json!({ "ok": true })))
}

/// Add a project without this Mac's own window jumping to it: another Mac
/// put it here.
pub fn open_quietly(path: &Path) -> Result<()> {
    let info = running_info().context("Workbench is not running")?;
    let body = serde_json::to_vec(&json!({
        "method": "workspace.add",
        "params": { "path": path.display().to_string() },
    }))?;
    let (status, body) = loopback_http_timeout(
        info.port,
        "POST",
        "/api/cmd?peer=1",
        Some(&info.token),
        Some(&body),
        Duration::from_secs(15),
    )?;
    if status != 200 {
        bail!("{body}");
    }
    Ok(())
}

pub fn stop_daemon() -> Result<bool> {
    let Some(info) = running_info() else {
        return Ok(false);
    };
    let (status, _) = loopback_http(info.port, "POST", "/api/shutdown", Some(&info.token), None)?;
    if status != 200 {
        bail!("failed to request daemon shutdown (HTTP {status})");
    }
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if running_info().is_none() {
            return Ok(true);
        }
        std::thread::sleep(Duration::from_millis(80));
    }
    Ok(true)
}

/// Returns true when the current shell is a remote SSH or headless session
/// where the TUI is the right default instead of a desktop window.
pub fn is_headless_or_ssh() -> bool {
    if std::env::var_os("SSH_CONNECTION").is_some()
        || std::env::var_os("SSH_TTY").is_some()
        || std::env::var_os("SSH_CLIENT").is_some()
    {
        return true;
    }
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("DISPLAY").is_none() && std::env::var_os("WAYLAND_DISPLAY").is_none() {
            return true;
        }
    }
    false
}

/// Locate the Tauri `workbench-desktop` executable if installed or built locally.
pub fn find_desktop_binary() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("WORKBENCH_DESKTOP_BIN") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }

    let bin_name = if cfg!(windows) {
        "workbench-desktop.exe"
    } else {
        "workbench-desktop"
    };

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let sibling = dir.join(bin_name);
            if sibling.is_file() {
                return Some(sibling);
            }
        }
        // Development repo layout: target/{debug,release}/workbench
        for ancestor in exe.ancestors().skip(1).take(5) {
            let base = ancestor.join("workbench-desktop").join("src-tauri").join("target");
            for rel in [
                format!("release/bundle/macos/Workbench.app/Contents/MacOS/{bin_name}"),
                format!("release/{bin_name}"),
                format!("debug/{bin_name}"),
            ] {
                let candidate = base.join(rel);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let mut app_candidates = vec![PathBuf::from(
            "/Applications/Workbench.app/Contents/MacOS/workbench-desktop",
        )];
        if let Some(home) = dirs::home_dir() {
            app_candidates.push(
                home.join("Applications/Workbench.app/Contents/MacOS/workbench-desktop"),
            );
        }
        for c in app_candidates {
            if c.is_file() {
                return Some(c);
            }
        }
    }

    if let Ok(path_env) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_env) {
            let candidate = dir.join(bin_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

/// Ensure the daemon is running, register `workspace`, and launch/focus the
/// Tauri desktop app. Returns `Ok(false)` when running headless/SSH or when
/// no desktop binary is installed (so the CLI falls back cleanly to the TUI).
pub fn launch_desktop(workspace: Option<&Path>) -> Result<bool> {
    if is_headless_or_ssh() {
        return Ok(false);
    }
    let Some(desktop_bin) = find_desktop_binary() else {
        return Ok(false);
    };

    let abs_ws = match workspace {
        Some(p) => {
            let full = if p.is_absolute() {
                p.to_path_buf()
            } else {
                std::env::current_dir()?.join(p)
            };
            Some(full.canonicalize().unwrap_or(full))
        }
        None => None,
    };

    let _info = ensure_running(abs_ws.as_deref())?;

    let mut cmd = std::process::Command::new(&desktop_bin);
    if let Some(ws) = &abs_ws {
        cmd.arg("--workspace").arg(ws);
    }
    if let Ok(exe) = std::env::current_exe() {
        cmd.env("WORKBENCH_BIN", exe);
    }
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
    }
    cmd.spawn()
        .with_context(|| format!("launch desktop client {}", desktop_bin.display()))?;
    Ok(true)
}

fn new_daemon_token() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn serialize_snapshot(state: &AppState) -> Arc<String> {
    let msg = ServerMessage::Snapshot {
        state: Box::new(build_snapshot(state)),
    };
    Arc::new(serde_json::to_string(&msg).unwrap_or_else(|_| "{}".into()))
}

fn emit_event(tx: &broadcast::Sender<Arc<String>>, event: &str, data: Value) {
    let msg = ServerMessage::Event {
        event: event.to_string(),
        data,
    };
    if let Ok(text) = serde_json::to_string(&msg) {
        let _ = tx.send(Arc::new(text));
    }
}

/// Run the headless Workbench daemon until asked to shut down or signaled.
pub async fn run_daemon(initial_workspace: Option<PathBuf>) -> Result<()> {
    crate::lifecycle::note_boot();
    crate::lifecycle::watch_termination();

    let mut state = AppState::new();
    let pty_hub = PtyStreamHub::new();
    state.system.pty_stream_hub = Some(pty_hub.clone());
    state.system.helpers = crate::helpers::Runtime::start();
    // Default desktop geometry so sessions spawned before a window connects
    // get a reasonable initial terminal size (updated immediately by xterm.js).
    state.system.terminal_size = (120, 36);
    state.ui.output_pane_area = Some((0, 0, 122, 38));

    match persistence::load() {
        Ok(persisted) => {
            state.data.workspaces = persisted.workspaces;
            state.data.sessions = persisted.sessions;
            Workspace::ensure_global(&mut state.data.workspaces);
            for (ws_id, content) in persisted.notepad_content {
                state.load_notepad_content(ws_id, content);
            }
            let visual_order = state.workspace_visual_order();
            if let Some(&first_idx) = visual_order.first() {
                state.ui.selected_workspace_idx = first_idx;
            }
            state.ws_ui_mut();
        }
        Err(_) => {
            Workspace::ensure_global(&mut state.data.workspaces);
        }
    }

    if let Some(global) = state.data.workspaces.iter().find(|w| w.global) {
        if let Err(err) = crate::comms::ensure_workspace_instructions(&global.path, true) {
            crate::logger::warn(format!("failed to write global brief: {err}"));
        }
    }

    if let Ok(config) = persistence::load_config() {
        state.ui.banner_visible = config.banner_visible;
        state.ui.layout.left_panel_ratio = config.left_panel_ratio;
        state.ui.layout.workspace_ratio = config.workspace_ratio;
        state.ui.layout.sessions_ratio = config.sessions_share();
        state.ui.layout.output_split_ratio = config.output_split_ratio;
        state.ui.theme_mode = config.theme_mode;
        state.ui.selected_theme = config.theme_mode;
    }

    if let Some(path) = initial_workspace {
        let _ = register_or_select_workspace(&mut state, &path, None);
    }

    // Rehydrate terminal scrollback snapshots persisted before the previous
    // daemon exit so panes retain their prior screen/scrollback across restarts.
    let snapshots_dir = pty_snapshots_dir().ok();
    if let Some(dir) = snapshots_dir.as_deref() {
        let valid_ids = all_session_ids(&state);
        let restored = pty_hub.load_snapshots(dir, &valid_ids);
        if restored > 0 {
            crate::logger::info(format!("restored {restored} PTY scrollback snapshot(s)"));
        }
    }

    let (action_tx, mut action_rx) = mpsc::unbounded_channel::<Action>();
    let (pty_tx, mut pty_rx) = mpsc::channel::<Action>(256);
    let (req_tx, mut req_rx) = mpsc::unbounded_channel::<DaemonRequest>();
    let pty_manager = PtyManager::new_native();

    // Start persisted sessions for the selected workspace.
    queue_selected_workspace_sessions(&mut state);
    if state.active_session_id().is_none() {
        let first_agent_id = state
            .selected_workspace()
            .and_then(|ws| state.data.sessions.get(&ws.id))
            .and_then(|sessions| sessions.iter().find(|s| !s.agent_type.is_terminal()))
            .map(|s| s.id);
        if let Some(id) = first_agent_id {
            state.set_active_session_id(Some(id));
        }
    }

    let token = Arc::new(new_daemon_token());
    let initial_snap = serialize_snapshot(&state);
    let (snapshot_tx, snapshot_rx) = watch::channel(initial_snap);
    let (event_tx, _) = broadcast::channel::<Arc<String>>(128);
    let media_library = state
        .system
        .remote_state
        .lock()
        .map(|s| s.media_library.clone())
        .unwrap_or_default();

    let (addr, server_handle) = server::bind_and_spawn(ServerState {
        token: token.clone(),
        snapshot_rx,
        event_tx: event_tx.clone(),
        pty_hub: pty_hub.clone(),
        req_tx,
        media_library,
    })
    .await?;

    let pid = std::process::id();
    let info = DaemonInfo {
        pid,
        port: addr.port(),
        token: (*token).clone(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        commit: option_env!("WORKBENCH_COMMIT").map(str::to_string),
    };
    write_daemon_info(&info)?;
    crate::remote::tunnel::offer(info.port, &info.token);
    crate::logger::warn(format!("workbench daemon listening on 127.0.0.1:{}", addr.port()));

    let alerts = event_tx.clone();
    crate::remote::hub::watch(move |title, lines| {
        // A window of this Mac; another Mac's connection takes no events.
        let heard = alerts.receiver_count() > 0;
        if heard {
            emit_event(&alerts, "hub_alert", json!({ "title": title, "lines": lines }));
        }
        heard
    });

    let mut audio_player: Option<AudioPlayer> = None;
    let mut audio_was_playing = false;
    let mut radio = Radio::new(WRTI_STREAM_URL);
    let mut ocean = LoopingAudio::new(OCEAN_WAV);
    let mut chimes = LoopingAudio::new(CHIMES_WAV);
    let mut rain = LoopingAudio::new(RAIN_WAV);

    let mut tick_interval = tokio::time::interval(Duration::from_millis(80));
    tick_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    let mut last_snap_push = Instant::now();
    let mut last_pty_snapshot_save = Instant::now();
    let mut snap_dirty = true;
    let mut known_blocked: HashSet<Uuid> = HashSet::new();
    let mut other_macs = machine::Watch::default();
    let mut last_active_media: Option<String> = None;

    loop {
        tokio::select! {
            biased;

            Some(req) = req_rx.recv() => {
                match req {
                    DaemonRequest::PtyInput { session_id, bytes } => {
                        let _ = process_action(
                            &mut state,
                            Action::SendInput(session_id, bytes),
                            &pty_manager,
                            &action_tx,
                            &pty_tx,
                        );
                    }
                    DaemonRequest::RegisterWorkspace { path, name, reply } => {
                        let res = register_or_select_workspace(&mut state, Path::new(&path), name.as_deref())
                            .map(|ws_id| {
                                start_workspace_sessions(&mut state, &pty_manager, &pty_tx);
                                emit_event(&event_tx, "focus_window", json!({ "workspace_id": ws_id }));
                                json!({ "workspace_id": ws_id })
                            });
                        let _ = reply.send(res);
                        snap_dirty = true;
                    }
                    DaemonRequest::Command { method, params, from_peer, reply } => {
                        if from_peer && !machine::allowed(&method) {
                            let _ = reply.send(Err(format!(
                                "`{method}` only works in the window of that Mac"
                            )));
                            continue;
                        }
                        if let Some(run) = machine::slow_command(&state, &method, &params) {
                            tokio::task::spawn_blocking(move || {
                                let _ = reply.send(run());
                            });
                            continue;
                        }
                        // Offload git diff computation to tokio's blocking thread pool so
                        // large diffs never freeze the daemon event loop or live PTY streams.
                        if method == "session.diff" || method == "session.diff_file" {
                            let resolved = uuid_param(&params, "session_id").and_then(|session_id| {
                                let session = state
                                    .get_session(session_id)
                                    .ok_or_else(|| "session not found".to_string())?;
                                session
                                    .worktree_path
                                    .clone()
                                    .or_else(|| session.helper_workdir.clone())
                                    .or_else(|| {
                                        state
                                            .get_workspace(session.workspace_id)
                                            .map(|w| w.path.clone())
                                    })
                                    .ok_or_else(|| "workspace directory not found".to_string())
                            });
                            match resolved {
                                Err(err) => {
                                    let _ = reply.send(Err(err));
                                }
                                Ok(dir) => {
                                    let mode = params
                                        .get("mode")
                                        .and_then(Value::as_str)
                                        .unwrap_or("working")
                                        .to_string();
                                    let method_owned = method.clone();
                                    let path_opt = params
                                        .get("path")
                                        .and_then(Value::as_str)
                                        .map(str::to_string);
                                    let max_lines = params
                                        .get("max_lines")
                                        .and_then(Value::as_u64)
                                        .map(|n| n as usize);
                                    tokio::task::spawn_blocking(move || {
                                        let res = if method_owned == "session.diff_file" {
                                            match path_opt {
                                                Some(p) => diff::compute_file_diff(
                                                    &dir,
                                                    &mode,
                                                    &p,
                                                    max_lines,
                                                )
                                                .and_then(|f| {
                                                    serde_json::to_value(f)
                                                        .map_err(|e| e.to_string())
                                                }),
                                                None => Err("missing `path`".to_string()),
                                            }
                                        } else {
                                            diff::compute_diff_summary(&dir, &mode).and_then(|d| {
                                                serde_json::to_value(d)
                                                    .map_err(|e| e.to_string())
                                            })
                                        };
                                        let _ = reply.send(res);
                                    });
                                }
                            }
                            continue;
                        }

                        let run = |state: &mut AppState| {
                            handle_command(
                                state,
                                &method,
                                &params,
                                &pty_manager,
                                &action_tx,
                                &pty_tx,
                                &event_tx,
                            )
                        };
                        let res = if from_peer {
                            machine::in_background(&mut state, run)
                        } else {
                            run(&mut state)
                        };
                        let _ = reply.send(res);
                        snap_dirty = true;
                    }
                    DaemonRequest::Shutdown => {
                        state.system.should_quit = true;
                    }
                }
            }

            Some(action) = pty_rx.recv() => {
                let is_pty = matches!(&action, Action::PtyOutput(_, _));
                if let Err(err) = process_action(&mut state, action, &pty_manager, &action_tx, &pty_tx) {
                    crate::logger::warn(format!("daemon pty action failed: {err:#}"));
                }
                if is_pty {
                    for _ in 0..64 {
                        match pty_rx.try_recv() {
                            Ok(next) => {
                                let _ = process_action(&mut state, next, &pty_manager, &action_tx, &pty_tx);
                            }
                            Err(_) => break,
                        }
                    }
                } else {
                    snap_dirty = true;
                }
            }

            Some(action) = action_rx.recv() => {
                if let Err(err) = process_action(&mut state, action, &pty_manager, &action_tx, &pty_tx) {
                    crate::logger::warn(format!("daemon action failed: {err:#}"));
                }
                snap_dirty = true;
            }

            _ = tick_interval.tick() => {
                if let Err(err) = process_action(&mut state, Action::Tick, &pty_manager, &action_tx, &pty_tx) {
                    crate::logger::warn(format!("daemon tick failed: {err:#}"));
                }
                snap_dirty = true;
            }
        }

        if !state.system.should_quit && !state.system.startup_queue.is_empty() {
            process_startup_queue(&mut state, &pty_manager, &pty_tx, &action_tx);
            snap_dirty = true;
        }

        // Sync OSC 7577 resume hints reported by live PTYs onto persisted Session records.
        let mut resume_updates: Vec<(Uuid, Option<crate::resume::ResumeHint>)> = Vec::new();
        for (sid, handle) in &state.system.pty_handles {
            if let Some(hint) = handle.reported_resume() {
                let changed = state
                    .get_session(*sid)
                    .map(|s| s.resume_hint.as_ref().map(|h| (&h.argv, &h.cwd)) != Some((&hint.argv, &hint.cwd)))
                    .unwrap_or(false);
                if changed {
                    resume_updates.push((*sid, Some(hint)));
                }
            }
        }
        if !resume_updates.is_empty() {
            for (sid, hint) in resume_updates {
                if let Some(session) = state.get_session_mut(sid) {
                    session.resume_hint = hint;
                }
            }
            state.system.state_dirty = true;
            snap_dirty = true;
        }

        crate::app::handlers::flush_dirty_state(&mut state, &action_tx, false);

        // Emit native-notification events when an agent transitions into `blocked`.
        let mut current_blocked = HashSet::new();
        for (ws_id, list) in &state.data.sessions {
            let ws_name = state
                .get_workspace(*ws_id)
                .map(|w| w.name.clone())
                .unwrap_or_default();
            for s in list {
                if s.status == SessionStatus::Running {
                    if let Some(report) = state.effective_status(s.id) {
                        if matches!(report.activity, Activity::NeedsAttention(_)) {
                            current_blocked.insert(s.id);
                            if !known_blocked.contains(&s.id) {
                                emit_event(
                                    &event_tx,
                                    "agent_blocked",
                                    json!({
                                        "session_id": s.id,
                                        "workspace_id": ws_id,
                                        "workspace_name": ws_name,
                                        "label": state.session_label(s.id),
                                        "reason": report.reason,
                                    }),
                                );
                            }
                        }
                    }
                }
            }
        }
        known_blocked = current_blocked;
        for event in other_macs.newly_blocked() {
            emit_event(&event_tx, "agent_blocked", event);
        }
        if machine::save_connected(&mut state) {
            snap_dirty = true;
        }

        // Notify desktop UI when a new media preview becomes active.
        let active_media = state
            .ui
            .media_preview
            .as_ref()
            .map(|p| p.artifact.view.id.clone());
        if active_media != last_active_media {
            if let Some(id) = &active_media {
                emit_event(&event_tx, "media_presented", json!({ "id": id }));
            }
            last_active_media = active_media;
        }

        // Publish updated desktop snapshot at up to ~10 Hz (or immediately after commands).
        if snap_dirty && last_snap_push.elapsed() >= Duration::from_millis(100) {
            let next = serialize_snapshot(&state);
            if *snapshot_tx.borrow() != next {
                let _ = snapshot_tx.send(next);
            }
            last_snap_push = Instant::now();
            snap_dirty = false;
        }

        // Sync ambient audio players.
        if state.system.brown_noise_playing != audio_was_playing {
            if state.system.brown_noise_playing {
                if audio_player.is_none() {
                    audio_player = AudioPlayer::new().ok();
                }
                if let Some(ref player) = audio_player {
                    player.play();
                }
            } else if let Some(ref player) = audio_player {
                player.pause();
            }
            audio_was_playing = state.system.brown_noise_playing;
        }
        radio.sync(state.system.classical_radio_playing);
        ocean.sync(state.system.ocean_waves_playing);
        chimes.sync(state.system.wind_chimes_playing);
        rain.sync(state.system.rainforest_rain_playing);

        if let Some(notice) = crate::lifecycle::termination_notice() {
            crate::logger::warn(format!("daemon shutting down on {notice}"));
            state.system.should_quit = true;
        }

        if let Some(dir) = snapshots_dir.as_deref() {
            if last_pty_snapshot_save.elapsed() >= Duration::from_secs(30) {
                let valid_ids = all_session_ids(&state);
                pty_hub.save_snapshots(dir, &valid_ids, true);
                last_pty_snapshot_save = Instant::now();
            }
        }

        if state.system.should_quit {
            radio.stop();
            ocean.kill();
            chimes.kill();
            rain.kill();
            break;
        }
    }

    server_handle.abort();
    remove_daemon_info_if_mine(pid);
    if let Some(dir) = snapshots_dir.as_deref() {
        let valid_ids = all_session_ids(&state);
        pty_hub.save_snapshots(dir, &valid_ids, false);
    }
    crate::app::cleanup::shutdown(&mut state);
    state.system.helpers.recover();
    crate::app::comms_tick::retire_all(&mut state);
    if let Some(save) = state.system.state_save.take() {
        let _ = save.await;
    }
    state.system.state_dirty = true;
    crate::app::handlers::flush_dirty_state(&mut state, &action_tx, true);
    crate::media::flush_cleanup(&mut state);
    crate::lifecycle::note_clean_exit();
    Ok(())
}

fn register_or_select_workspace(
    state: &mut AppState,
    path: &Path,
    name: Option<&str>,
) -> Result<Uuid, String> {
    let abs = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|e| e.to_string())?
            .join(path)
    };
    let canonical = abs.canonicalize().unwrap_or(abs);
    if !canonical.exists() || !canonical.is_dir() {
        return Err(format!("not a directory: {}", canonical.display()));
    }

    if let Some(idx) = state
        .data
        .workspaces
        .iter()
        .position(|w| w.path == canonical)
    {
        state.ui.selected_workspace_idx = idx;
        state.ws_ui_mut();
        return Ok(state.data.workspaces[idx].id);
    }

    let mut ws = Workspace::from_path(canonical);
    if let Some(custom) = name.filter(|s| !s.trim().is_empty()) {
        ws.name = custom.trim().to_string();
    }
    let id = ws.id;
    state.add_workspace(ws);
    if let Some(idx) = state.data.workspaces.iter().position(|w| w.id == id) {
        state.ui.selected_workspace_idx = idx;
        state.ws_ui_mut();
    }
    crate::app::handlers::save_state(state, "failed to save registered workspace");
    Ok(id)
}

fn uuid_param(params: &Value, key: &str) -> Result<Uuid, String> {
    params
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("missing `{key}`"))
        .and_then(|s| Uuid::parse_str(s).map_err(|_| format!("invalid UUID for `{key}`")))
}

fn str_param<'a>(params: &'a Value, key: &str) -> Result<&'a str, String> {
    params
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("missing `{key}`"))
}

fn resolve_session_target(state: &AppState, params: &Value) -> Result<Uuid, String> {
    if let Some(id_str) = params.get("session_id").and_then(Value::as_str) {
        return Uuid::parse_str(id_str).map_err(|_| "invalid UUID for `session_id`".to_string());
    }
    if let Some(target) = params
        .get("target")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Ok(uuid) = Uuid::parse_str(target) {
            if state.get_session(uuid).is_some() {
                return Ok(uuid);
            }
        }
        let target_lower = target.to_ascii_lowercase();
        let all_sessions: Vec<&crate::models::Session> =
            state.data.sessions.values().flatten().collect();

        // 1. Exact alias match
        let alias_hits: Vec<Uuid> = all_sessions
            .iter()
            .filter(|s| {
                s.alias
                    .as_deref()
                    .map(|a| a.eq_ignore_ascii_case(target))
                    .unwrap_or(false)
            })
            .map(|s| s.id)
            .collect();
        if alias_hits.len() == 1 {
            return Ok(alias_hits[0]);
        }

        // 2. Short ID exact or prefix match
        let id_hits: Vec<Uuid> = all_sessions
            .iter()
            .filter(|s| s.id.to_string().to_ascii_lowercase().starts_with(&target_lower))
            .map(|s| s.id)
            .collect();
        if id_hits.len() == 1 {
            return Ok(id_hits[0]);
        } else if id_hits.len() > 1 {
            return Err(format!(
                "ambiguous session prefix `{target}` ({} matches)",
                id_hits.len()
            ));
        }

        // 3. Label / command / display name in selected workspace
        if let Some(ws) = state.selected_workspace() {
            if let Some(ws_sessions) = state.data.sessions.get(&ws.id) {
                let ws_hits: Vec<Uuid> = ws_sessions
                    .iter()
                    .filter(|s| {
                        s.agent_type.command().eq_ignore_ascii_case(target)
                            || s.display_name().eq_ignore_ascii_case(target)
                            || state.session_label(s.id).eq_ignore_ascii_case(target)
                    })
                    .map(|s| s.id)
                    .collect();
                if ws_hits.len() == 1 {
                    return Ok(ws_hits[0]);
                } else if ws_hits.len() > 1 {
                    return Err(format!(
                        "multiple sessions match `{target}` in workspace `{}` — pass a short id",
                        ws.name
                    ));
                }
            }
        }

        return Err(format!("session not found: `{target}`"));
    }

    state
        .active_session_id()
        .or_else(|| {
            state
                .selected_workspace()
                .and_then(|w| state.data.sessions.get(&w.id))
                .and_then(|list| list.first())
                .map(|s| s.id)
        })
        .ok_or_else(|| "no active session".to_string())
}

fn resolve_agent_type(state: &AppState, params: &Value) -> Result<AgentType, String> {
    let command = str_param(params, "command")?;
    let api_key = params
        .get("api_key")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let is_manager = params
        .get("is_manager")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let mut agent = state
        .system
        .user_config
        .agents
        .iter()
        .find(|a| {
            a.command == command
                && a.api_key_cmd
                    .as_deref()
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false)
                    == api_key
        })
        .map(|a| a.agent_type())
        .unwrap_or_else(|| match command {
            "claude" => AgentType::Claude,
            "codex" => AgentType::Codex,
            "gemini" => AgentType::Gemini,
            "grok" => AgentType::Grok,
            other => AgentType::Custom {
                command: other.to_string(),
                display_name: other.to_string(),
                badge: other
                    .chars()
                    .next()
                    .map(|c| c.to_ascii_uppercase().to_string())
                    .unwrap_or_else(|| "A".into()),
                api_key_cmd: None,
            },
        });
    if is_manager {
        agent = agent.as_manager();
    }
    Ok(agent)
}

fn handle_command(
    state: &mut AppState,
    method: &str,
    params: &Value,
    pty_manager: &PtyManager,
    action_tx: &mpsc::UnboundedSender<Action>,
    pty_tx: &mpsc::Sender<Action>,
    event_tx: &broadcast::Sender<Arc<String>>,
) -> Result<Value, String> {
    if let Some(result) = machine::command(state, method, params) {
        return result;
    }
    match method {
        "pty.resize" => {
            let session_id = uuid_param(params, "session_id")?;
            let rows = params.get("rows").and_then(Value::as_u64).unwrap_or(24) as u16;
            let cols = params.get("cols").and_then(Value::as_u64).unwrap_or(80) as u16;
            let (rows, cols) = (rows.max(2), cols.max(10));
            // Another Mac's window can show the same terminal at its own size.
            // The one you turn to takes it over, and has to draw it afresh.
            let changed = state
                .system
                .output_buffers
                .get(&session_id)
                .is_some_and(|parser| parser.screen().size() != (rows, cols));
            if let Some(handle) = state.system.pty_handles.get(&session_id) {
                let _ = handle.resize(rows, cols);
            }
            if let Some(hub) = state.system.pty_stream_hub.as_ref() {
                hub.resize(session_id, rows, cols);
            }
            let is_redraw = state
                .get_session(session_id)
                .map(|s| s.agent_type.is_redraw_style())
                .unwrap_or(false);
            if let Some(parser) = state.system.output_buffers.get_mut(&session_id) {
                if is_redraw {
                    parser.set_size(rows, cols);
                } else {
                    parser.resize_reflow(rows, cols);
                    state.system.native_history_dirty.insert(session_id);
                }
            }
            Ok(json!({ "rows": rows, "cols": cols, "changed": changed }))
        }

        "pty.input" => {
            let session_id = uuid_param(params, "session_id")?;
            let data = str_param(params, "data")?.as_bytes().to_vec();
            process_action(
                state,
                Action::SendInput(session_id, data),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "pty.paste" => {
            let session_id = uuid_param(params, "session_id")?;
            let text = str_param(params, "text")?;
            let data = crate::app::agent_input::bracketed(text);
            process_action(
                state,
                Action::SendInput(session_id, data),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "session.capture" => {
            let session_id = resolve_session_target(state, params)?;
            let format_str = params
                .get("format")
                .and_then(Value::as_str)
                .unwrap_or("text");
            let format = match format_str {
                "vt" => crate::pty::emulator::CaptureFormat::Vt,
                "text" => crate::pty::emulator::CaptureFormat::Text,
                other => return Err(format!("unsupported capture format `{other}` (use `text` or `vt`)")),
            };
            let opts = crate::pty::emulator::CaptureOptions {
                format,
                unwrap: params.get("unwrap").and_then(Value::as_bool).unwrap_or(false),
                trim: params.get("trim").and_then(Value::as_bool).unwrap_or(false),
                max_lines: params.get("lines").and_then(Value::as_u64).map(|n| n as usize),
            };
            let content = state
                .system
                .pty_stream_hub
                .as_ref()
                .and_then(|hub| hub.capture(session_id, opts))
                .or_else(|| {
                    state
                        .system
                        .output_buffers
                        .get(&session_id)
                        .map(|p| p.screen().contents())
                })
                .unwrap_or_default();
            let short_id = state
                .get_session(session_id)
                .map(|s| s.short_id())
                .unwrap_or_else(|| session_id.to_string().chars().take(8).collect());
            Ok(json!({
                "session_id": session_id,
                "short_id": short_id,
                "format": format_str,
                "content": content,
            }))
        }

        "session.send" => {
            let session_id = resolve_session_target(state, params)?;
            let text = str_param(params, "text")?;
            let enter = params.get("enter").and_then(Value::as_bool).unwrap_or(false);
            let bracketed = params
                .get("bracketed")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let mut bytes = if bracketed {
                crate::app::agent_input::bracketed(text)
            } else {
                text.as_bytes().to_vec()
            };
            if enter {
                bytes.push(b'\r');
            }
            let len = bytes.len();
            process_action(
                state,
                Action::SendInput(session_id, bytes),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({
                "ok": true,
                "session_id": session_id,
                "bytes": len,
            }))
        }

        "session.status" => {
            let session_id = resolve_session_target(state, params)?;
            let session = state
                .get_session(session_id)
                .ok_or_else(|| "session not found".to_string())?;
            let effective = state.effective_status(session_id);
            let activity = match &effective {
                Some(r) => match &r.activity {
                    Activity::Working => "working",
                    Activity::Idle => "idle",
                    Activity::NeedsAttention(_) => "blocked",
                    Activity::Exited => "stopped",
                },
                None => match session.status {
                    SessionStatus::Running => "idle",
                    SessionStatus::Stopped => "stopped",
                    SessionStatus::Errored => "error",
                },
            };
            Ok(json!({
                "session_id": session.id,
                "short_id": session.short_id(),
                "workspace_id": session.workspace_id,
                "status": match session.status {
                    SessionStatus::Running => "running",
                    SessionStatus::Stopped => "stopped",
                    SessionStatus::Errored => "error",
                },
                "activity": activity,
                "has_live_pty": state.system.pty_handles.contains_key(&session_id),
                "resume_command": session.resume_hint.as_ref().map(|h| h.shell_command()),
            }))
        }

        "session.run" => {
            let command = str_param(params, "command")?.to_string();
            let split = params
                .get("split")
                .and_then(Value::as_str)
                .map(|s| s.to_ascii_lowercase());
            if let Some(ref dir) = split {
                if dir != "right" && dir != "below" {
                    return Err(format!("invalid split direction `{dir}` (use `right` or `below`)"));
                }
            }
            let cwd = params.get("cwd").and_then(Value::as_str).map(PathBuf::from);
            let ws_id = if let Some(id_str) = params.get("workspace_id").and_then(Value::as_str) {
                Uuid::parse_str(id_str).map_err(|_| "invalid UUID for `workspace_id`".to_string())?
            } else if let Some(ref dir) = cwd {
                let canonical = dir.canonicalize().unwrap_or_else(|_| dir.clone());
                state
                    .data
                    .workspaces
                    .iter()
                    .filter(|w| !w.global && canonical.starts_with(&w.path))
                    .max_by_key(|w| w.path.as_os_str().len())
                    .map(|w| w.id)
                    .or_else(|| state.selected_workspace().map(|w| w.id))
                    .ok_or_else(|| "no workspace available".to_string())?
            } else {
                state
                    .selected_workspace()
                    .map(|w| w.id)
                    .ok_or_else(|| "no workspace selected".to_string())?
            };

            if let Some(idx) = state.data.workspaces.iter().position(|w| w.id == ws_id) {
                state.ui.selected_workspace_idx = idx;
                state.ws_ui_mut();
            }
            let ws_path = state
                .get_workspace(ws_id)
                .map(|w| w.path.clone())
                .unwrap_or_default();

            let before_ids: HashSet<Uuid> = state
                .data
                .sessions
                .get(&ws_id)
                .into_iter()
                .flatten()
                .map(|s| s.id)
                .collect();
            process_action(state, Action::CreateTerminal, pty_manager, action_tx, pty_tx)
                .map_err(|e| e.to_string())?;
            let created_id = state
                .data
                .sessions
                .get(&ws_id)
                .into_iter()
                .flatten()
                .find(|s| !before_ids.contains(&s.id))
                .map(|s| s.id)
                .ok_or_else(|| "failed to create terminal session".to_string())?;

            if let Some(session) = state.get_session_mut(created_id) {
                session.start_command = Some(command.clone());
                if let Some(name) = params.get("name").and_then(Value::as_str) {
                    if !name.trim().is_empty() {
                        session.alias = Some(name.trim().to_string());
                    }
                }
            }

            let full_cmd = match cwd {
                Some(ref dir) => {
                    let canonical = dir.canonicalize().unwrap_or_else(|_| dir.clone());
                    if canonical != ws_path {
                        format!(
                            "cd {} && {}",
                            crate::resume::shell_quote(&canonical.display().to_string()),
                            command
                        )
                    } else {
                        command.clone()
                    }
                }
                None => command.clone(),
            };

            let tx = action_tx.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(240)).await;
                let mut input = full_cmd.into_bytes();
                input.push(b'\r');
                let _ = tx.send(Action::SendInput(created_id, input));
            });

            if let Some(ref dir) = split {
                emit_event(
                    event_tx,
                    "split_pane",
                    json!({
                        "session_id": created_id,
                        "workspace_id": ws_id,
                        "direction": dir,
                    }),
                );
            } else if params.get("activate").and_then(Value::as_bool).unwrap_or(true) {
                let _ = process_action(
                    state,
                    Action::ActivateSession(created_id),
                    pty_manager,
                    action_tx,
                    pty_tx,
                );
            }

            let short_id = state
                .get_session(created_id)
                .map(|s| s.short_id())
                .unwrap_or_else(|| created_id.to_string().chars().take(8).collect());
            Ok(json!({
                "session_id": created_id,
                "short_id": short_id,
                "workspace_id": ws_id,
                "split": split,
            }))
        }

        "session.history" => {
            let session_id = uuid_param(params, "session_id")?;
            let session = state
                .get_session(session_id)
                .ok_or_else(|| "session not found".to_string())?;
            let format = crate::scrollback::LogFormat::for_agent(&session.agent_type);
            let log_path = session.journal_path.clone().or_else(|| {
                let fmt = format?;
                let conv = session.provider_session_id.as_deref()?;
                crate::scrollback::log_path(fmt, conv)
            });
            if let (Some(fmt), Some(path)) = (format, log_path) {
                let cols = params.get("cols").and_then(Value::as_u64).unwrap_or(100) as u16;
                let history = crate::scrollback::history(
                    fmt,
                    &path,
                    cols.max(40),
                    state.ui.theme_mode.palette(),
                )?;
                let lines: Vec<String> = history
                    .lines
                    .iter()
                    .map(|l| l.spans().iter().map(|s| s.text.as_str()).collect::<String>())
                    .collect();
                return Ok(json!({ "source": "log", "lines": lines }));
            }
            let lines: Vec<String> = state
                .system
                .output_buffers
                .get(&session_id)
                .map(|p| {
                    crate::scrollback::terminal_rows(p.screen())
                        .into_iter()
                        .map(|l| l.spans().iter().map(|s| s.text.as_str()).collect::<String>())
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({ "source": "terminal", "lines": lines }))
        }

        "session.thread" => {
            let session_id = uuid_param(params, "session_id")?;
            let session = state
                .get_session(session_id)
                .ok_or_else(|| "session not found".to_string())?;
            let short_id = session.short_id();
            let provider = match session.agent_type.command() {
                "claude" => Some(crate::agent_tasks::Provider::Claude),
                "codex" => Some(crate::agent_tasks::Provider::Codex),
                "agy" => Some(crate::agent_tasks::Provider::Agy),
                "pi" => Some(crate::agent_tasks::Provider::Pi),
                _ => None,
            };
            let log_path = session.journal_path.clone().or_else(|| {
                let conv = session.provider_session_id.as_deref()?;
                if session.agent_type.command() == "agy" {
                    return crate::agent_tasks::agy_transcript_for_session(conv);
                }
                let fmt = crate::scrollback::LogFormat::for_agent(&session.agent_type)?;
                crate::scrollback::log_path(fmt, conv)
            });

            let mut messages = Vec::new();
            let source = if let (Some(prov), Some(path)) = (provider, log_path) {
                crate::remote::thread::read_more(
                    &path,
                    prov,
                    crate::remote::Cursor::default(),
                    &mut messages,
                );
                if messages.len() > 250 {
                    messages.drain(..messages.len() - 250);
                }
                "journal"
            } else {
                "terminal"
            };

            let screen_text = state
                .system
                .pty_handles
                .get(&session_id)
                .map(|h| h.screen_contents())
                .or_else(|| {
                    state
                        .system
                        .output_buffers
                        .get(&session_id)
                        .map(|p| p.screen().contents())
                });
            let prompt = screen_text
                .as_deref()
                .and_then(crate::remote::prompt::parse);

            let tail: Vec<String> = if source == "terminal" {
                screen_text
                    .unwrap_or_default()
                    .lines()
                    .map(str::to_string)
                    .collect()
            } else {
                Vec::new()
            };

            let media: Vec<protocol::MediaDto> = state
                .system
                .remote_state
                .lock()
                .map(|snap| {
                    snap.media
                        .iter()
                        .filter(|v| v.agent == short_id)
                        .map(|v| protocol::MediaDto {
                            id: v.id.clone(),
                            agent: v.agent.clone(),
                            name: v.name.clone(),
                            kind: v.kind.clone(),
                            poster: v.poster,
                            at: v.at.clone(),
                            url: format!("/api/media/{}", v.id),
                            poster_url: v.poster.then(|| format!("/api/media/{}/poster", v.id)),
                        })
                        .collect()
                })
                .unwrap_or_default();

            Ok(json!({
                "source": source,
                "messages": messages,
                "tail": tail,
                "prompt": prompt,
                "media": media,
            }))
        }

        "session.submit_prompt" => {
            let session_id = uuid_param(params, "session_id")?;
            let text = str_param(params, "text")?.trim();
            if text.is_empty() {
                return Err("prompt cannot be empty".into());
            }
            if state.get_session(session_id).is_none() {
                return Err("session not found".into());
            }
            crate::app::agent_input::submit_text(action_tx, session_id, text);
            Ok(json!({ "ok": true }))
        }

        "session.answer_prompt" => {
            let session_id = uuid_param(params, "session_id")?;
            let key = str_param(params, "key")?;
            let bytes = if key.eq_ignore_ascii_case("esc") {
                vec![0x1b]
            } else {
                key.as_bytes().to_vec()
            };
            process_action(
                state,
                Action::SendInput(session_id, bytes),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "session.diff" => {
            let session_id = uuid_param(params, "session_id")?;
            let mode = params
                .get("mode")
                .and_then(Value::as_str)
                .unwrap_or("working");
            let session = state
                .get_session(session_id)
                .ok_or_else(|| "session not found".to_string())?;
            let dir = session
                .worktree_path
                .clone()
                .or_else(|| session.helper_workdir.clone())
                .or_else(|| state.get_workspace(session.workspace_id).map(|w| w.path.clone()))
                .ok_or_else(|| "workspace directory not found".to_string())?;
            let diff = diff::compute_diff(&dir, mode)?;
            serde_json::to_value(diff).map_err(|e| e.to_string())
        }

        "session.send_review" => {
            let session_id = uuid_param(params, "session_id")?;
            let raw = params
                .get("comments")
                .ok_or_else(|| "missing `comments` array".to_string())?;
            let comments: Vec<diff::ReviewComment> =
                serde_json::from_value(raw.clone()).map_err(|e| format!("invalid comments: {e}"))?;
            if comments.is_empty() {
                return Err("no review comments to send".into());
            }
            let delivery = params
                .get("delivery")
                .and_then(Value::as_str)
                .unwrap_or("prompt");
            let formatted = diff::format_review_prompt(&comments);
            if delivery == "todo" {
                let session = state
                    .get_session_mut(session_id)
                    .ok_or_else(|| "session not found".to_string())?;
                let todo_id = session.todo_queue.add(formatted);
                crate::app::handlers::save_state(state, "failed to save review todo");
                Ok(json!({ "ok": true, "delivery": "todo", "todo_id": todo_id }))
            } else {
                if state.get_session(session_id).is_none() {
                    return Err("session not found".into());
                }
                crate::app::agent_input::submit_text(action_tx, session_id, &formatted);
                Ok(json!({ "ok": true, "delivery": "prompt" }))
            }
        }

        "workspace.select" => {
            let ws_id = uuid_param(params, "workspace_id")?;
            let idx = state
                .data
                .workspaces
                .iter()
                .position(|w| w.id == ws_id)
                .ok_or_else(|| "workspace not found".to_string())?;
            crate::app::workspace_nav::set_selected_workspace(state, idx, pty_manager, pty_tx);
            Ok(json!({ "workspace_id": ws_id }))
        }

        "workspace.add" => {
            let path = str_param(params, "path")?;
            let name = params.get("name").and_then(Value::as_str);
            let id = register_or_select_workspace(state, &crate::remote::share::expand(path).unwrap_or_else(|_| path.into()), name)?;
            start_workspace_sessions(state, pty_manager, pty_tx);
            Ok(json!({ "workspace_id": id }))
        }

        // For a request from elsewhere, so the window here stays where it is.
        "agent.start" => {
            let path = crate::remote::share::expand(str_param(params, "path")?)
                .map_err(|err| format!("{err:#}"))?;
            let (alias, prompt) = (str_param(params, "alias")?, str_param(params, "prompt")?);
            let agent = params.get("agent").and_then(Value::as_str);
            let shown = state.data.workspaces.get(state.ui.selected_workspace_idx).map(|w| w.id);
            let workspace = register_or_select_workspace(state, &path, None)?;
            if let Some(idx) =
                shown.and_then(|id| state.data.workspaces.iter().position(|w| w.id == id))
            {
                state.ui.selected_workspace_idx = idx;
                state.ws_ui_mut();
            }
            let (session, already) = crate::app::jobs::start_errand(
                state, workspace, alias, prompt, agent, pty_manager, pty_tx,
            )?;
            Ok(json!({ "session_id": session, "already": already }))
        }

        "workspace.create" => {
            let parent = PathBuf::from(str_param(params, "parent_dir")?);
            let name = str_param(params, "name")?.trim();
            if name.is_empty() {
                return Err("workspace name cannot be empty".into());
            }
            let full = parent.join(name);
            std::fs::create_dir_all(&full).map_err(|e| e.to_string())?;
            let id = register_or_select_workspace(state, &full, Some(name))?;
            Ok(json!({ "workspace_id": id }))
        }

        "workspace.delete" => {
            let ws_id = uuid_param(params, "workspace_id")?;
            let ws = state
                .get_workspace(ws_id)
                .ok_or_else(|| "workspace not found".to_string())?;
            if ws.global {
                return Err("cannot delete global workspace".into());
            }
            let name = ws.name.clone();
            process_action(
                state,
                Action::InitiateDeleteWorkspace(ws_id, name),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            process_action(
                state,
                Action::ConfirmDeleteWorkspace,
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "workspace.notepad" => {
            let ws_id = uuid_param(params, "workspace_id")?;
            let content = str_param(params, "content")?.to_string();
            state.load_notepad_content(ws_id, content);
            crate::app::handlers::save_state_with_notepad(state, "failed to save notepad");
            Ok(json!({ "ok": true }))
        }

        "workspace.open_canvas" => {
            let ws_id = params
                .get("workspace_id")
                .and_then(Value::as_str)
                .and_then(|s| Uuid::parse_str(s).ok())
                .or_else(|| state.selected_workspace().map(|w| w.id));
            let workspaces: Vec<crate::canvas::CanvasWorkspace> = state
                .data
                .workspaces
                .iter()
                .filter(|w| !w.global)
                .map(|w| crate::canvas::CanvasWorkspace {
                    id: w.id.to_string(),
                    name: w.name.clone(),
                    path: w.path.clone(),
                })
                .collect();
            if state.system.canvas.is_none() {
                let server =
                    crate::canvas::CanvasServer::start(workspaces).map_err(|e| e.to_string())?;
                state.system.canvas = Some(server);
            } else if let Some(server) = &state.system.canvas {
                server.replace_workspaces(workspaces);
            }
            let ws_str = ws_id.map(|id| id.to_string());
            let url = state
                .system
                .canvas
                .as_ref()
                .map(|c| c.url(ws_str.as_deref()))
                .ok_or_else(|| "canvas server unavailable".to_string())?;
            Ok(json!({ "url": url }))
        }

        "session.create" => {
            let ws_id = uuid_param(params, "workspace_id")?;
            let agent_type = resolve_agent_type(state, params)?;
            let skip_perms = params
                .get("skip_permissions")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let with_worktree = params
                .get("with_worktree")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let before_ids: HashSet<Uuid> = state
                .data
                .sessions
                .get(&ws_id)
                .into_iter()
                .flatten()
                .map(|s| s.id)
                .collect();
            process_action(
                state,
                Action::CreateSessionIn(ws_id, agent_type, skip_perms, with_worktree),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            let created_id = state
                .data
                .sessions
                .get(&ws_id)
                .into_iter()
                .flatten()
                .find(|s| !before_ids.contains(&s.id))
                .map(|s| s.id);
            if let Some(id) = created_id {
                let _ = process_action(
                    state,
                    Action::ActivateSession(id),
                    pty_manager,
                    action_tx,
                    pty_tx,
                );
            }
            Ok(json!({ "session_id": created_id }))
        }

        "session.create_terminal" => {
            let ws_id = uuid_param(params, "workspace_id")?;
            if let Some(idx) = state.data.workspaces.iter().position(|w| w.id == ws_id) {
                state.ui.selected_workspace_idx = idx;
                state.ws_ui_mut();
            }
            let before_ids: HashSet<Uuid> = state
                .data
                .sessions
                .get(&ws_id)
                .into_iter()
                .flatten()
                .map(|s| s.id)
                .collect();
            process_action(state, Action::CreateTerminal, pty_manager, action_tx, pty_tx)
                .map_err(|e| e.to_string())?;
            let created_id = state
                .data
                .sessions
                .get(&ws_id)
                .into_iter()
                .flatten()
                .find(|s| !before_ids.contains(&s.id))
                .map(|s| s.id);
            if let Some(id) = created_id {
                let _ = process_action(
                    state,
                    Action::ActivateSession(id),
                    pty_manager,
                    action_tx,
                    pty_tx,
                );
            }
            Ok(json!({ "session_id": created_id }))
        }

        "session.activate" => {
            let session_id = uuid_param(params, "session_id")?;
            if let Some(ws_id) = state.workspace_id_for_session(session_id) {
                if let Some(idx) = state.data.workspaces.iter().position(|w| w.id == ws_id) {
                    if state.ui.selected_workspace_idx != idx {
                        crate::app::workspace_nav::set_selected_workspace(
                            state,
                            idx,
                            pty_manager,
                            pty_tx,
                        );
                    }
                }
            }
            process_action(
                state,
                Action::ActivateSession(session_id),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "session_id": session_id }))
        }

        "session.restart" => {
            let session_id = uuid_param(params, "session_id")?;
            process_action(
                state,
                Action::RestartSession(session_id),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "session.stop" => {
            let session_id = uuid_param(params, "session_id")?;
            process_action(
                state,
                Action::StopSession(session_id),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "session.kill" => {
            let session_id = uuid_param(params, "session_id")?;
            process_action(
                state,
                Action::KillSession(session_id),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "session.delete" => {
            let session_id = uuid_param(params, "session_id")?;
            let name = state
                .get_session(session_id)
                .map(|s| s.display_name())
                .unwrap_or_default();
            process_action(
                state,
                Action::InitiateDeleteSession(session_id, name),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            process_action(
                state,
                Action::ConfirmDeleteSession,
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "session.pin" => {
            let session_id = uuid_param(params, "session_id")?;
            if let Some(ws_id) = state.workspace_id_for_session(session_id) {
                if let Some(idx) = state.data.workspaces.iter().position(|w| w.id == ws_id) {
                    state.ui.selected_workspace_idx = idx;
                    state.ws_ui_mut();
                }
            }
            process_action(
                state,
                Action::PinSession(session_id),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "session.unpin" => {
            let session_id = uuid_param(params, "session_id")?;
            process_action(
                state,
                Action::UnpinSession(session_id),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "session.toggle_split" => {
            process_action(state, Action::ToggleSplitView, pty_manager, action_tx, pty_tx)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "split_view_enabled": state.ui.layout.split_view_enabled }))
        }

        "session.set_start_command" => {
            let session_id = uuid_param(params, "session_id")?;
            let command = str_param(params, "command")?.to_string();
            process_action(
                state,
                Action::SetStartCommand(session_id, command),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "session.worktree_switch" => {
            // Leaving a worktree applies to the selected project.
            if let Ok(ws_id) = uuid_param(params, "workspace_id") {
                if let Some(idx) = state.data.workspaces.iter().position(|w| w.id == ws_id) {
                    state.ui.selected_workspace_idx = idx;
                    state.ws_ui_mut();
                }
            }
            let session_id = params
                .get("session_id")
                .and_then(Value::as_str)
                .and_then(|s| Uuid::parse_str(s).ok());
            process_action(
                state,
                Action::SwitchToWorktree(session_id),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "session.worktree_merge" => {
            let session_id = uuid_param(params, "session_id")?;
            let confirm = params
                .get("confirm_commit")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if confirm {
                state.ui.merging_session_id = Some(session_id);
                process_action(
                    state,
                    Action::ConfirmMergeWithCommit,
                    pty_manager,
                    action_tx,
                    pty_tx,
                )
                .map_err(|e| e.to_string())?;
            } else {
                process_action(
                    state,
                    Action::MergeSessionWorktree(session_id),
                    pty_manager,
                    action_tx,
                    pty_tx,
                )
                .map_err(|e| e.to_string())?;
            }
            Ok(json!({ "ok": true }))
        }

        "parallel.start" => {
            let ws_id = uuid_param(params, "workspace_id")?;
            let prompt = str_param(params, "prompt")?.trim().to_string();
            if prompt.is_empty() {
                return Err("prompt cannot be empty".into());
            }
            let agents_arr = params
                .get("agents")
                .and_then(Value::as_array)
                .ok_or_else(|| "missing `agents` array".to_string())?;
            let selected_cmds: HashSet<String> = agents_arr
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect();
            if let Some(idx) = state.data.workspaces.iter().position(|w| w.id == ws_id) {
                state.ui.selected_workspace_idx = idx;
                state.ws_ui_mut();
            }
            state.ui.parallel_task.prompt = prompt;
            state.ui.parallel_task.dangerous_mode = params
                .get("dangerous_mode")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            state.ui.parallel_task.request_report = params
                .get("request_report")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            for (agent_type, selected) in &mut state.ui.parallel_task.agents {
                *selected = selected_cmds.contains(agent_type.command());
            }
            process_action(
                state,
                Action::StartParallelTask,
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "parallel.cancel" => {
            let task_id = uuid_param(params, "task_id")?;
            process_action(
                state,
                Action::CancelParallelTask(task_id),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "todo.add" => {
            let session_id = uuid_param(params, "session_id")?;
            let text = str_param(params, "text")?.trim();
            if text.is_empty() {
                return Err("todo text cannot be empty".into());
            }
            let session = state
                .get_session_mut(session_id)
                .ok_or_else(|| "session not found".to_string())?;
            let todo_id = session.todo_queue.add(text);
            crate::app::handlers::save_state(state, "failed to save todo");
            Ok(json!({ "todo_id": todo_id }))
        }

        "todo.edit" => {
            let session_id = uuid_param(params, "session_id")?;
            let todo_id = uuid_param(params, "todo_id")?;
            let text = str_param(params, "text")?.trim().to_string();
            let session = state
                .get_session_mut(session_id)
                .ok_or_else(|| "session not found".to_string())?;
            if let Some(item) = session
                .todo_queue
                .items
                .iter_mut()
                .find(|i| i.id == todo_id)
            {
                item.text = text;
            }
            crate::app::handlers::save_state(state, "failed to save todo edit");
            Ok(json!({ "ok": true }))
        }

        "todo.delete" => {
            let session_id = uuid_param(params, "session_id")?;
            let todo_id = uuid_param(params, "todo_id")?;
            let session = state
                .get_session_mut(session_id)
                .ok_or_else(|| "session not found".to_string())?;
            session.todo_queue.remove(todo_id);
            crate::app::handlers::save_state(state, "failed to save todo delete");
            Ok(json!({ "ok": true }))
        }

        "todo.toggle_pause" => {
            let session_id = uuid_param(params, "session_id")?;
            let session = state
                .get_session_mut(session_id)
                .ok_or_else(|| "session not found".to_string())?;
            session.todo_queue.paused = !session.todo_queue.paused;
            let paused = session.todo_queue.paused;
            crate::app::handlers::save_state(state, "failed to save todo pause");
            Ok(json!({ "paused": paused }))
        }

        "desk.decide" => {
            let kind = str_param(params, "kind")?;
            let id = uuid_param(params, "id")?;
            let approve = params
                .get("approve")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            match kind {
                "pending" => {
                    let ws_id = state
                        .data
                        .workspaces
                        .iter()
                        .find(|w| w.proposals.iter().any(|p| p.id == id))
                        .map(|w| w.id)
                        .ok_or_else(|| "proposal not found".to_string())?;
                    crate::app::handlers::tasks::decide_proposal(
                        state, ws_id, id, approve, action_tx,
                    )?;
                }
                "needs_user" => {
                    let ws_id = state
                        .data
                        .workspaces
                        .iter()
                        .find(|w| w.proposals.iter().any(|p| p.id == id))
                        .map(|w| w.id)
                        .ok_or_else(|| "proposal not found".to_string())?;
                    crate::app::handlers::tasks::decide_needs_user(
                        state, ws_id, id, approve, action_tx,
                    )?;
                }
                "check" => {
                    let ws_id = state
                        .data
                        .workspaces
                        .iter()
                        .find(|w| w.objectives.iter().any(|o| o.id == id))
                        .map(|w| w.id)
                        .ok_or_else(|| "objective not found".to_string())?;
                    crate::app::handlers::tasks::decide_check(state, ws_id, id, approve);
                }
                other => return Err(format!("unsupported desk kind: {other}")),
            }
            Ok(json!({ "ok": true }))
        }

        "server.refresh" => {
            process_action(state, Action::ServerRefresh, pty_manager, action_tx, pty_tx)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "server.stop" => {
            let pid = params
                .get("pid")
                .and_then(Value::as_u64)
                .ok_or_else(|| "missing `pid`".to_string())? as u32;
            let port = params
                .get("port")
                .and_then(Value::as_u64)
                .ok_or_else(|| "missing `port`".to_string())? as u16;
            let key = crate::app::servers::all_rows(state)
                .into_iter()
                .find(|r| r.server.pid == pid && r.server.port == port)
                .map(|r| r.server.key())
                .ok_or_else(|| "server not found".to_string())?;
            process_action(
                state,
                Action::SelectServer(key),
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            process_action(
                state,
                Action::ServerAskStop,
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            process_action(
                state,
                Action::ServerConfirmStop,
                pty_manager,
                action_tx,
                pty_tx,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "job.refresh" => {
            process_action(state, Action::JobsRefresh, pty_manager, action_tx, pty_tx)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "job.run" => {
            let ws_id = uuid_param(params, "workspace_id")?;
            let job_id = str_param(params, "job_id")?.to_string();
            let force = params.get("force").and_then(Value::as_bool).unwrap_or(false);
            let key = crate::app::jobs::JobKey {
                workspace: ws_id,
                id: job_id,
            };
            if force {
                state.ui.jobs.selected = Some(key);
                process_action(state, Action::JobRunForce, pty_manager, action_tx, pty_tx)
                    .map_err(|e| e.to_string())?;
            } else {
                process_action(state, Action::JobStart(key), pty_manager, action_tx, pty_tx)
                    .map_err(|e| e.to_string())?;
            }
            Ok(json!({ "ok": true }))
        }

        "job.improve" => {
            let ws_id = uuid_param(params, "workspace_id")?;
            let job_id = str_param(params, "job_id")?.to_string();
            state.ui.jobs.selected = Some(crate::app::jobs::JobKey {
                workspace: ws_id,
                id: job_id,
            });
            process_action(state, Action::JobImprove, pty_manager, action_tx, pty_tx)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "job.new" => {
            let ws_id = uuid_param(params, "workspace_id")?;
            if let Some(idx) = state.data.workspaces.iter().position(|w| w.id == ws_id) {
                state.ui.selected_workspace_idx = idx;
                state.ws_ui_mut();
            }
            process_action(state, Action::JobNew, pty_manager, action_tx, pty_tx)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "config.save_agents" => {
            let raw = params
                .get("agents")
                .ok_or_else(|| "missing `agents` array".to_string())?;
            let list: Vec<protocol::AgentConfigDto> =
                serde_json::from_value(raw.clone()).map_err(|e| format!("invalid agents: {e}"))?;
            if list.is_empty() {
                return Err("at least one agent must remain configured".into());
            }
            let updated: Vec<crate::config::user_config::AgentConfig> = list
                .into_iter()
                .map(|a| {
                    let cmd = a.command.trim().to_string();
                    let name = if a.display_name.trim().is_empty() {
                        cmd.clone()
                    } else {
                        a.display_name.trim().to_string()
                    };
                    let badge = if a.badge.trim().is_empty() {
                        name.chars()
                            .next()
                            .map(|c| c.to_ascii_uppercase().to_string())
                            .unwrap_or_else(|| "A".into())
                    } else {
                        a.badge.trim().to_string()
                    };
                    let api_key_cmd = a
                        .api_key_cmd
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    crate::config::user_config::AgentConfig {
                        command: cmd,
                        display_name: name,
                        badge,
                        hotkey: a.hotkey.trim().to_string(),
                        enabled: a.enabled,
                        api_key_cmd,
                    }
                })
                .filter(|a| !a.command.is_empty())
                .collect();
            if updated.is_empty() {
                return Err("at least one agent with a command is required".into());
            }
            state.system.user_config.agents = updated;
            crate::config::user_config::save_user_config(&state.system.user_config)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "machines.watch" => {
            let machine = str_param(params, "machine")?;
            let agent = str_param(params, "agent")?;
            let view = crate::remote::peers::get().and_then(|p| p.watch(machine, agent));
            Ok(json!({ "agent": view }))
        }

        "machines.reply" => {
            let key = str_param(params, "key")?.to_string();
            let text = str_param(params, "text")?.to_string();
            state.ui.machines.selected = Some(key);
            state.ui.machines.file = false;
            state.ui.machines.draft = text;
            crate::app::machines::handle(state, Action::MachinesSend, action_tx);
            Ok(json!({ "ok": true }))
        }

        "machines.answer" => {
            let key = str_param(params, "key")?.to_string();
            let answer = str_param(params, "answer")?.to_string();
            state.ui.machines.selected = Some(key);
            crate::app::machines::handle(state, Action::MachinesAnswer(answer), action_tx);
            Ok(json!({ "ok": true }))
        }

        "machines.kill" => {
            let key = str_param(params, "key")?.to_string();
            state.ui.machines.selected = Some(key);
            crate::app::machines::handle(state, Action::MachinesConfirmKill, action_tx);
            Ok(json!({ "ok": true }))
        }

        "machines.send_files" => {
            let key = str_param(params, "key")?.to_string();
            let paths: Vec<String> = params
                .get("paths")
                .and_then(Value::as_array)
                .ok_or_else(|| "missing `paths` array".to_string())?
                .iter()
                .filter_map(Value::as_str)
                .map(|p| {
                    if p.contains(' ') {
                        format!("\"{p}\"")
                    } else {
                        p.to_string()
                    }
                })
                .collect();
            if paths.is_empty() {
                return Err("no file paths provided".into());
            }
            state.ui.machines.selected = Some(key);
            state.ui.machines.file = true;
            state.ui.machines.draft = paths.join(" ");
            crate::app::machines::handle(state, Action::MachinesSend, action_tx);
            Ok(json!({ "ok": true }))
        }

        "media.dismiss" => {
            process_action(state, Action::CloseMedia, pty_manager, action_tx, pty_tx)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "theme.set" => {
            let name = str_param(params, "mode")?;
            let mode = ThemeMode::from_name(name)
                .ok_or_else(|| format!("unknown theme: {name}"))?;
            state.ui.theme_mode = mode;
            state.ui.selected_theme = mode;
            crate::theme::set_current(mode);
            let config = persistence::GlobalConfig {
                banner_visible: state.ui.banner_visible,
                left_panel_ratio: state.ui.layout.left_panel_ratio,
                workspace_ratio: state.ui.layout.workspace_ratio,
                sessions_ratio: state.ui.layout.sessions_ratio,
                legacy_tasks_ratio: None,
                output_split_ratio: state.ui.layout.output_split_ratio,
                theme_mode: state.ui.theme_mode,
            };
            crate::app::handlers::save_config(state, &config, "failed to save theme");
            Ok(json!({ "theme": protocol::theme_dto(mode) }))
        }

        "sound.toggle" => {
            let kind = str_param(params, "kind")?;
            let action = match kind {
                "brown_noise" => Action::ToggleBrownNoise,
                "classical_radio" => Action::ToggleClassicalRadio,
                "ocean_waves" => Action::ToggleOceanWaves,
                "wind_chimes" => Action::ToggleWindChimes,
                "rainforest_rain" => Action::ToggleRainforestRain,
                other => return Err(format!("unknown sound: {other}")),
            };
            process_action(state, action, pty_manager, action_tx, pty_tx)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "ok": true }))
        }

        "daemon.ping" => Ok(json!({ "pong": true })),

        "daemon.focus" => {
            emit_event(event_tx, "focus_window", json!({}));
            Ok(json!({ "ok": true }))
        }

        "daemon.shutdown" => {
            state.system.should_quit = true;
            Ok(json!({ "ok": true }))
        }

        other => Err(format!("unknown method: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::daemon::protocol::{decode_pty_frame, encode_pty_frame, TAG_PTY_INPUT, TAG_PTY_OUTPUT, TAG_PTY_REPLAY};

    #[test]
    fn binary_pty_frame_roundtrips_cleanly() {
        let id = Uuid::new_v4();
        let encoded = encode_pty_frame(TAG_PTY_OUTPUT, id, b"\x1b[32mhello\x1b[0m");
        let (tag, parsed_id, payload) = decode_pty_frame(&encoded).unwrap();
        assert_eq!(tag, TAG_PTY_OUTPUT);
        assert_eq!(parsed_id, id);
        assert_eq!(payload, b"\x1b[32mhello\x1b[0m");
        assert!(decode_pty_frame(&encoded[..16]).is_none());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn daemon_http_and_ws_auth_and_pty_stream_work() {
        let hub = PtyStreamHub::new();
        let sid = Uuid::new_v4();
        hub.push(sid, b"initial replay\r\n");

        let state = AppState::new();
        let snap = serialize_snapshot(&state);
        let (_snap_tx, snap_rx) = watch::channel(snap);
        let (event_tx, _) = broadcast::channel::<Arc<String>>(16);
        let (req_tx, mut req_rx) = mpsc::unbounded_channel::<DaemonRequest>();
        let token = Arc::new("secret-test-token".to_string());

        let (addr, handle) = server::bind_and_spawn(ServerState {
            token: token.clone(),
            snapshot_rx: snap_rx,
            event_tx,
            pty_hub: hub.clone(),
            req_tx,
            media_library: Default::default(),
        })
        .await
        .unwrap();

        // /health is open; /api/shutdown rejects unauthenticated requests.
        let (status, _) = loopback_http(addr.port(), "GET", "/health", None, None).unwrap();
        assert_eq!(status, 200);
        let (unauth, _) = loopback_http(addr.port(), "POST", "/api/shutdown", None, None).unwrap();
        assert_eq!(unauth, 401);

        // Connect authenticated WebSocket client.
        use futures::{SinkExt, StreamExt};
        use tokio_tungstenite::tungstenite::Message as WsMsg;
        let url = format!("ws://127.0.0.1:{}/ws?token={}", addr.port(), token);
        let (mut ws, _) = tokio_tungstenite::connect_async(&url).await.unwrap();

        // First frame must be initial snapshot.
        let first = ws.next().await.unwrap().unwrap();
        let WsMsg::Text(text) = first else {
            panic!("expected initial snapshot text frame");
        };
        let parsed: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(parsed["type"], "snapshot");

        // Subscribe to PTY stream and verify replay + live binary frames.
        let sub_cmd = json!({
            "type": "cmd",
            "id": 1,
            "method": "pty.subscribe",
            "params": { "session_id": sid.to_string() }
        });
        ws.send(WsMsg::Text(sub_cmd.to_string().into()))
            .await
            .unwrap();

        let mut got_replay = false;
        let mut got_res = false;
        while !(got_replay && got_res) {
            match ws.next().await.unwrap().unwrap() {
                WsMsg::Binary(bin) => {
                    let (tag, id, payload) = decode_pty_frame(&bin).unwrap();
                    assert_eq!(tag, TAG_PTY_REPLAY);
                    assert_eq!(id, sid);
                    assert!(
                        payload.starts_with(b"\x1b[?2026h"),
                        "replay snapshot should start with DEC 2026 sync begin"
                    );
                    assert!(
                        payload.ends_with(b"\x1b[?2026l"),
                        "replay snapshot should end with DEC 2026 sync end"
                    );
                    let replay_str = String::from_utf8_lossy(payload);
                    assert!(
                        replay_str.contains("initial replay"),
                        "replay snapshot should contain rendered screen text, got: {replay_str:?}"
                    );
                    got_replay = true;
                }
                WsMsg::Text(t) => {
                    let v: Value = serde_json::from_str(&t).unwrap();
                    if v["type"] == "res" && v["id"] == 1 {
                        assert_eq!(v["ok"], true);
                        got_res = true;
                    }
                }
                _ => {}
            }
        }

        // Push live output and verify live binary frame arrives.
        hub.push(sid, b"live chunk");
        let live_msg = ws.next().await.unwrap().unwrap();
        let WsMsg::Binary(bin) = live_msg else {
            panic!("expected live binary PTY frame");
        };
        let (tag, id, payload) = decode_pty_frame(&bin).unwrap();
        assert_eq!(tag, TAG_PTY_OUTPUT);
        assert_eq!(id, sid);
        assert_eq!(payload, b"live chunk");

        // Send binary input frame and verify daemon loop receives it.
        let inp = encode_pty_frame(TAG_PTY_INPUT, sid, b"ls\r");
        ws.send(WsMsg::Binary(inp.into())).await.unwrap();
        match req_rx.recv().await.unwrap() {
            DaemonRequest::PtyInput { session_id, bytes } => {
                assert_eq!(session_id, sid);
                assert_eq!(bytes, b"ls\r");
            }
            _ => panic!("expected PtyInput"),
        }

        handle.abort();
    }
}
