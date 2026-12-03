# Tauri v2 Desktop & Headless Daemon Architecture

## Motivation

Running interactive, redraw-heavy coding agents (Claude Code, Codex, nvim) inside a Ratatui TUI imposed a "double terminal emulation" ceiling (`PTY -> vt100 -> ratatui -> ANSI -> host terminal`): host terminals intercepted `Cmd+C`/`Cmd+V`/`Cmd+1..9`, selection broke soft wraps, and rich views (repo map canvas, video previews) already had to break out into an external browser.

To deliver native cross-platform desktop polish (macOS, Linux, Windows) while keeping the Ratatui TUI for SSH/CLI workflows, Workbench was split into a **headless Rust daemon (`workbench daemon`)** and a **Tauri v2 desktop client (`workbench-desktop/`)**.

## Architecture Overview

### 1. Headless Daemon (`src/daemon/`)
- **`src/daemon/pty_stream.rs` (`PtyStreamHub`)**: Captures raw PTY output bytes from `Action::PtyOutput` into a bounded 2 MiB ring buffer per session and fans out live chunks via `tokio::sync::broadcast`. Desktop clients hydrate immediately on subscribe and stream raw VT bytes straight into `xterm.js`.
- **`src/daemon/protocol.rs`**: Defines `DesktopSnapshot` (full projected state of workspaces, sessions, live hook/OSC 7501 status, TODO queues, live agent steps, desk decisions, dev servers, jobs, media library, configured agents, 14 themes, sounds, remote Mac agents, toasts) and 17-byte binary PTY frames (`[u8 tag][16-byte session UUID][raw payload]`: `0x01` input, `0x02` live output, `0x03` replay).
- **`src/daemon/server.rs`**: Authenticated loopback `axum` HTTP + WebSocket server bound to `127.0.0.1:0` (ephemeral port). Security relies on a 256-bit random bearer token stored in `<config_dir>/workbench/runtime/daemon.json` (mode `0600` on Unix) alongside PID and port. Exposes `/health`, `/api/workspace`, `/api/shutdown`, `Range`-capable `/api/media/{id}` & `/poster`, and `/ws`.
- **`src/daemon/mod.rs`**: Runs the headless event loop reusing `AppState`, `process_action`, `PtyManager`, `persistence`, `control` socket (`WORKBENCH_CONTROL_SOCK`), Tailscale `remote` server, `canvas`, `media`, `helpers`, `comms_tick`, `todo_dispatch`, `servers`, `jobs`, and ambient audio. Also provides synchronous CLI helpers (`running_info`, `ensure_running`, `register_workspace`, `stop_daemon`, `launch_desktop`).

### 2. Tauri v2 Desktop Client (`workbench-desktop/`)
- **Rust shell (`workbench-desktop/src-tauri/`)**: Uses Tauri v2 with `dialog`, `notification`, `opener`, and `single-instance` plugins. Discovers or auto-spawns `workbench daemon` (profile-matched in dev builds, capturing startup stderr to `runtime/daemon-startup.log`), registers native OS Edit/View menus, and handles single-instance CLI handoff when `workbench .` is invoked from a terminal.
- **Frontend (`workbench-desktop/src/`)**: Vite + React 19 + TypeScript + Tailwind CSS v4 + `@xterm/xterm` (`WebglAddon` with automatic canvas fallback, `FitAddon`, `WebLinksAddon`, `SearchAddon`, `Unicode11Addon`).
- **Native shortcuts**: `Cmd+C`/`Cmd+V`/`Cmd+A`/`Cmd+F`/`Cmd+K`/`Ctrl+C` (`SIGINT`) on macOS; `Ctrl+Shift+C`/`V` (and `Ctrl+V` on Windows) on Linux/Windows; `Shift+Enter` multi-line prompt entry; file drag-and-drop; and native OS notifications on `agent_blocked` events.

### 3. Terminal-First CLI (`src/main.rs`)
- `workbench` / `workbench .` / `workbench --workspace <dir>`: Ensures `workbench daemon` is running, registers the directory, and opens/focuses `workbench-desktop` when available locally; falls back automatically to Ratatui on `--tui`, SSH (`SSH_CONNECTION`/`SSH_TTY`), headless Linux, or when no desktop binary is present.
- `workbench daemon run|start|status|stop`: Explicit daemon lifecycle control.
- Existing CLI subcommands (`agents`, `ask`, `handoff`, `wait`, `preview`, `helper`, `jobs`, `explain`, `machines`, `send`, `prompts`) remain unchanged via the control socket.

## Future Follow-ups
- Bundle `workbench`, `wbhook`, and `wbport` sidecars in Tauri release CI workflows.
- Optional Phase 5: Allow `workbench --tui` to attach as a client to `workbench daemon` so desktop and SSH TUI clients can share live sessions simultaneously.
