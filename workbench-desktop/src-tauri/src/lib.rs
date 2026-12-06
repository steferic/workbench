use serde::{Deserialize, Serialize};
use serde_json::json;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{Emitter, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DaemonConnectionInfo {
    pub pid: u32,
    pub port: u16,
    pub token: String,
    pub version: String,
}

fn daemon_info_path() -> Result<PathBuf, String> {
    let base = dirs::config_dir().ok_or_else(|| "no config directory".to_string())?;
    Ok(base.join("workbench").join("runtime").join("daemon.json"))
}

fn read_running_daemon() -> Option<DaemonConnectionInfo> {
    let path = daemon_info_path().ok()?;
    let raw = std::fs::read(path).ok()?;
    let info: DaemonConnectionInfo = serde_json::from_slice(&raw).ok()?;
    let addr = SocketAddr::from(([127, 0, 0, 1], info.port));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(350)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
    let req = format!(
        "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
        info.port
    );
    stream.write_all(req.as_bytes()).ok()?;
    let mut resp = String::new();
    stream.read_to_string(&mut resp).ok()?;
    let (_, body) = resp.split_once("\r\n\r\n")?;
    let val: serde_json::Value = serde_json::from_str(body).ok()?;
    if val.get("ok").and_then(|v| v.as_bool()) == Some(true)
        && val.get("pid").and_then(|v| v.as_u64()) == Some(info.pid as u64)
    {
        Some(info)
    } else {
        None
    }
}

fn find_workbench_cli() -> PathBuf {
    if let Ok(explicit) = std::env::var("WORKBENCH_BIN") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return p;
        }
    }

    let bin_name = if cfg!(windows) {
        "workbench.exe"
    } else {
        "workbench"
    };

    if let Ok(exe) = std::env::current_exe() {
        // 1. Sibling next to workbench-desktop executable (bundled / installed).
        if let Some(dir) = exe.parent() {
            let sibling = dir.join(bin_name);
            if sibling.is_file() {
                return sibling;
            }
            // 2. Development repo layout: workbench-desktop/src-tauri/target/{debug,release}
            // Prefer matching profile (debug during `tauri dev`) so a stale release binary
            // from an earlier build doesn't shadow freshly compiled dev changes.
            let profiles: [&str; 2] = if cfg!(debug_assertions) {
                ["debug", "release"]
            } else {
                ["release", "debug"]
            };
            for ancestor in exe.ancestors().skip(1).take(6) {
                for profile in profiles {
                    let candidate = ancestor.join("target").join(profile).join(bin_name);
                    if candidate.is_file() {
                        return candidate;
                    }
                }
            }
        }
    }

    PathBuf::from(bin_name)
}

fn daemon_stderr_log_path() -> Option<PathBuf> {
    let dir = dirs::config_dir()?.join("workbench").join("runtime");
    let _ = std::fs::create_dir_all(&dir);
    Some(dir.join("daemon-startup.log"))
}

fn is_leaked_dev_env(key: &str) -> bool {
    key.starts_with("npm_")
        || matches!(
            key,
            "INIT_CWD"
                | "NODE"
                | "OUT_DIR"
                | "CARGO_MANIFEST_DIR"
                | "CARGO_MANIFEST_PATH"
        )
        || key.starts_with("CARGO_PKG_")
        || key.starts_with("TAURI_")
}

fn sanitize_dev_env(cmd: &mut Command) {
    let had_npm_lifecycle = std::env::var_os("npm_lifecycle_event").is_some();
    for (key, _) in std::env::vars_os() {
        if let Some(name) = key.to_str() {
            if is_leaked_dev_env(name) {
                cmd.env_remove(&key);
            }
        }
    }
    if had_npm_lifecycle {
        if let Some(path_os) = std::env::var_os("PATH") {
            let cleaned: Vec<PathBuf> = std::env::split_paths(&path_os)
                .filter(|dir| {
                    let s = dir.to_string_lossy();
                    !s.ends_with("/node_modules/.bin")
                        && !s.ends_with("\\node_modules\\.bin")
                        && !s.contains("@npmcli/run-script/lib/node-gyp-bin")
                })
                .collect();
            if let Ok(joined) = std::env::join_paths(cleaned) {
                cmd.env("PATH", joined);
            }
        }
    }
}

