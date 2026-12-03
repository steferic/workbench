import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Map as MapIcon, X, Terminal as TerminalIcon } from "lucide-react";
import type { DesktopSnapshot, SessionDto, ThemePaletteDto } from "./types";
import { daemon, isTauriEnv } from "./lib/daemon";
import { Sidebar } from "./components/Sidebar";
import { TerminalPane } from "./components/TerminalPane";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { CommandPalette } from "./components/CommandPalette";
import { DeskView } from "./components/DeskView";
import { JobsModal } from "./components/JobsModal";
import { ParallelModal } from "./components/ParallelModal";
import { MediaOverlay } from "./components/MediaOverlay";
import { SettingsModal } from "./components/SettingsModal";
import { StatusBar } from "./components/StatusBar";

const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const parse = (h: string) => {
    const clean = h.replace("#", "");
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
    ];
  };
  const [r1, g1, b1] = parse(hexA);
  const [r2, g2, b2] = parse(hexB);
  const r = Math.round(r1 * (1 - weightB) + r2 * weightB);
  const g = Math.round(g1 * (1 - weightB) + g2 * weightB);
  const b = Math.round(b1 * (1 - weightB) + b2 * weightB);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

function applyThemeCss(t: ThemePaletteDto) {
  const root = document.documentElement.style;
  const surface = mixHex(t.bg, t.fg, t.is_dark ? 0.045 : 0.035);
  const surface2 = mixHex(t.bg, t.fg, t.is_dark ? 0.085 : 0.065);
  root.setProperty("--wb-bg", t.bg);
  root.setProperty("--wb-surface", surface);
  root.setProperty("--wb-surface-2", surface2);
  root.setProperty("--wb-fg", t.fg);
  root.setProperty("--wb-fg-dim", t.fg_dim);
  root.setProperty("--wb-fg-faint", t.fg_faint);
  root.setProperty("--wb-inactive", t.inactive);
  root.setProperty("--wb-border", t.border);
  root.setProperty("--wb-border-focused", t.border_focused);
  root.setProperty("--wb-accent", t.accent);
  root.setProperty("--wb-active", t.active);
  root.setProperty("--wb-success", t.success);
  root.setProperty("--wb-warning", t.warning);
  root.setProperty("--wb-error", t.error);
  root.setProperty("--wb-info", t.info);
  root.setProperty("--wb-special", t.special);
  root.setProperty("--wb-command", t.command);
  root.setProperty("--wb-danger", t.danger);
  root.setProperty("--wb-on-accent", t.on_accent);
  root.setProperty("--wb-selection", t.selection_bg);
}

async function sendBlockedNotification(title: string, body: string) {
  if (!isTauriEnv()) return;
  try {
    const notif = await import("@tauri-apps/plugin-notification");
    let granted = await notif.isPermissionGranted();
    if (!granted) {
      const perm = await notif.requestPermission();
      granted = perm === "granted";
    }
    if (granted) {
      notif.sendNotification({ title, body });
    }
  } catch {
    // ignore if notifications unavailable
  }
}

