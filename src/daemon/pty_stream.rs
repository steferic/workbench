//! Per-session authoritative VT state and live PTY broadcast fan-out.
//!
//! Desktop clients (`xterm.js`) attach by receiving a clean server-side VT
//! snapshot (current scrollback + screen cells + cursor + terminal modes,
//! wrapped in DEC 2026 synchronized output) from [`TerminalEmulator`] at the
//! session's current geometry, followed by live PTY byte chunks. This avoids
//! replaying megabytes of stale historical escape sequences authored for older
//! terminal dimensions, and also powers `workbench capture`.

use crate::pty::emulator::{default_emulator, CaptureFormat, CaptureOptions, TerminalEmulator};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::Path;
use std::sync::{Arc, Mutex};
use tokio::sync::broadcast;
use uuid::Uuid;

/// Default scrollback depth maintained server-side per session for attach & capture.
const SERVER_SCROLLBACK_ROWS: usize = 2000;

/// Live broadcast channel capacity (chunks) per session.
const BROADCAST_CAPACITY: usize = 512;

/// Maximum snapshot file size we will read back on daemon startup (2 MiB).
const MAX_SNAPSHOT_FILE_BYTES: u64 = 2 * 1024 * 1024;

const SNAPSHOT_SCHEMA_VERSION: u32 = 1;

const RESTORED_DIVIDER: &[u8] =
    b"\x1b[0m\x1b[?25h\x1b[?2004l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\r\n\x1b[2m\xe2\x94\x80\xe2\x94\x80\xe2\x94\x80 restored after daemon restart \xe2\x94\x80\xe2\x94\x80\xe2\x94\x80\x1b[0m\r\n";

#[derive(Debug, Serialize, Deserialize)]
struct PersistedPtySnapshot {
    version: u32,
    rows: u16,
    cols: u16,
    alt_screen: bool,
    vt_b64: String,
    #[serde(default)]
    plain_tail: String,
}

struct SessionStream {
    emulator: Box<dyn TerminalEmulator>,
    has_output: bool,
    dirty: bool,
    /// True when populated from a persisted snapshot on daemon startup and not
    /// yet handed off to a newly spawned process.
    restored: bool,
    /// Captured plain screen text for a restored alternate-screen session,
    /// flushed into normal scrollback when the resumed process takes over.
    restored_alt_lines: String,
    tx: broadcast::Sender<Arc<Vec<u8>>>,
}

impl SessionStream {
    fn new(rows: u16, cols: u16) -> Self {
        let (tx, _) = broadcast::channel(BROADCAST_CAPACITY);
        Self {
            emulator: default_emulator(rows, cols, SERVER_SCROLLBACK_ROWS),
            has_output: false,
            dirty: false,
            restored: false,
            restored_alt_lines: String::new(),
            tx,
        }
    }

    fn push(&mut self, data: &[u8]) {
        if data.is_empty() {
            return;
        }
        self.emulator.process(data);
        self.has_output = true;
        self.dirty = true;
        let shared = Arc::new(data.to_vec());
        // Ignore SendError (no active subscribers).
        let _ = self.tx.send(shared);
    }

    fn resize(&mut self, rows: u16, cols: u16) {
        self.emulator.resize(rows, cols);
    }

    fn snapshot(&mut self) -> Vec<u8> {
        if !self.has_output {
            return Vec::new();
        }
        self.emulator.snapshot_vt()
    }

    fn capture(&mut self, opts: CaptureOptions) -> String {
        if !self.has_output {
            return String::new();
        }
        self.emulator.capture(opts)
    }

    fn clear(&mut self) {
        self.emulator.clear();
        self.has_output = false;
        self.dirty = false;
        self.restored = false;
        self.restored_alt_lines.clear();
    }