fn spawn_daemon(
    initial_workspace: Option<&str>,
) -> Result<(PathBuf, std::process::Child, Option<PathBuf>), String> {
    let cli = find_workbench_cli();
    let log_path = daemon_stderr_log_path();
    let stderr_io = log_path
        .as_ref()
        .and_then(|p| std::fs::File::create(p).ok())
        .map(Stdio::from)
        .unwrap_or_else(Stdio::null);

    let mut cmd = Command::new(&cli);
    sanitize_dev_env(&mut cmd);
    cmd.arg("daemon").arg("run");
    if let Some(ws) = initial_workspace {
        cmd.arg("--workspace").arg(ws);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(stderr_io);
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
    let child = cmd
        .spawn()
        .map_err(|e| format!("failed to start workbench daemon ({}): {e}", cli.display()))?;
    Ok((cli, child, log_path))
}

fn parse_workspace_arg(args: &[String]) -> Option<String> {
    let mut iter = args.iter().skip(1);
    while let Some(arg) = iter.next() {
        if arg == "--workspace" || arg == "-w" {
            return iter.next().cloned();
        }
        if let Some(val) = arg.strip_prefix("--workspace=") {
            return Some(val.to_string());
        }
        if !arg.starts_with('-') {
            return Some(arg.clone());
        }
    }
    None
}

#[tauri::command]
fn save_temp_image(bytes: Vec<u8>, ext: Option<String>) -> Result<String, String> {
    let raw_ext = ext.unwrap_or_else(|| "png".to_string());
    let clean_ext: String = raw_ext
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    let suffix = if clean_ext.is_empty() {
        "png".to_string()
    } else {
        clean_ext.to_lowercase()
    };
    let dir = std::env::temp_dir().join("workbench-drops");
    std::fs::create_dir_all(&dir).map_err(|e| format!("failed to create temp dir: {e}"))?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let path = dir.join(format!("screenshot-{stamp}-{}.{suffix}", std::process::id()));
    std::fs::write(&path, bytes).map_err(|e| format!("failed to write image: {e}"))?;
    Ok(path.display().to_string())
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let h1 = (bytes[i + 1] as char).to_digit(16);
            let h2 = (bytes[i + 2] as char).to_digit(16);
            if let (Some(a), Some(b)) = (h1, h2) {
                out.push(((a << 4) | b) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn strip_line_col_suffix(raw: &str) -> &str {
    // Strip `#L10-L20` / `#...` fragments first.
    let without_frag = raw.split('#').next().unwrap_or(raw);
    // Strip trailing `:line` or `:line:col` when the suffix is purely digits.
    let mut s = without_frag;
    for _ in 0..2 {
        if let Some((head, tail)) = s.rsplit_once(':') {
            if !tail.is_empty() && tail.bytes().all(|b| b.is_ascii_digit()) && !head.is_empty() {
                s = head;
                continue;
            }
        }
        break;
    }
    s
}

fn spawn_os_open(target: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = Command::new("/usr/bin/open");
        c.arg(target);
        c
    };
    #[cfg(target_os = "linux")]
    let mut cmd = {
        let mut c = Command::new("xdg-open");
        c.arg(target);
        c
    };
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("cmd");
        c.args(["/C", "start", "", target]);
        c
    };

    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("failed to open `{target}`: {e}"))?;
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
struct ClipboardPayload {
    text: Option<String>,
    image_path: Option<String>,
}

/// Write UTF-8 text directly to the OS clipboard, bypassing WKWebView's
/// restricted `navigator.clipboard.writeText()` API.
#[tauri::command]
fn clipboard_write_text(text: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let mut child = Command::new("/usr/bin/pbcopy")
            .env("LANG", "en_US.UTF-8")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("failed to launch pbcopy: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(text.as_bytes())
                .map_err(|e| format!("failed to write to pbcopy: {e}"))?;
        }
        let status = child
            .wait()
            .map_err(|e| format!("pbcopy wait failed: {e}"))?;
        if !status.success() {
            return Err(format!("pbcopy exited with {status}"));
        }
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        for (bin, args) in [
            ("wl-copy", &[][..]),
            ("xclip", &["-selection", "clipboard"][..]),
            ("xsel", &["--clipboard", "--input"][..]),
        ] {
            if let Ok(mut child) = Command::new(bin)
                .args(args)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                if let Some(mut stdin) = child.stdin.take() {
                    let _ = stdin.write_all(text.as_bytes());
                }
                if child.wait().map(|s| s.success()).unwrap_or(false) {
                    return Ok(());
                }
            }
        }
        return Err("no clipboard utility (wl-copy, xclip, xsel) found".into());
    }
    #[cfg(target_os = "windows")]
    {
        let mut child = Command::new("clip")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("failed to launch clip: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(text.as_bytes())
                .map_err(|e| format!("failed to write to clip: {e}"))?;
        }
        let _ = child.wait();
        return Ok(());
    }
}