export function App() {
  const [snapshot, setSnapshot] = useState<DesktopSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [connError, setConnError] = useState<string | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(268);
  const [sidebarTab, setSidebarTab] = useState<"agents" | "terminals" | "servers">("agents");
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [splitRatio, setSplitRatio] = useState(0.62);
  const [focusedSessionId, setFocusedSessionId] = useState<string | null>(null);

  const [deskOpen, setDeskOpen] = useState(false);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [parallelOpen, setParallelOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [canvasUrl, setCanvasUrl] = useState<string | null>(null);
  const [mediaId, setMediaId] = useState<string | null>(null);

  const dragModeRef = useRef<"sidebar" | "split" | null>(null);
  const mainAreaRef = useRef<HTMLDivElement | null>(null);

  // Connect to daemon & listen for snapshots and push events.
  useEffect(() => {
    const unsubSnap = daemon.onSnapshot((snap) => {
      setSnapshot(snap);
      applyThemeCss(snap.theme);
      if (snap.active_media_id) {
        setMediaId(snap.active_media_id);
      }
    });

    const unsubStatus = daemon.onStatus((ok, err) => {
      setConnected(ok);
      setConnError(err);
    });

    const unsubEvent = daemon.onEvent((ev) => {
      if (ev.event === "agent_blocked") {
        const ws = String(ev.data.workspace_name ?? "Workbench");
        const label = String(ev.data.label ?? "Agent");
        const reason = String(ev.data.reason ?? "Needs your input");
        void sendBlockedNotification(`${ws} · ${label} needs input`, reason);
      } else if (ev.event === "media_presented" && typeof ev.data.id === "string") {
        setMediaId(ev.data.id);
      } else if (ev.event === "focus_window" && isTauriEnv()) {
        void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
          const win = getCurrentWindow();
          await win.unminimize();
          await win.show();
          await win.setFocus();
        });
      }
    });

    void daemon.connect();

    return () => {
      unsubSnap();
      unsubStatus();
      unsubEvent();
      daemon.dispose();
    };
  }, []);

  // Listen to native menu / CLI single-instance events from Tauri shell.
  useEffect(() => {
    if (!isTauriEnv()) return;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      unlisten = await listen<{ action?: string; workspace?: string }>(
        "workbench:menu",
        (event) => {
          const act = event.payload?.action;
          if (act === "palette") setPaletteOpen(true);
          else if (act === "settings") setSettingsOpen(true);
          else if (act === "jobs") setJobsOpen(true);
          else if (act === "desk") setDeskOpen((v) => !v);
          else if (act === "toggle_sidebar") setSidebarOpen((v) => !v);
          else if (act === "toggle_split") void daemon.cmd("session.toggle_split");
          else if (act === "toggle_inspector") setInspectorOpen((v) => !v);
          else if (act === "open_workspace" && event.payload?.workspace) {
            void daemon.cmd("workspace.add", { path: event.payload.workspace });
          }
        },
      );
    });
    return () => {
      unlisten?.();
    };
  }, []);

  const selectedWs = useMemo(
    () => snapshot?.workspaces.find((w) => w.id === snapshot.selected_workspace_id),
    [snapshot],
  );

  const wsSessions = useMemo<SessionDto[]>(
    () => (selectedWs && snapshot ? snapshot.sessions[selectedWs.id] ?? [] : []),
    [selectedWs, snapshot],
  );

  const activeSession = useMemo<SessionDto | undefined>(() => {
    if (!snapshot) return undefined;
    if (snapshot.active_session_id) {
      for (const list of Object.values(snapshot.sessions)) {
        const found = list.find((s) => s.id === snapshot.active_session_id);
        if (found) return found;
      }
    }
    return wsSessions[0];
  }, [snapshot, wsSessions]);

  const pinnedSessions = useMemo<SessionDto[]>(() => {
    if (!selectedWs || !snapshot?.split_view_enabled) return [];
    const byId = new Map(wsSessions.map((s) => [s.id, s]));
    return selectedWs.pinned_terminal_ids
      .map((id) => byId.get(id))
      .filter((s): s is SessionDto => Boolean(s));
  }, [selectedWs, snapshot?.split_view_enabled, wsSessions]);

  const handleSelectWorkspace = useCallback((workspaceId: string) => {
    setDeskOpen(false);
    setCanvasUrl(null);
    void daemon.cmd("workspace.select", { workspace_id: workspaceId });
  }, []);

  const handleSelectSession = useCallback((sessionId: string) => {
    setDeskOpen(false);
    setCanvasUrl(null);
    setFocusedSessionId(sessionId);
    void daemon.cmd("session.activate", { session_id: sessionId });
  }, []);

  const handleOpenCanvas = useCallback(async (workspaceId: string) => {
    try {
      const res = await daemon.cmd<{ url: string }>("workspace.open_canvas", {
        workspace_id: workspaceId,
      });
      setDeskOpen(false);
      setCanvasUrl(res.url);
    } catch {
      // ignore
    }
  }, []);

  // Global app shortcuts (Cmd/Ctrl+P, Cmd/Ctrl+B, Cmd/Ctrl+\, Cmd/Ctrl+,, Cmd+1..9)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === "p") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (mod && key === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (mod && key === "\\") {
        e.preventDefault();
        void daemon.cmd("session.toggle_split");
      } else if (mod && key === ",") {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else if (mod && /^[1-9]$/.test(key)) {
        const idx = parseInt(key, 10) - 1;
        const target = wsSessions[idx];
        if (target) {
          e.preventDefault();
          handleSelectSession(target.id);
        }
      } else if (e.key === "Escape") {
        if (paletteOpen) setPaletteOpen(false);
        else if (mediaId) {
          setMediaId(null);
          void daemon.cmd("media.dismiss");
        } else if (jobsOpen) setJobsOpen(false);
        else if (parallelOpen) setParallelOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    wsSessions,
    handleSelectSession,
    paletteOpen,
    mediaId,
    jobsOpen,
    parallelOpen,
    settingsOpen,
  ]);

  // Resizable dividers
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (dragModeRef.current === "sidebar") {
        setSidebarWidth(Math.max(210, Math.min(440, e.clientX)));
      } else if (dragModeRef.current === "split" && mainAreaRef.current) {
        const rect = mainAreaRef.current.getBoundingClientRect();
        const ratio = (e.clientX - rect.left) / Math.max(rect.width, 1);
        setSplitRatio(Math.max(0.28, Math.min(0.8, ratio)));
      }
    };
    const onUp = () => {
      dragModeRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  if (!snapshot) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="text-sm font-semibold">Workbench</div>
        <div
          className="text-xs max-w-lg whitespace-pre-wrap selectable leading-relaxed"
          style={{ color: "var(--wb-fg-dim)" }}
        >
          {connError || "Connecting to workbench daemon..."}
        </div>
        {connError && (
          <button
            type="button"
            onClick={() => void daemon.connect()}
            className="mt-1 px-3 py-1.5 rounded-md text-xs font-medium border hover:opacity-90"
            style={{
              backgroundColor: "var(--wb-surface)",
              borderColor: "var(--wb-border-focused)",
              color: "var(--wb-fg)",
            }}
          >
            Retry Connection
          </button>
        )}
      </div>
    );
  }

  const showSplit = pinnedSessions.length > 0;
  const activeIsPinned =
    showSplit && activeSession && pinnedSessions.some((p) => p.id === activeSession.id);
  const mainSession = activeIsPinned
    ? wsSessions.find((s) => !pinnedSessions.some((p) => p.id === s.id)) ?? activeSession
    : activeSession;

  return (
    <div className="h-full w-full flex flex-col overflow-hidden">
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left sidebar */}
        {sidebarOpen && (
          <>
            <Sidebar
              snapshot={snapshot}
              width={sidebarWidth}
              activeTab={sidebarTab}
              onTabChange={setSidebarTab}
              onSelectWorkspace={handleSelectWorkspace}
              onSelectSession={handleSelectSession}
              onOpenParallel={() => setParallelOpen(true)}
              onOpenCanvas={(wsId) => void handleOpenCanvas(wsId)}
            />
            <div
              onMouseDown={() => {
                dragModeRef.current = "sidebar";
              }}
              className="w-1 cursor-col-resize hover:opacity-100 opacity-0 transition-opacity shrink-0"
              style={{ backgroundColor: "var(--wb-accent)" }}
            />
          </>
        )}

        {/* Main workspace content area */}
        <main
          ref={mainAreaRef}
          className="flex-1 flex min-w-0 min-h-0 p-2 gap-1.5 overflow-hidden relative"
        >
          {deskOpen ? (
            <DeskView
              snapshot={snapshot}
              onClose={() => setDeskOpen(false)}
              onOpenBlockedSession={(shortId) => {
                for (const list of Object.values(snapshot.sessions)) {
                  const found = list.find((s) => s.short_id === shortId);
                  if (found) {
                    handleSelectSession(found.id);
                    return;
                  }
                }
              }}
            />
          ) : canvasUrl ? (
            <div
              className="flex flex-col h-full w-full rounded-lg border overflow-hidden"
              style={{ borderColor: "var(--wb-border-focused)" }}
            >
              <div
                className="flex items-center justify-between px-3 py-1.5 border-b text-xs"
                style={{
                  backgroundColor: "var(--wb-surface)",
                  borderColor: "var(--wb-border)",
                }}
              >
                <div className="flex items-center gap-2 font-medium">
                  <MapIcon className="w-3.5 h-3.5" style={{ color: "var(--wb-accent)" }} />
                  Repository Map · {selectedWs?.name}
                </div>
                <button
                  type="button"
                  onClick={() => setCanvasUrl(null)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border"
                  style={{
                    backgroundColor: "var(--wb-surface-2)",
                    borderColor: "var(--wb-border)",
                    color: "var(--wb-fg)",
                  }}
                >
                  <X className="w-3 h-3" /> Back to Terminal
                </button>
              </div>
              <iframe
                src={canvasUrl}
                title="Repository Map Canvas"
                className="flex-1 w-full border-0 bg-white"
              />
            </div>
          ) : (
            <>
              <div
                className="h-full min-w-0 flex flex-col"
                style={{
                  width: showSplit ? `${Math.round(splitRatio * 100)}%` : "100%",
                }}
              >
                {mainSession ? (
                  <TerminalPane
                    key={mainSession.id}
                    session={mainSession}
                    theme={snapshot.theme}
                    focused={
                      focusedSessionId === mainSession.id ||
                      (!focusedSessionId && mainSession.id === activeSession?.id)
                    }
                    pinned={false}
                    onFocus={() => setFocusedSessionId(mainSession.id)}
                    onPinToggle={() =>
                      void daemon.cmd("session.pin", { session_id: mainSession.id })
                    }
                  />
                ) : (
                  <div
                    className="h-full w-full rounded-lg border flex flex-col items-center justify-center gap-3 text-center p-8"
                    style={{
                      backgroundColor: "var(--wb-surface)",
                      borderColor: "var(--wb-border)",
                    }}
                  >
                    <TerminalIcon
                      className="w-8 h-8"
                      style={{ color: "var(--wb-accent)" }}
                    />
                    <div className="text-sm font-semibold">
                      {selectedWs ? `No active session in ${selectedWs.name}` : "Welcome to Workbench"}
                    </div>
                    <div className="text-xs max-w-sm" style={{ color: "var(--wb-fg-dim)" }}>
                      Launch Claude, Codex, Gemini, or a terminal from the left sidebar, or press{" "}
                      <kbd className="px-1.5 py-0.5 rounded border text-[11px]">
                        {isMac ? "⌘P" : "Ctrl+P"}
                      </kbd>{" "}
                      to open the command palette.
                    </div>
                  </div>
                )}
              </div>

              {showSplit && (
                <>
                  <div
                    onMouseDown={() => {
                      dragModeRef.current = "split";
                    }}
                    className="w-1 cursor-col-resize rounded hover:opacity-100 opacity-30 transition-opacity shrink-0"
                    style={{ backgroundColor: "var(--wb-border-focused)" }}
                  />
                  <div className="flex-1 min-w-0 h-full flex flex-col gap-1.5 overflow-hidden">
                    {pinnedSessions.map((pinned) => (
                      <div key={pinned.id} className="flex-1 min-h-0">
                        <TerminalPane
                          session={pinned}
                          theme={snapshot.theme}
                          focused={focusedSessionId === pinned.id}
                          pinned
                          onFocus={() => setFocusedSessionId(pinned.id)}
                          onPinToggle={() =>
                            void daemon.cmd("session.unpin", { session_id: pinned.id })
                          }
                        />
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}

          {/* Floating toasts from daemon */}
          {snapshot.toasts.length > 0 && (
            <div className="fixed bottom-10 right-4 z-40 space-y-1.5 pointer-events-none">
              {snapshot.toasts.map((t, i) => (
                <div
                  key={i}
                  className="px-3 py-2 rounded-lg border shadow-lg text-xs max-w-sm"
                  style={{
                    backgroundColor: "var(--wb-surface)",
                    borderColor:
                      t.level === "error"
                        ? "var(--wb-error)"
                        : t.level === "warning"
                          ? "var(--wb-warning)"
                          : t.level === "success"
                            ? "var(--wb-success)"
                            : "var(--wb-accent)",
                    color: "var(--wb-fg)",
                  }}
                >
                  {t.message}
                </div>
              ))}
            </div>
          )}
        </main>

        {/* Right collapsible TODO / Steps / Notepad inspector */}
        {inspectorOpen && (
          <InspectorDrawer workspace={selectedWs} session={mainSession} />
        )}
      </div>

      <StatusBar
        connected={connected}
        error={connError}
        snapshot={snapshot}
        deskOpen={deskOpen}
        inspectorOpen={inspectorOpen}
        onToggleDesk={() => setDeskOpen((v) => !v)}
        onOpenJobs={() => setJobsOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenPalette={() => setPaletteOpen(true)}
        onToggleSplit={() => void daemon.cmd("session.toggle_split")}
        onToggleInspector={() => setInspectorOpen((v) => !v)}
        onOpenLatestMedia={() => {
          const latest = snapshot.media[snapshot.media.length - 1];
          if (latest) setMediaId(latest.id);
        }}
      />

      <CommandPalette
        open={paletteOpen}
        snapshot={snapshot}
        onClose={() => setPaletteOpen(false)}
        onSelectWorkspace={handleSelectWorkspace}
        onSelectSession={handleSelectSession}
        onOpenDesk={() => setDeskOpen(true)}
        onOpenJobs={() => setJobsOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenParallel={() => setParallelOpen(true)}
        onOpenCanvas={(wsId) => void handleOpenCanvas(wsId)}
        onToggleSplit={() => void daemon.cmd("session.toggle_split")}
        onToggleInspector={() => setInspectorOpen((v) => !v)}
      />

      <JobsModal
        open={jobsOpen}
        snapshot={snapshot}
        onClose={() => setJobsOpen(false)}
        onJumpSession={handleSelectSession}
      />

      <ParallelModal
        open={parallelOpen}
        snapshot={snapshot}
        onClose={() => setParallelOpen(false)}
      />

      <MediaOverlay
        items={snapshot.media}
        activeId={mediaId}
        onSelect={setMediaId}
        onClose={() => {
          setMediaId(null);
          void daemon.cmd("media.dismiss");
        }}
      />

      <SettingsModal
        open={settingsOpen}
        snapshot={snapshot}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}

export default App;
