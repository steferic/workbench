# Workbench Desktop (Tauri v2)

Cross-platform native desktop client for Workbench (macOS, Linux, Windows), built with **Tauri v2**, **React**, **TypeScript**, **Tailwind CSS**, and **`@xterm/xterm` (WebGL)** on top of the headless **`workbench daemon`** Rust core.

## Architecture

- **`workbench daemon`** (`src/daemon/`) owns all PTYs, workspaces, git worktrees, agent status (hooks + OSC 7501), TODO queues, jobs, dev server discovery, media library, repo map canvas, control socket, and Tailscale phone server. Closing the desktop window never kills running agents.
- **`workbench-desktop`** discovers or spawns `workbench daemon` automatically, reads the `0600` loopback discovery file (`<config_dir>/workbench/runtime/daemon.json`), and connects over an authenticated loopback WebSocket (`127.0.0.1`).
- **Zero double-emulation:** Raw PTY bytes stream over 17-byte-header binary WebSocket frames straight into `xterm.js` (WebGL, with automatic canvas fallback), while a 2 MiB per-session ring buffer rehydrates panes immediately on reconnect or tab switch.

## Features & Shortcuts

- **Native Terminal UX**
  - **macOS:** `Cmd+C` copies selection, `Cmd+V` bracketed-pastes, `Cmd+A` selects all, `Ctrl+C` sends `SIGINT`, `Cmd+K` clears scrollback, `Cmd+Backspace` kills line, `Cmd+Left/Right` jumps line ends, `Option+Left/Right` jumps words.
  - **Windows / Linux:** `Ctrl+Shift+C` (or `Ctrl+C` with selection) copies, `Ctrl+Shift+V` (and `Ctrl+V` on Windows) bracketed-pastes, `Ctrl+C` without selection sends `SIGINT`.
  - **All platforms:** `Shift+Enter` sends multi-line newline (`\x1b\r`), `Cmd/Ctrl+F` opens in-terminal search, drag-and-drop inserts shell-escaped file paths, clickable URLs open natively, and the History button toggles structured `.jsonl` conversation transcripts for Claude/Codex.
- **App Navigation**
  - `Cmd/Ctrl+P` — Command Palette (jump to workspaces, sessions, views, and actions)
  - `Cmd/Ctrl+B` — Toggle Workspaces & Sessions sidebar
  - `Cmd/Ctrl+\` — Toggle Split Pinned Terminals
  - `Cmd/Ctrl+,` — Open Settings & Utilities (14 themes synced live with `xterm.js`, Agents config editor, Ambient Sounds, Tailscale Phone QR, Interactive Cross-Mac Machines console)
  - `Cmd/Ctrl+1..9` — Quick-switch sessions in the active workspace
- **Full Workbench Parity & Desktop Exclusives:**
  - **Term | Thread | Diff mode switcher** per pane: toggle instantaneously (without resetting your live `xterm.js` PTY) between raw GPU terminal, **Rich Thread mode** (live-updating Markdown, fenced code blocks with 1-click Copy, collapsible tool traces, inline `workbench preview` images/video, blocked prompt quick-answers, and bottom composer), and **Interactive Diff Review** (Working Tree vs Branch vs Base, file sidebar with `+`/`-` stats, click/Shift-click lines to stage `path:line` review comments, and Send to Agent Now or Queue in TODO).
  - **Docked Live Dev-Server Preview Pane:** Side-by-side resizable preview auto-populated from detected workspace/worktree dev servers (`src/ports.rs`), responsive viewport presets (Full / Desktop / Tablet / Mobile), side-by-side 2-URL comparison mode (ideal for parallel worktrees), and a bottom visual feedback bar that sends URL + viewport + optional screenshot attachment straight to the active agent.
  - Worktree isolation (switch & merge confirmation), Manager quick-launch, Terminal start-command editor, Parallel agent races, Desk decisions inbox, Project Jobs (Overview, Runs, Lessons, Prompt, Run/Force/Improve/New), Servers inspector, TODO queue + live agent steps + autosaved Notepad drawer, in-app Media Preview (images + HTML5 video), embedded Repo Map Canvas, and native OS notifications when a background agent blocks.

## Development

```bash
# 1. Build the Rust CLI/daemon binary at repo root
cargo build --bin workbench

# 2. Install desktop dependencies (first time)
npm --prefix workbench-desktop install

# 3. Launch the Tauri desktop app in dev mode (auto-spawns `workbench daemon`)
npm --prefix workbench-desktop run tauri dev
```

> **Note on `state.lock`:** `workbench daemon` and the standalone Ratatui TUI share the same `state.lock` to prevent concurrent writes to `state.json`. If you already have a standalone `workbench` TUI running, quit it first (`Ctrl+Q` → `y`) and click **Retry Connection** in the desktop window. Daemon startup diagnostics are logged to `<config_dir>/workbench/runtime/daemon-startup.log`.

## Production Build

```bash
# Build release workbench CLI + daemon
cargo build --release

# Build native desktop bundle (.app/.dmg on macOS, .AppImage/.deb on Linux, .msi/.exe on Windows)
npm --prefix workbench-desktop run tauri build
```

Once built or installed, running `workbench .` from any terminal ensures `workbench daemon` is running, registers the directory, and opens/focuses the desktop window. Use `workbench --tui` (or run over SSH) to use the Ratatui terminal UI instead.