/// Read text (or save a pasted screenshot image to temp file) directly from the
/// OS clipboard, bypassing WKWebView's broken `navigator.clipboard.readText()`.
#[tauri::command]
fn clipboard_read() -> Result<ClipboardPayload, String> {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = Command::new("/usr/bin/pbpaste")
            .env("LANG", "en_US.UTF-8")
            .output()
        {
            if out.status.success() && !out.stdout.is_empty() {
                let text = String::from_utf8_lossy(&out.stdout).into_owned();
                if !text.is_empty() {
                    return Ok(ClipboardPayload {
                        text: Some(text),
                        image_path: None,
                    });
                }
            }
        }

        // No text on clipboard — try saving a clipboard PNG screenshot (e.g. Cmd+Ctrl+Shift+4).
        let dir = std::env::temp_dir().join("workbench-drops");
        let _ = std::fs::create_dir_all(&dir);
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let img_path = dir.join(format!("clipboard-{stamp}-{}.png", std::process::id()));
        let path_str = img_path.display().to_string();
        let script = format!(
            "try\nset p to POSIX file \"{path_str}\"\nset d to the clipboard as «class PNGf»\nset f to open for access p with write permission\nset eof f to 0\nwrite d to f\nclose access f\nreturn \"ok\"\non error\nreturn \"none\"\nend try"
        );
        if let Ok(out) = Command::new("/usr/bin/osascript")
            .args(["-e", &script])
            .output()
        {
            if out.status.success()
                && String::from_utf8_lossy(&out.stdout).trim() == "ok"
                && img_path.is_file()
            {
                return Ok(ClipboardPayload {
                    text: None,
                    image_path: Some(path_str),
                });
            }
        }
        return Ok(ClipboardPayload {
            text: None,
            image_path: None,
        });
    }
    #[cfg(target_os = "linux")]
    {
        for (bin, args) in [
            ("wl-paste", &["-n"][..]),
            ("xclip", &["-o", "-selection", "clipboard"][..]),
            ("xsel", &["--clipboard", "--output"][..]),
        ] {
            if let Ok(out) = Command::new(bin).args(args).output() {
                if out.status.success() && !out.stdout.is_empty() {
                    return Ok(ClipboardPayload {
                        text: Some(String::from_utf8_lossy(&out.stdout).into_owned()),
                        image_path: None,
                    });
                }
            }
        }
        return Ok(ClipboardPayload {
            text: None,
            image_path: None,
        });
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(out) = Command::new("powershell")
            .args(["-NoProfile", "-Command", "Get-Clipboard -Raw"])
            .output()
        {
            if out.status.success() && !out.stdout.is_empty() {
                return Ok(ClipboardPayload {
                    text: Some(String::from_utf8_lossy(&out.stdout).into_owned()),
                    image_path: None,
                });
            }
        }
        return Ok(ClipboardPayload {
            text: None,
            image_path: None,
        });
    }
}

