import type {
  AgentConfigDto,
  DaemonConnectionInfo,
  DaemonEvent,
  DesktopSnapshot,
  MediaDto,
  SessionDto,
  WorkspaceDto,
} from "../types";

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

/** One WebSocket to a daemon: this Mac's, or through it another Mac's. */
export class DaemonClient {
  constructor(
    private readonly resolveInfo: () => Promise<DaemonConnectionInfo>,
    private readonly path = "/ws",
    private readonly maxRetryMs = 1500,
  ) {}

  private retryMs = 1000;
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

  /** True when it had another size: another window was showing it. */
  async resizePty(sessionId: string, rows: number, cols: number): Promise<boolean> {
    try {
      const res = await this.cmd<{ changed?: boolean }>("pty.resize", {
        session_id: sessionId,
        rows,
        cols,
      });
      return res.changed ?? false;
    } catch {
      return false;
    }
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
      const info = await this.resolveInfo();
      if (this.disposed || seq !== this.connectSeq) return;
      this.info = info;
      const url = `ws://127.0.0.1:${info.port}${this.path}?token=${encodeURIComponent(info.token)}`;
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
              // Not on open: a connection to a Mac that is asleep opens here
              // and closes again when that Mac does not answer.
              this.retryMs = 1000;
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
        this.retry(seq);
      };
    } catch (err) {
      if (this.disposed || seq !== this.connectSeq) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.emitStatus(false, msg);
      this.retry(seq);
    }
  }

  /** Try again soon, then less often while it stays away. */
  private retry(seq: number): void {
    if (this.disposed || seq !== this.connectSeq) return;
    this.reconnectTimer = window.setTimeout(() => {
      void this.attemptConnect();
    }, this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, this.maxRetryMs);
  }
}

async function localConnectionInfo(): Promise<DaemonConnectionInfo> {
  if (isTauriEnv()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<DaemonConnectionInfo>("ensure_daemon");
  }
  // Browser dev fallback: read ?port=...&token=... from URL
  const sp = new URLSearchParams(window.location.search);
  const port = Number(sp.get("port") || "0");
  const token = sp.get("token") || "";
  if (!port || !token) {
    throw new Error("Running outside Tauri: pass ?port=<port>&token=<token> from daemon.json");
  }
  return { pid: 0, port, token, version: "dev" };
}

/** What another Mac's daemon sends: its projects, without its settings. */
interface MachineSnapshot {
  workspaces: WorkspaceDto[];
  sessions: Record<string, SessionDto[]>;
  media: MediaDto[];
  agents_config: AgentConfigDto[];
}

interface Link {
  client: DaemonClient;
  snapshot: MachineSnapshot | null;
  /** Ids of its projects and sessions, to know which commands are for it. */
  ids: Set<string>;
  /** Sessions made from here, which a snapshot already on its way misses. */
  created: Set<string>;
  /** Heard from since it last connected; its terminals take input. */
  live: boolean;
}

/**
 * This Mac's daemon and every connected Mac's as one: one snapshot with all
 * the projects, and commands and terminals that go to the Mac they belong to.
 * The rest of the app only sees that some projects have a `machine`.
 */
export class Workbench {
  private readonly local = new DaemonClient(localConnectionInfo);
  private localSnapshot: DesktopSnapshot | null = null;
  private links = new Map<string, Link>();
  private snapshotListeners = new Set<SnapshotListener>();
  private latest: DesktopSnapshot | null = null;
  /**
   * The project of another Mac on show. Kept here, not in any daemon: neither
   * Mac's own window should jump because this one looks at something else.
   */
  private remote: {
    workspaceId: string;
    sessionId: string | null;
    /** What this Mac had selected, to notice when it selects something new. */
    localWorkspaceId: string | null;
  } | null = null;

  constructor() {
    this.local.onSnapshot((snapshot) => {
      this.localSnapshot = snapshot;
      if (this.remote && snapshot.selected_workspace_id !== this.remote.localWorkspaceId) {
        this.remote = null;
      }
      this.syncLinks(snapshot);
      this.publish();
    });
  }

  connect(): Promise<void> {
    return this.local.connect();
  }

  dispose(): void {
    for (const link of this.links.values()) link.client.dispose();
    this.links.clear();
    this.local.dispose();
  }

  onSnapshot(fn: SnapshotListener): () => void {
    this.snapshotListeners.add(fn);
    if (this.latest) fn(this.latest);
    return () => this.snapshotListeners.delete(fn);
  }

  onEvent(fn: EventListener): () => void {
    return this.local.onEvent(fn);
  }

  onStatus(fn: StatusListener): () => void {
    return this.local.onStatus(fn);
  }

  mediaUrl(relativePath: string): string {
    const info = this.local.getConnectionInfo();
    if (!info) return relativePath;
    const sep = relativePath.includes("?") ? "&" : "?";
    return `http://127.0.0.1:${info.port}${relativePath}${sep}token=${encodeURIComponent(info.token)}`;
  }

  subscribePty(sessionId: string, fn: PtyListener): () => void {
    return this.clientFor(sessionId).subscribePty(sessionId, fn);
  }

  sendPtyInput(sessionId: string, textOrBytes: string | Uint8Array): void {
    this.clientFor(sessionId).sendPtyInput(sessionId, textOrBytes);
  }

  pastePty(sessionId: string, text: string): Promise<void> {
    return this.clientFor(sessionId).pastePty(sessionId, text);
  }

  resizePty(sessionId: string, rows: number, cols: number): Promise<boolean> {
    return this.clientFor(sessionId).resizePty(sessionId, rows, cols);
  }