    /// Transition a snapshot restored from a prior daemon run so the newly
    /// spawned/resumed PTY begins cleanly below the preserved scrollback.
    fn prepare_for_session_start(&mut self) {
        if !self.restored {
            self.clear();
            return;
        }
        self.restored = false;
        let mut transition = Vec::new();
        if self.emulator.is_alternate_screen() {
            // Exit alt-screen cleanly and preserve the prior screen's text in
            // normal scrollback so nothing vanishes when the resumed TUI starts.
            transition.extend_from_slice(b"\x1b[?1049l\x1b[0m");
            let saved = std::mem::take(&mut self.restored_alt_lines);
            if !saved.is_empty() {
                for line in saved.lines() {
                    transition.extend_from_slice(line.as_bytes());
                    transition.extend_from_slice(b"\r\n");
                }
            }
        } else {
            self.restored_alt_lines.clear();
        }
        transition.extend_from_slice(RESTORED_DIVIDER);
        self.push(&transition);
    }

    fn to_persisted(&mut self) -> PersistedPtySnapshot {
        let (rows, cols) = self.emulator.size();
        let alt_screen = self.emulator.is_alternate_screen();
        let vt = self.emulator.snapshot_vt();
        let plain_tail = if alt_screen {
            self.emulator.capture(CaptureOptions {
                format: CaptureFormat::Text,
                unwrap: false,
                trim: true,
                max_lines: Some(200),
            })
        } else {
            String::new()
        };
        PersistedPtySnapshot {
            version: SNAPSHOT_SCHEMA_VERSION,
            rows,
            cols,
            alt_screen,
            vt_b64: base64::engine::general_purpose::STANDARD.encode(vt),
            plain_tail,
        }
    }
}

/// Shared, thread-safe registry of live PTY streams and server-side VT emulators.
#[derive(Clone, Default)]
pub struct PtyStreamHub {
    sessions: Arc<Mutex<HashMap<Uuid, SessionStream>>>,
}

impl PtyStreamHub {
    pub fn new() -> Self {
        Self::default()
    }

    /// Record raw output bytes for a session, advance its server-side VT state,
    /// and fan out to live subscribers.
    pub fn push(&self, session_id: Uuid, data: &[u8]) {
        if data.is_empty() {
            return;
        }
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .entry(session_id)
            .or_insert_with(|| SessionStream::new(36, 120))
            .push(data);
    }

    /// Keep the server-side VT emulator geometry synchronized with the PTY.
    pub fn resize(&self, session_id: Uuid, rows: u16, cols: u16) {
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .entry(session_id)
            .or_insert_with(|| SessionStream::new(rows, cols))
            .resize(rows, cols);
    }

    /// Atomically serialize the authoritative VT snapshot and subscribe to all
    /// subsequent live chunks for `session_id`.
    pub fn subscribe(&self, session_id: Uuid) -> (Vec<u8>, broadcast::Receiver<Arc<Vec<u8>>>) {
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let stream = guard
            .entry(session_id)
            .or_insert_with(|| SessionStream::new(36, 120));
        let replay = stream.snapshot();
        let rx = stream.tx.subscribe();
        (replay, rx)
    }

    /// Capture a session's screen and scrollback for CLI / agent inspection.
    pub fn capture(&self, session_id: Uuid, opts: CaptureOptions) -> Option<String> {
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        guard.get_mut(&session_id).map(|s| s.capture(opts))
    }

    /// Prepare a session stream for a newly spawned PTY: preserve restored
    /// scrollback from a prior daemon run once, or clear live state on a fresh
    /// restart.
    pub fn prepare_for_session_start(&self, session_id: Uuid) {
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(stream) = guard.get_mut(&session_id) {
            stream.prepare_for_session_start();
        }
    }

    /// Clear VT history (e.g. on explicit session clear) while keeping subscribers connected.
    #[allow(dead_code)]
    pub fn clear(&self, session_id: Uuid) {
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(stream) = guard.get_mut(&session_id) {
            stream.clear();
        }
    }