fn trim_trailing_link_punct(raw: &str) -> &str {
    let mut s = raw;
    loop {
        let Some(last) = s.chars().last() else {
            break;
        };
        let strip = match last {
            '.' | ',' | ';' | ':' => true,
            ')' => s.matches(')').count() > s.matches('(').count(),
            ']' => s.matches(']').count() > s.matches('[').count(),
            '}' => s.matches('}').count() > s.matches('{').count(),
            _ => false,
        };
        if strip {
            s = &s[..s.len() - last.len_utf8()];
        } else {
            break;
        }
    }
    s
}

/// Safely open an external URL (`http://`, `https://`, `mailto:`), `file://`
/// hyperlink, or workspace-relative/local file path clicked inside a terminal pane.
#[tauri::command]
fn open_link(uri: String, cwd: Option<String>) -> Result<(), String> {
    let trimmed = uri
        .trim()
        .trim_matches(|c| matches!(c, '<' | '>' | '"' | '\'' | '`'));
    if trimmed.is_empty() {
        return Err("empty link".into());
    }

    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:")
    {
        let clean_url = trim_trailing_link_punct(trimmed);
        return spawn_os_open(clean_url);
    }

    // Convenience: bare `localhost:3000/...` or `127.0.0.1:8080/...`
    if lower.starts_with("localhost:") || lower.starts_with("127.0.0.1:") {
        let clean = trim_trailing_link_punct(trimmed);
        return spawn_os_open(&format!("http://{clean}"));
    }

    // Resolve `file://...` URLs or local/relative file paths.
    let raw_path = if let Some(rest) = trimmed
        .strip_prefix("file://localhost")
        .or_else(|| trimmed.strip_prefix("file://"))
    {
        percent_decode(strip_line_col_suffix(rest))
    } else if trimmed.contains("://") {
        return Err(format!("unsupported link scheme: {trimmed}"));
    } else {
        let clean = trim_trailing_link_punct(trimmed);
        strip_line_col_suffix(clean).to_string()
    };

    let resolve_candidate = |raw: &str| -> Option<PathBuf> {
        let direct = if let Some(rest) = raw.strip_prefix("~/") {
            dirs::home_dir()
                .map(|h| h.join(rest))
                .unwrap_or_else(|| PathBuf::from(raw))
        } else {
            PathBuf::from(raw)
        };
        if direct.is_absolute() && direct.exists() {
            return Some(direct);
        }
        if let Some(base) = cwd.as_deref().filter(|s| !s.is_empty()) {
            let mut cur = PathBuf::from(base);
            for _ in 0..4 {
                let joined = cur.join(raw);
                if joined.exists() {
                    return Some(joined);
                }
                if !cur.pop() {
                    break;
                }
            }
        }
        None
    };

    let candidate = resolve_candidate(&raw_path)
        .or_else(|| {
            raw_path
                .strip_prefix("a/")
                .or_else(|| raw_path.strip_prefix("b/"))
                .and_then(resolve_candidate)
        })
        .ok_or_else(|| format!("path does not exist: {raw_path}"))?;

    spawn_os_open(&candidate.to_string_lossy())
}