  /** Send a fresh picture of a terminal to everything showing it. */
  refreshPty(sessionId: string): void {
    void this.clientFor(sessionId)
      .cmd("pty.subscribe", { session_id: sessionId })
      .catch(() => {});
  }

  async cmd<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = params.session_id ?? params.workspace_id;
    const owner = typeof id === "string" ? this.ownerOf(id) : null;
    if (!owner) {
      if ((method === "workspace.select" || method === "session.activate") && this.remote) {
        this.remote = null;
        this.publish();
      }
      return this.local.cmd<T>(method, params);
    }
    const [machine, link] = owner;
    if (method === "workspace.select" || method === "session.activate") {
      this.show(link, id as string);
      return { [method === "workspace.select" ? "workspace_id" : "session_id"]: id } as T;
    }
    const result = await link.client.cmd<T>(method, params);
    if (method === "session.create" || method === "session.create_terminal") {
      const created = (result as { session_id?: string | null } | null)?.session_id;
      if (created) {
        link.created.add(created);
        if (this.remote && this.remote.workspaceId === params.workspace_id) {
          this.remote.sessionId = created;
          this.publish();
        }
      }
    } else if (method === "session.thread") {
      const thread = result as { media?: MediaDto[] } | null;
      if (thread?.media) thread.media = thread.media.map((m) => remoteMedia(m, machine));
    }
    return result;
  }

  /** A command for a Mac as a whole, such as adding a project there. */
  cmdOn<T = unknown>(
    machine: string,
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    const link = this.links.get(machine);
    if (!link) return Promise.reject(new Error(`${machine} is not connected`));
    return link.client.cmd<T>(method, params);
  }

  private ownerOf(id: string): [string, Link] | null {
    for (const [name, link] of this.links) {
      if (link.ids.has(id) || link.created.has(id)) return [name, link];
    }
    return null;
  }

  private clientFor(sessionId: string): DaemonClient {
    return this.ownerOf(sessionId)?.[1].client ?? this.local;
  }

  private show(link: Link, id: string): void {
    const sessions = link.snapshot?.sessions ?? {};
    const ofSession = Object.keys(sessions).find((ws) => sessions[ws].some((s) => s.id === id));
    const workspaceId = ofSession ?? id;
    const same = this.remote?.workspaceId === workspaceId;
    this.remote = {
      workspaceId,
      sessionId: ofSession ? id : same ? (this.remote?.sessionId ?? null) : null,
      localWorkspaceId: this.localSnapshot?.selected_workspace_id ?? null,
    };
    this.publish();
  }

  /** Connect to each Mac that can be opened here, and leave removed ones. */
  private syncLinks(snapshot: DesktopSnapshot): void {
    const names = new Set(snapshot.machines.map((m) => m.name));
    for (const [name, link] of this.links) {
      if (!names.has(name)) {
        link.client.dispose();
        this.links.delete(name);
      }
    }
    for (const machine of snapshot.machines) {
      if (!machine.desktop || this.links.has(machine.name)) continue;
      const client = new DaemonClient(
        async () => {
          const info = this.local.getConnectionInfo();
          if (!info) throw new Error("Daemon not connected");
          return info;
        },
        `/machine/${encodeURIComponent(machine.name)}/ws`,
        10_000,
      );
      const link: Link = { client, snapshot: null, ids: new Set(), created: new Set(), live: false };
      this.links.set(machine.name, link);
      client.onSnapshot((raw) => {
        const received = raw as unknown as MachineSnapshot;
        link.snapshot = received;
        link.live = true;
        link.ids = new Set(received.workspaces.map((w) => w.id));
        for (const list of Object.values(received.sessions)) {
          for (const session of list) link.ids.add(session.id);
        }
        this.publish();
      });
      client.onStatus((connected) => {
        if (connected || !link.live) return;
        link.live = false;
        this.publish();
      });
      void client.connect();
    }
  }

  private publish(): void {
    const local = this.localSnapshot;
    if (!local) return;
    const workspaces = [...local.workspaces];
    const sessions = { ...local.sessions };
    const media = [...local.media];
    let launchAgents = local.agents_config;
    for (const [machine, { snapshot }] of this.links) {
      if (!snapshot) continue;
      for (const ws of snapshot.workspaces) {
        workspaces.push({ ...ws, machine });
        sessions[ws.id] = (snapshot.sessions[ws.id] ?? []).map((s) => ({ ...s, machine }));
        if (ws.id === this.remote?.workspaceId) launchAgents = snapshot.agents_config;
      }
      media.push(...snapshot.media.map((m) => remoteMedia(m, machine)));
    }
    // Its Mac was removed, or the project was closed there.
    if (this.remote && !workspaces.some((w) => w.id === this.remote?.workspaceId)) {
      this.remote = null;
    }
    this.latest = {
      ...local,
      workspaces,
      sessions,
      media,
      launch_agents: launchAgents,
      machines: local.machines.map((m) => ({
        ...m,
        open: Boolean(this.links.get(m.name)?.snapshot),
        live: this.links.get(m.name)?.live ?? false,
      })),
      ...(this.remote && {
        selected_workspace_id: this.remote.workspaceId,
        active_session_id: this.remote.sessionId,
      }),
    };
    for (const fn of this.snapshotListeners) fn(this.latest);
  }
}

/** A preview from another Mac, loaded through this Mac's daemon. */
function remoteMedia(item: MediaDto, machine: string): MediaDto {
  const base = `/machine/${encodeURIComponent(machine)}/media/${encodeURIComponent(item.id)}`;
  return {
    ...item,
    url: `${base}/file`,
    poster_url: item.poster_url ? `${base}/poster` : null,
  };
}

export const daemon = new Workbench();
