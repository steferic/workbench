//! Per-session authoritative VT state and live PTY broadcast fan-out.
//!
//! Desktop clients (`xterm.js`) attach by receiving a clean server-side VT
//! snapshot (current scrollback + screen cells + cursor + terminal modes,
//! wrapped in DEC 2026 synchronized output) from [`TerminalEmulator`] at the
//! session's current geometry, followed by live PTY byte chunks. This avoids
//! replaying megabytes of stale historical escape sequences authored for older
//! terminal dimensions, and also powers `workbench capture`.

use crate::pty::emulator::{default_emulator, CaptureOptions, TerminalEmulator};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::sync::broadcast;
use uuid::Uuid;

/// Default scrollback depth maintained server-side per session for attach & capture.
const SERVER_SCROLLBACK_ROWS: usize = 2000;

/// Live broadcast channel capacity (chunks) per session.
const BROADCAST_CAPACITY: usize = 512;

struct SessionStream {
    emulator: Box<dyn TerminalEmulator>,
    has_output: bool,
    tx: broadcast::Sender<Arc<Vec<u8>>>,
}

impl SessionStream {
    fn new(rows: u16, cols: u16) -> Self {
        let (tx, _) = broadcast::channel(BROADCAST_CAPACITY);
        Self {
            emulator: default_emulator(rows, cols, SERVER_SCROLLBACK_ROWS),
            has_output: false,
            tx,
        }
    }

    fn push(&mut self, data: &[u8]) {
        if data.is_empty() {
            return;
        }
        self.emulator.process(data);
        self.has_output = true;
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

    /// Clear VT history (e.g. on session restart) while keeping subscribers connected.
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
}