#[tauri::command]
fn ensure_daemon() -> Result<DaemonConnectionInfo, String> {
    if let Some(info) = read_running_daemon() {
        return Ok(info);
    }
    let args: Vec<String> = std::env::args().collect();
    let initial_ws = parse_workspace_arg(&args);
    let (cli, mut child, log_path) = spawn_daemon(initial_ws.as_deref())?;

    let deadline = Instant::now() + Duration::from_secs(6);
    while Instant::now() < deadline {
        if let Some(info) = read_running_daemon() {
            return Ok(info);
        }
        if let Ok(Some(status)) = child.try_wait() {
            let stderr = log_path
                .as_ref()
                .and_then(|p| std::fs::read_to_string(p).ok())
                .unwrap_or_default();
            let detail = stderr.trim();
            if detail.is_empty() {
                return Err(format!(
                    "workbench daemon ({}) exited immediately with status {status}",
                    cli.display()
                ));
            }
            return Err(format!(
                "workbench daemon ({}) exited: {detail}",
                cli.display()
            ));
        }
        std::thread::sleep(Duration::from_millis(75));
    }
    Err(format!(
        "Timed out waiting for workbench daemon ({}) to start",
        cli.display()
    ))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
            if let Some(ws) = parse_workspace_arg(&args) {
                let _ = app.emit(
                    "workbench:menu",
                    json!({ "action": "open_workspace", "workspace": ws }),
                );
            }
        }))
        .setup(|app| {
            let palette = MenuItemBuilder::with_id("palette", "Command Palette")
                .accelerator("CmdOrCtrl+P")
                .build(app)?;
            let desk = MenuItemBuilder::with_id("desk", "Toggle Desk").build(app)?;
            let jobs = MenuItemBuilder::with_id("jobs", "Project Jobs").build(app)?;
            let sidebar = MenuItemBuilder::with_id("toggle_sidebar", "Toggle Sidebar")
                .accelerator("CmdOrCtrl+B")
                .build(app)?;
            let split = MenuItemBuilder::with_id("toggle_split", "Toggle Split Terminals")
                .accelerator("CmdOrCtrl+\\")
                .build(app)?;
            let inspector =
                MenuItemBuilder::with_id("toggle_inspector", "Toggle TODO / Notepad").build(app)?;
            let zoom_in = MenuItemBuilder::with_id("zoom_in", "Zoom In")
                .accelerator("CmdOrCtrl+=")
                .build(app)?;
            let zoom_out = MenuItemBuilder::with_id("zoom_out", "Zoom Out")
                .accelerator("CmdOrCtrl+-")
                .build(app)?;
            let zoom_reset = MenuItemBuilder::with_id("zoom_reset", "Actual Size")
                .accelerator("CmdOrCtrl+0")
                .build(app)?;
            let settings = MenuItemBuilder::with_id("settings", "Settings & Themes...")
                .accelerator("CmdOrCtrl+,")
                .build(app)?;

            let copy_item = MenuItemBuilder::with_id("copy", "Copy")
                .accelerator("CmdOrCtrl+C")
                .build(app)?;
            let paste_item = MenuItemBuilder::with_id("paste", "Paste")
                .accelerator("CmdOrCtrl+V")
                .build(app)?;
            let select_all_item = MenuItemBuilder::with_id("select_all", "Select All")
                .accelerator("CmdOrCtrl+A")
                .build(app)?;

            let edit_menu = SubmenuBuilder::new(app, "Edit")
                .item(&PredefinedMenuItem::undo(app, None)?)
                .item(&PredefinedMenuItem::redo(app, None)?)
                .separator()
                .item(&PredefinedMenuItem::cut(app, None)?)
                .item(&copy_item)
                .item(&paste_item)
                .item(&select_all_item)
                .build()?;

            let view_menu = SubmenuBuilder::new(app, "View")
                .item(&palette)
                .separator()
                .item(&desk)
                .item(&jobs)
                .separator()
                .item(&sidebar)
                .item(&split)
                .item(&inspector)
                .separator()
                .item(&zoom_in)
                .item(&zoom_out)
                .item(&zoom_reset)
                .separator()
                .item(&settings)
                .build()?;

            let mut builder = MenuBuilder::new(app);
            #[cfg(target_os = "macos")]
            {
                let app_menu = SubmenuBuilder::new(app, "Workbench")
                    .item(&PredefinedMenuItem::about(app, None, None)?)
                    .separator()
                    .item(&settings)
                    .separator()
                    .item(&PredefinedMenuItem::hide(app, None)?)
                    .item(&PredefinedMenuItem::hide_others(app, None)?)
                    .item(&PredefinedMenuItem::quit(app, None)?)
                    .build()?;
                builder = builder.item(&app_menu);
            }
            let menu = builder.item(&edit_menu).item(&view_menu).build()?;
            app.set_menu(menu)?;

            app.on_menu_event(|app, event| {
                let id = event.id().as_ref();
                let _ = app.emit("workbench:menu", json!({ "action": id }));
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ensure_daemon,
            save_temp_image,
            open_link,
            clipboard_write_text,
            clipboard_read
        ])
        .run(tauri::generate_context!())
        .expect("error while running Workbench desktop application");
}
