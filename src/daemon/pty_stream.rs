//! Per-session raw PTY byte ring buffer and live broadcast fan-out.
//!
//! Desktop clients (`xterm.js`) render the raw PTY byte stream directly rather
//! than flattening through `vt100` -> Ratatui -> ANSI. Keeping a bounded tail
//! of raw bytes per session lets a reconnecting window or freshly focused pane
//! hydrate immediately and then follow live output with zero dropped bytes.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use tokio::sync::broadcast;
use uuid::Uuid;

/// Maximum raw PTY bytes retained per session for instant replay on attach.
pub const MAX_RING_BYTES: usize = 2 * 1024 * 1024;

/// Live broadcast channel capacity (chunks) per session.
const BROADCAST_CAPACITY: usize = 512;

struct SessionStream {
    chunks: VecDeque<Vec<u8>>,
    total_bytes: usize,
    tx: broadcast::Sender<Arc<Vec<u8>>>,
}

impl SessionStream {
    fn new() -> Self {
        let (tx, _) = broadcast::channel(BROADCAST_CAPACITY);
        Self {
            chunks: VecDeque::new(),
            total_bytes: 0,
            tx,
        }
    }

    fn push(&mut self, data: &[u8]) {
        if data.is_empty() {
            return;
        }
        let owned = if data.len() > MAX_RING_BYTES {
            data[data.len() - MAX_RING_BYTES..].to_vec()
        } else {
            data.to_vec()
        };
        let chunk_len = owned.len();
        let shared = Arc::new(owned.clone());

        self.chunks.push_back(owned);
        self.total_bytes += chunk_len;
        while self.total_bytes > MAX_RING_BYTES {
            if let Some(oldest) = self.chunks.pop_front() {
                self.total_bytes = self.total_bytes.saturating_sub(oldest.len());
            } else {
                self.total_bytes = 0;
                break;
            }
        }

        // Ignore SendError (no active subscribers).
        let _ = self.tx.send(shared);
    }

    fn snapshot(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.total_bytes);
        for chunk in &self.chunks {
            out.extend_from_slice(chunk);
        }
        out
    }
}

/// Shared, thread-safe registry of raw PTY byte streams keyed by session ID.
#[derive(Clone, Default)]
pub struct PtyStreamHub {
    sessions: Arc<Mutex<HashMap<Uuid, SessionStream>>>,
}

impl PtyStreamHub {
    pub fn new() -> Self {
        Self::default()
    }

    /// Record raw output bytes for a session and fan out to live subscribers.
    pub fn push(&self, session_id: Uuid, data: &[u8]) {
        if data.is_empty() {
            return;
        }
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .entry(session_id)
            .or_insert_with(SessionStream::new)
            .push(data);
    }

    /// Atomically capture the buffered replay bytes and subscribe to all
    /// subsequent live chunks for `session_id`.
    pub fn subscribe(&self, session_id: Uuid) -> (Vec<u8>, broadcast::Receiver<Arc<Vec<u8>>>) {
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let stream = guard
            .entry(session_id)
            .or_insert_with(SessionStream::new);
        let replay = stream.snapshot();
        let rx = stream.tx.subscribe();
        (replay, rx)
    }

    /// Clear buffered history (e.g. on session restart) while keeping active
    /// subscribers connected.
    pub fn clear(&self, session_id: Uuid) {
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(stream) = guard.get_mut(&session_id) {
            stream.chunks.clear();
            stream.total_bytes = 0;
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

    #[test]
    fn replay_and_live_stream_preserve_order_and_cap_memory() {
        let hub = PtyStreamHub::new();
        let id = Uuid::new_v4();

        hub.push(id, b"hello ");
        hub.push(id, b"world");

        let (replay, mut rx) = hub.subscribe(id);
        assert_eq!(replay, b"hello world");

        hub.push(id, b"!");
        let live = rx.try_recv().unwrap();
        assert_eq!(live.as_slice(), b"!");

        // Pushing more than MAX_RING_BYTES evicts oldest chunks cleanly.
        let big = vec![b'x'; MAX_RING_BYTES + 100];
        hub.push(id, &big);
        let (capped, _) = hub.subscribe(id);
        assert_eq!(capped.len(), MAX_RING_BYTES);
    }
}