    /// Drop state for a deleted session.
    pub fn remove(&self, session_id: Uuid) {
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(&session_id);
    }

    /// Persist VT snapshots for all active sessions in `valid_ids` to `dir` so
    /// scrollback survives daemon restarts. When `only_dirty` is true, only
    /// sessions that received new output since the last checkpoint are written.
    pub fn save_snapshots(&self, dir: &Path, valid_ids: &HashSet<Uuid>, only_dirty: bool) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            let _ = std::fs::DirBuilder::new()
                .recursive(true)
                .mode(0o700)
                .create(dir);
        }
        #[cfg(not(unix))]
        {
            let _ = std::fs::create_dir_all(dir);
        }

        let to_write: Vec<(Uuid, PersistedPtySnapshot)> = {
            let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            let mut out = Vec::new();
            for (sid, stream) in guard.iter_mut() {
                if !stream.has_output || !valid_ids.contains(sid) {
                    continue;
                }
                if only_dirty && !stream.dirty {
                    continue;
                }
                out.push((*sid, stream.to_persisted()));
                stream.dirty = false;
            }
            out
        };

        for (sid, snap) in to_write {
            let Ok(bytes) = serde_json::to_vec(&snap) else {
                continue;
            };
            let path = dir.join(format!("{sid}.json"));
            let tmp = dir.join(format!("{sid}.json.tmp"));
            let write_ok = (|| -> std::io::Result<()> {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    let mut f = std::fs::OpenOptions::new()
                        .write(true)
                        .create(true)
                        .truncate(true)
                        .mode(0o600)
                        .open(&tmp)?;
                    f.write_all(&bytes)?;
                    f.sync_all()?;
                }
                #[cfg(not(unix))]
                {
                    std::fs::write(&tmp, &bytes)?;
                }
                std::fs::rename(&tmp, &path)?;
                Ok(())
            })();
            if let Err(err) = write_ok {
                let _ = std::fs::remove_file(&tmp);
                crate::logger::warn(format!("failed to persist PTY snapshot for {sid}: {err}"));
            }
        }

        // Prune snapshots for deleted sessions.
        if let Ok(entries) = std::fs::read_dir(dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.extension().and_then(|e| e.to_str()) != Some("json") {
                    continue;
                }
                let keep = path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .and_then(|s| Uuid::parse_str(s).ok())
                    .is_some_and(|id| valid_ids.contains(&id));
                if !keep {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
    }

    /// Rehydrate saved VT snapshots on daemon startup for sessions still in `valid_ids`.
    pub fn load_snapshots(&self, dir: &Path, valid_ids: &HashSet<Uuid>) -> usize {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return 0;
        };
        let mut loaded = 0usize;
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());

        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let Some(sid) = path
                .file_stem()
                .and_then(|s| s.to_str())
                .and_then(|s| Uuid::parse_str(s).ok())
            else {
                continue;
            };
            if !valid_ids.contains(&sid) {
                let _ = std::fs::remove_file(&path);
                continue;
            }
            let Ok(meta) = std::fs::metadata(&path) else {
                continue;
            };
            if meta.len() > MAX_SNAPSHOT_FILE_BYTES {
                continue;
            }
            let Ok(raw) = std::fs::read(&path) else {
                continue;
            };
            let Ok(snap) = serde_json::from_slice::<PersistedPtySnapshot>(&raw) else {
                continue;
            };
            if snap.version != SNAPSHOT_SCHEMA_VERSION {
                continue;
            }
            let Ok(vt) = base64::engine::general_purpose::STANDARD.decode(&snap.vt_b64) else {
                continue;
            };
            if vt.is_empty() {
                continue;
            }

            let mut stream = SessionStream::new(snap.rows.max(2), snap.cols.max(10));
            stream.emulator.process(&vt);
            stream.has_output = true;
            stream.dirty = false;
            stream.restored = true;
            stream.restored_alt_lines = if snap.alt_screen {
                snap.plain_tail
            } else {
                String::new()
            };
            guard.insert(sid, stream);
            loaded += 1;
        }
        loaded
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pty::emulator::CaptureFormat;

    #[test]
    fn replay_snapshot_and_live_stream_preserve_rendered_state() {
        let hub = PtyStreamHub::new();
        let id = Uuid::new_v4();

        hub.resize(id, 10, 40);
        hub.push(id, b"hello ");
        hub.push(id, b"world");

        let (replay, mut rx) = hub.subscribe(id);
        let mut client = vt100::Parser::new(10, 40, 100);
        client.process(&replay);
        assert!(client.screen().contents().contains("hello world"));

        hub.push(id, b"!");
        let live = rx.try_recv().unwrap();
        assert_eq!(live.as_slice(), b"!");

        let captured = hub
            .capture(
                id,
                CaptureOptions {
                    format: CaptureFormat::Text,
                    unwrap: false,
                    trim: true,
                    max_lines: None,
                },
            )
            .unwrap();
        assert_eq!(captured, "hello world!");
    }

    #[test]
    fn snapshots_survive_daemon_restart_for_normal_and_alt_screen_sessions() {
        let dir = tempfile::tempdir().unwrap();
        let hub = PtyStreamHub::new();
        let shell_id = Uuid::new_v4();
        let agent_id = Uuid::new_v4();
        let deleted_id = Uuid::new_v4();

        hub.resize(shell_id, 6, 60);
        for i in 1..=10 {
            hub.push(shell_id, format!("shell-line-{i}\r\n").as_bytes());
        }

        hub.resize(agent_id, 6, 60);
        hub.push(
            agent_id,
            b"\x1b[?1049h\x1b[1;1HClaude prior answer\r\nsecond row",
        );

        hub.resize(deleted_id, 6, 60);
        hub.push(deleted_id, b"gone\r\n");

        let valid: HashSet<Uuid> = [shell_id, agent_id].into_iter().collect();
        hub.save_snapshots(dir.path(), &valid, false);
        assert!(dir.path().join(format!("{shell_id}.json")).is_file());
        assert!(dir.path().join(format!("{agent_id}.json")).is_file());
        assert!(!dir.path().join(format!("{deleted_id}.json")).exists());

        // Restore into a fresh daemon's hub.
        let restored_hub = PtyStreamHub::new();
        assert_eq!(restored_hub.load_snapshots(dir.path(), &valid), 2);

        // Before spawn, both sessions immediately report their preserved text.
        let pre_shell = restored_hub
            .capture(shell_id, CaptureOptions::default())
            .unwrap();
        assert!(pre_shell.contains("shell-line-1"));
        assert!(pre_shell.contains("shell-line-10"));

        let pre_agent = restored_hub
            .capture(agent_id, CaptureOptions::default())
            .unwrap();
        assert!(pre_agent.contains("Claude prior answer"));

        // First session start after restart preserves history with a divider
        // and exits alt-screen cleanly for the resumed agent.
        restored_hub.prepare_for_session_start(shell_id);
        restored_hub.push(shell_id, b"new-shell-prompt$ ");
        let post_shell = restored_hub
            .capture(shell_id, CaptureOptions::default())
            .unwrap();
        assert!(post_shell.contains("shell-line-1"));
        assert!(post_shell.contains("restored after daemon restart"));
        assert!(post_shell.contains("new-shell-prompt$"));

        restored_hub.prepare_for_session_start(agent_id);
        let post_agent = restored_hub
            .capture(agent_id, CaptureOptions::default())
            .unwrap();
        assert!(post_agent.contains("Claude prior answer"));
        assert!(post_agent.contains("restored after daemon restart"));

        // A subsequent explicit restart clears live state normally.
        restored_hub.prepare_for_session_start(shell_id);
        let cleared = restored_hub
            .capture(shell_id, CaptureOptions::default())
            .unwrap();
        assert!(cleared.is_empty());
    }
}
