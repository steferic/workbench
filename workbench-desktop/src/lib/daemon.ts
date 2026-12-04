import type { DaemonConnectionInfo, DaemonEvent, DesktopSnapshot } from "../types";

const TAG_PTY_INPUT = 0x01;
const TAG_PTY_OUTPUT = 0x02;
const TAG_PTY_REPLAY = 0x03;

const textEncoder = new TextEncoder();

export function isTauriEnv(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function uuidToBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, "");
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToUuid(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

type PtyListener = (data: Uint8Array, isReplay: boolean) => void;
type SnapshotListener = (snap: DesktopSnapshot) => void;
type EventListener = (ev: DaemonEvent) => void;
type StatusListener = (connected: boolean, error: string | null) => void;

export class DaemonClient {
  private ws: WebSocket | null = null;
  private connectSeq = 0;
  private info: DaemonConnectionInfo | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private ptyListeners = new Map<string, Set<PtyListener>>();
  private snapshotListeners = new Set<SnapshotListener>();
  private eventListeners = new Set<EventListener>();
  private statusListeners = new Set<StatusListener>();
  private latestSnapshot: DesktopSnapshot | null = null;
  private reconnectTimer: number | null = null;
  private disposed = false;

  getConnectionInfo(): DaemonConnectionInfo | null {
    return this.info;
  }

  mediaUrl(relativePath: string): string {
    if (!this.info) return relativePath;
    const sep = relativePath.includes("?") ? "&" : "?";
    return `http://127.0.0.1:${this.info.port}${relativePath}${sep}token=${encodeURIComponent(this.info.token)}`;
  }

  async connect(): Promise<void> {
    this.disposed = false;
    await this.attemptConnect();
  }

  private detachAndClose(ws: WebSocket | null): void {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    } catch {
      // ignore close errors on already-closed sockets
    }
  }

  dispose(): void {
    this.disposed = true;
    this.connectSeq += 1;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.detachAndClose(this.ws);
    this.ws = null;
    for (const [, p] of this.pending) {
      p.reject(new Error("Connection disposed"));
    }
    this.pending.clear();
  }

  onSnapshot(fn: SnapshotListener): () => void {
    this.snapshotListeners.add(fn);
    if (this.latestSnapshot) {
      fn(this.latestSnapshot);
    }
    return () => this.snapshotListeners.delete(fn);
  }

  onEvent(fn: EventListener): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  onStatus(fn: StatusListener): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  subscribePty(sessionId: string, fn: PtyListener): () => void {
    let set = this.ptyListeners.get(sessionId);
    const isFirst = !set || set.size === 0;
    if (!set) {
      set = new Set();
      this.ptyListeners.set(sessionId, set);
    }
    set.add(fn);

    if (isFirst && this.ws?.readyState === WebSocket.OPEN) {
      void this.cmd("pty.subscribe", { session_id: sessionId }).catch(() => {});
    }

    return () => {
      const current = this.ptyListeners.get(sessionId);
      if (!current) return;
      current.delete(fn);
      if (current.size === 0) {
        this.ptyListeners.delete(sessionId);
        if (this.ws?.readyState === WebSocket.OPEN) {
          void this.cmd("pty.unsubscribe", { session_id: sessionId }).catch(() => {});
        }
      }
    };
  }

  sendPtyInput(sessionId: string, textOrBytes: string | Uint8Array): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const payload =
      typeof textOrBytes === "string" ? textEncoder.encode(textOrBytes) : textOrBytes;
    const frame = new Uint8Array(17 + payload.length);
    frame[0] = TAG_PTY_INPUT;
    frame.set(uuidToBytes(sessionId), 1);
    frame.set(payload, 17);
    this.ws.send(frame.buffer);
  }

  async pastePty(sessionId: string, text: string): Promise<void> {
    await this.cmd("pty.paste", { session_id: sessionId, text });
  }

  resizePty(sessionId: string, rows: number, cols: number): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    void this.cmd("pty.resize", { session_id: sessionId, rows, cols }).catch(() => {});
  }

  async cmd<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Daemon not connected");
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      this.ws?.send(JSON.stringify({ type: "cmd", id, method, params }));
    });
  }

  private emitStatus(connected: boolean, error: string | null) {
    for (const fn of this.statusListeners) {
      fn(connected, error);
    }
  }

  private async resolveConnectionInfo(): Promise<DaemonConnectionInfo> {
    if (isTauriEnv()) {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke<DaemonConnectionInfo>("ensure_daemon");
    }
    // Browser dev fallback: read ?port=...&token=... from URL
    const sp = new URLSearchParams(window.location.search);
    const port = Number(sp.get("port") || "0");
    const token = sp.get("token") || "";
    if (!port || !token) {
      throw new Error(
        "Running outside Tauri: pass ?port=<port>&token=<token> from daemon.json",
      );
    }
    return { pid: 0, port, token, version: "dev" };
  }

  private async attemptConnect(): Promise<void> {
    if (this.disposed) return;
    const seq = ++this.connectSeq;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    // Always tear down any existing socket before opening a new one so we never
    // end up with two live WebSockets double-delivering PTY output frames.
    this.detachAndClose(this.ws);
    this.ws = null;

    try {
      const info = await this.resolveConnectionInfo();
      if (this.disposed || seq !== this.connectSeq) return;
      this.info = info;
      const url = `ws://127.0.0.1:${info.port}/ws?token=${encodeURIComponent(info.token)}`;
      const ws = new WebSocket(url);
      ws.binaryType = "arraybuffer";
      this.ws = ws;

      ws.onopen = () => {
        if (this.disposed || this.ws !== ws) {
          this.detachAndClose(ws);
          return;
        }
        this.emitStatus(true, null);
        // Re-subscribe all mounted terminal panes after reconnect.
        for (const sessionId of this.ptyListeners.keys()) {
          void this.cmd("pty.subscribe", { session_id: sessionId }).catch(() => {});
        }
      };

      ws.onmessage = (ev) => {
        if (this.disposed || this.ws !== ws) return;
        if (ev.data instanceof ArrayBuffer) {
          const view = new Uint8Array(ev.data);
          if (view.length < 17) return;
          const tag = view[0];
          if (tag !== TAG_PTY_OUTPUT && tag !== TAG_PTY_REPLAY) return;
          const sessionId = bytesToUuid(view.subarray(1, 17));
          const payload = view.subarray(17);
          const listeners = this.ptyListeners.get(sessionId);
          if (listeners) {
            for (const fn of listeners) {
              fn(payload, tag === TAG_PTY_REPLAY);
            }
          }
          return;
        }
        if (typeof ev.data === "string") {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.type === "snapshot" && msg.state) {
              this.latestSnapshot = msg.state as DesktopSnapshot;
              for (const fn of this.snapshotListeners) {
                fn(this.latestSnapshot);
              }
            } else if (msg.type === "res") {
              const p = this.pending.get(msg.id);
              if (p) {
                this.pending.delete(msg.id);
                if (msg.ok) {
                  p.resolve(msg.result);
                } else {
                  p.reject(new Error(msg.error || "Command failed"));
                }
              }
            } else if (msg.type === "event") {
              for (const fn of this.eventListeners) {
                fn({ event: msg.event, data: msg.data || {} });
              }
            }
          } catch {
            // ignore malformed JSON
          }
        }
      };

      ws.onerror = () => {
        // onclose will schedule retry
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        for (const [, p] of this.pending) {
          p.reject(new Error("Connection closed"));
        }
        this.pending.clear();
        this.emitStatus(false, "Reconnecting to workbench daemon...");
        if (!this.disposed && seq === this.connectSeq) {
          this.reconnectTimer = window.setTimeout(() => {
            void this.attemptConnect();
          }, 1000);
        }
      };
    } catch (err) {
      if (this.disposed || seq !== this.connectSeq) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.emitStatus(false, msg);
      if (!this.disposed) {
        this.reconnectTimer = window.setTimeout(() => {
          void this.attemptConnect();
        }, 1500);
      }
    }
  }
}

export const daemon = new DaemonClient();
