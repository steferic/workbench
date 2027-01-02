import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Map as MapIcon,
  X,
  Terminal as TerminalIcon,
  PanelLeftOpen,
  Plus,
  Columns2,
  Rows2,
  Globe,
  PanelRight,
  MessageSquareText,
  FileDiff,
  Layers,
  Inbox,
  Settings,
  Command,
} from "lucide-react";
import type { DesktopSnapshot, SessionDto } from "./types";
import { daemon, isTauriEnv } from "./lib/daemon";
import { nativeCopyText, nativeReadClipboard } from "./lib/files";
import { applyThemeCss } from "./lib/theme";
import {
  buildDefaultLayout,
  closePane,
  countPanes,
  createSinglePane,
  findFirstPane,
  findPaneById,
  findPaneBySession,
  loadSavedLayouts,
  reconcileLayout,
  saveLayouts,
  setPaneSession,
  splitPane,
  updateRatio,
  type LayoutNode,
  type SplitDirection,
} from "./lib/layout";
import { Sidebar } from "./components/Sidebar";
import { SplitTreeView } from "./components/SplitTreeView";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { CommandPalette } from "./components/CommandPalette";
import { DeskView } from "./components/DeskView";
import { JobsModal } from "./components/JobsModal";
import { ParallelModal } from "./components/ParallelModal";
import { MediaOverlay } from "./components/MediaOverlay";
import { SettingsModal, type SettingsTab } from "./components/SettingsModal";
import { PairRequestDialog } from "./components/Machines";
import { MacsWindow, type FileDrop, type MacsTab } from "./components/MacsWindow";
import { PreviewPane } from "./components/PreviewPane";
import { AgentStatusBadge, DiffStatBadge, ProviderIcon } from "./components/Icons";

const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const ZOOM_STORAGE_KEY = "workbench.desktop.zoom.v1";
const MIN_ZOOM = 0.75;
const MAX_ZOOM = 1.6;
const ZOOM_STEP = 0.1;

function clampZoom(z: number): number {
  return Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z)) * 100) / 100;
}

function isEditableNonXterm(
  el: Element | null,
): el is HTMLInputElement | HTMLTextAreaElement {
  return (
    (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
    !el.classList.contains("xterm-helper-textarea") &&
    !el.readOnly &&
    !el.disabled
  );
}

function insertTextIntoEditable(
  el: HTMLInputElement | HTMLTextAreaElement,
  text: string,
) {
  el.focus();
  const prev = el.value;
  try {
    if (document.execCommand("insertText", false, text) && el.value !== prev) {
      return;
    }
  } catch {
    // fall through to controlled value setter
  }
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) {
    setter.call(el, next);
  } else {
    el.value = next;
  }
  const caret = start + text.length;
  el.setSelectionRange(caret, caret);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function loadSavedZoom(): number {
  try {
    const raw = window.localStorage.getItem(ZOOM_STORAGE_KEY);
    if (!raw) return 1;
    const n = Number(raw);
    return Number.isFinite(n) ? clampZoom(n) : 1;
  } catch {
    return 1;
  }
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
  const [sidebarWidth, setSidebarWidth] = useState(248);
  const [sidebarTab, setSidebarTab] = useState<"agents" | "terminals" | "servers">("agents");
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [layoutsByWs, setLayoutsByWs] = useState<Record<string, LayoutNode>>(() =>
    loadSavedLayouts(),
  );
  const [focusedPaneId, setFocusedPaneId] = useState<string | null>(null);
  const [focusArea, setFocusArea] = useState<"pane" | "agents">("pane");
  const [zoomLevel, setZoomLevel] = useState<number>(() => loadSavedZoom());
  const [mainViewMode, setMainViewMode] = useState<"terminal" | "thread" | "diff">("terminal");
  const [newMenuOpen, setNewMenuOpen] = useState(false);

  const [deskOpen, setDeskOpen] = useState(false);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [parallelOpen, setParallelOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("themes");
  const [macsTab, setMacsTab] = useState<MacsTab | null>(null);
  const [fileDrop, setFileDrop] = useState<FileDrop | null>(null);
  const openMacs = useCallback((tab: MacsTab) => {
    setFileDrop(null);
    setMacsTab(tab);
  }, []);
  const openSettings = useCallback((tab: SettingsTab = "themes") => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [canvasUrl, setCanvasUrl] = useState<string | null>(null);
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewRatio, setPreviewRatio] = useState(0.54);

  const dragModeRef = useRef<"sidebar" | "preview" | null>(null);
  const mainAreaRef = useRef<HTMLDivElement | null>(null);
  const agentsPanelRef = useRef<HTMLDivElement | null>(null);
  const focusedPaneRef = useRef<string | null>(null);
  focusedPaneRef.current = focusedPaneId;
  const layoutsByWsRef = useRef(layoutsByWs);
  layoutsByWsRef.current = layoutsByWs;
  const pendingActivateRef = useRef<{ sessionId: string; until: number } | null>(null);
  const splitTargetSessionsRef = useRef<Set<string>>(new Set());
  // Sessions just put into a pane, by expiry time. The daemon answers a create
  // at once but sends the session list on a later tick; until then the layout
  // must not prune these panes as belonging to unknown sessions.
  const pendingPaneSessionsRef = useRef<Map<string, number>>(new Map());
  // Splits waiting on the daemon to create their terminal.
  const splitsInFlightRef = useRef(0);
  const prevActiveSessionRef = useRef<string | null>(null);
  const prevPinnedByWsRef = useRef<Map<string, Set<string>>>(new Map());

  useEffect(() => {
    saveLayouts(layoutsByWs);
  }, [layoutsByWs]);

  // Apply global UI + terminal zoom (`Cmd/Ctrl +`, `-`, `0`) via native Tauri WebView zoom.
  useEffect(() => {
    try {
      window.localStorage.setItem(ZOOM_STORAGE_KEY, String(zoomLevel));
    } catch {
      // ignore storage quota errors
    }
    (window as Window & { __wbZoom?: number }).__wbZoom = zoomLevel;
    if (isTauriEnv()) {
      void import("@tauri-apps/api/webview")
        .then(({ getCurrentWebview }) => getCurrentWebview().setZoom(zoomLevel))
        .then(() => {
          window.setTimeout(() => window.dispatchEvent(new Event("resize")), 40);
        })
        .catch(() => {});
    } else {
      document.documentElement.style.fontSize = `${Math.round(16 * zoomLevel)}px`;
      window.dispatchEvent(new Event("resize"));
    }
  }, [zoomLevel]);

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
      } else if (ev.event === "hub_alert" && Array.isArray(ev.data.lines)) {
        void sendBlockedNotification(String(ev.data.title), ev.data.lines.join("\n"));
      } else if (ev.event === "media_presented" && typeof ev.data.id === "string") {
        setMediaId(ev.data.id);
      } else if (ev.event === "split_pane" && typeof ev.data.session_id === "string") {
        const sid = ev.data.session_id;
        const wsId =
          typeof ev.data.workspace_id === "string" ? ev.data.workspace_id : null;
        const direction: SplitDirection =
          ev.data.direction === "below" || ev.data.direction === "vertical"
            ? "vertical"
            : "horizontal";
        splitTargetSessionsRef.current.add(sid);
        pendingPaneSessionsRef.current.set(sid, Date.now() + 5000);
        if (wsId) {
          setDeskOpen(false);
          setCanvasUrl(null);
          setLayoutsByWs((prev) => {
            const existing = prev[wsId];
            if (!existing) {
              const single = createSinglePane(sid);
              setFocusedPaneId(single.id);
              return { ...prev, [wsId]: single };
            }
            const already = findPaneBySession(existing, sid);
            if (already) {
              setFocusedPaneId(already.id);
              return prev;
            }
            const targetId =
              (focusedPaneRef.current &&
                findPaneById(existing, focusedPaneRef.current)?.id) ||
              findFirstPane(existing).id;
            const { tree, newPaneId } = splitPane(existing, targetId, direction, sid);
            setFocusedPaneId(newPaneId);
            return { ...prev, [wsId]: tree };
          });
        }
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
          else if (act === "zoom_in") setZoomLevel((z) => clampZoom(z + ZOOM_STEP));
          else if (act === "zoom_out") setZoomLevel((z) => clampZoom(z - ZOOM_STEP));
          else if (act === "zoom_reset") setZoomLevel(1);
          else if (act === "copy") {
            const active = document.activeElement;
            if (isEditableNonXterm(active)) {
              const start = active.selectionStart ?? 0;
              const end = active.selectionEnd ?? 0;
              if (end > start) {
                void nativeCopyText(active.value.slice(start, end));
                return;
              }
            }
            const inXterm =
              active instanceof HTMLElement &&
              (active.classList.contains("xterm-helper-textarea") ||
                Boolean(active.closest(".xterm")));
            if (inXterm) {
              window.dispatchEvent(new CustomEvent("workbench:term-copy"));
              return;
            }
            const domSel = window.getSelection()?.toString() ?? "";
            if (domSel.length > 0) {
              void nativeCopyText(domSel);
            } else {
              window.dispatchEvent(new CustomEvent("workbench:term-copy"));
            }
          } else if (act === "paste") {
            const active = document.activeElement;
            void nativeReadClipboard().then((clip) => {
              if (!clip.text && !clip.imagePath) return;
              if (isEditableNonXterm(active) && clip.text) {
                insertTextIntoEditable(active, clip.text);
                return;
              }
              if (
                active instanceof HTMLElement &&
                active.isContentEditable &&
                clip.text
              ) {
                document.execCommand("insertText", false, clip.text);
                return;
              }
              window.dispatchEvent(
                new CustomEvent("workbench:term-paste", { detail: clip }),
              );
            });
          } else if (act === "select_all") {
            const active = document.activeElement;
            if (isEditableNonXterm(active)) {
              active.select();
              return;
            }
            const inXterm =
              active instanceof HTMLElement &&
              (active.classList.contains("xterm-helper-textarea") ||
                Boolean(active.closest(".xterm")));
            if (inXterm || !active || active === document.body) {
              window.dispatchEvent(new CustomEvent("workbench:term-select-all"));
            } else {
              document.execCommand("selectAll");
            }
          } else if (act === "open_workspace" && event.payload?.workspace) {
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

  const sessionsById = useMemo(
    () => new Map(wsSessions.map((s) => [s.id, s])),
    [wsSessions],
  );

  // Every session on every connected Mac: a pane can show one from another
  // project, opened beside this project's own.
  const allSessionsById = useMemo(() => {
    const all = new Map<string, SessionDto>();
    for (const list of Object.values(snapshot?.sessions ?? {})) {
      for (const s of list) all.set(s.id, s);
    }
    return all;
  }, [snapshot]);
  const allSessionsRef = useRef(allSessionsById);
  allSessionsRef.current = allSessionsById;
  const selectedWsIdRef = useRef<string | null>(null);
  selectedWsIdRef.current = selectedWs?.id ?? null;

  /**
   * Tell the daemon which session you are in. Activating one from another
   * project would take the whole window there, so a pane opened beside this
   * project's own only gets the focus.
   */
  const activateInProject = useCallback((sessionId: string) => {
    const session = allSessionsRef.current.get(sessionId);
    if (session && session.workspace_id !== selectedWsIdRef.current) return;
    prevActiveSessionRef.current = sessionId;
    pendingActivateRef.current = { sessionId, until: Date.now() + 1500 };
    void daemon.cmd("session.activate", { session_id: sessionId });
  }, []);

  const fallbackSessionId = useMemo<string | null>(() => {
    if (activeSession && sessionsById.has(activeSession.id)) {
      return activeSession.id;
    }
    return wsSessions[0]?.id ?? null;
  }, [activeSession, sessionsById, wsSessions]);

  const currentLayout = useMemo<LayoutNode | null>(() => {
    if (!selectedWs) return null;
    const validIds = new Set(allSessionsById.keys());
    const now = Date.now();
    for (const [id, until] of pendingPaneSessionsRef.current) {
      if (validIds.has(id) || until < now) pendingPaneSessionsRef.current.delete(id);
      else validIds.add(id);
    }
    const saved = layoutsByWs[selectedWs.id];
    if (saved) {
      const awaited = new Set(
        (snapshot?.machines ?? []).filter((m) => !m.open).map((m) => m.name),
      );
      return reconcileLayout(saved, validIds, fallbackSessionId, awaited);
    }
    if (!fallbackSessionId) return null;
    const initialPinned = snapshot?.split_view_enabled
      ? selectedWs.pinned_terminal_ids.filter((id) => validIds.has(id))
      : [];
    return buildDefaultLayout(fallbackSessionId, initialPinned);
  }, [
    selectedWs,
    allSessionsById,
    layoutsByWs,
    fallbackSessionId,
    snapshot?.machines,
    snapshot?.split_view_enabled,
  ]);

  const currentLayoutRef = useRef<LayoutNode | null>(null);
  currentLayoutRef.current = currentLayout;

  // Seed persisted layout map when a workspace is opened for the first time
  // or reconcile away deleted sessions.
  useEffect(() => {
    if (!selectedWs || !currentLayout) return;
    if (layoutsByWs[selectedWs.id] !== currentLayout) {
      setLayoutsByWs((prev) => {
        if (prev[selectedWs.id] === currentLayout) return prev;
        return { ...prev, [selectedWs.id]: currentLayout };
      });
    }
  }, [selectedWs, currentLayout, layoutsByWs]);

  const effectiveFocusedPaneId = useMemo<string | null>(() => {
    if (!currentLayout) return null;
    if (focusedPaneId && findPaneById(currentLayout, focusedPaneId)) {
      return focusedPaneId;
    }
    return findFirstPane(currentLayout).id;
  }, [currentLayout, focusedPaneId]);

  const focusedSession = useMemo<SessionDto | undefined>(() => {
    if (!currentLayout || !effectiveFocusedPaneId) return activeSession;
    const pane = findPaneById(currentLayout, effectiveFocusedPaneId);
    return (pane && allSessionsById.get(pane.sessionId)) || activeSession;
  }, [currentLayout, effectiveFocusedPaneId, allSessionsById, activeSession]);

  const pickTargetPaneForSession = useCallback(
    (
      existing: LayoutNode | null | undefined,
      sessionId: string,
      wsSessionMap: Map<string, SessionDto>,
      preferredPaneId: string | null,
    ): { tree: LayoutNode; paneId: string } => {
      if (!existing) {
        const single = createSinglePane(sessionId);
        return { tree: single, paneId: single.id };
      }
      const already = findPaneBySession(existing, sessionId);
      if (already) {
        return { tree: existing, paneId: already.id };
      }
      const incoming = wsSessionMap.get(sessionId);
      const focusedPane = preferredPaneId ? findPaneById(existing, preferredPaneId) : null;
      const focusedPaneSession = focusedPane
        ? wsSessionMap.get(focusedPane.sessionId)
        : undefined;

      // When selecting an agent, prefer the focused pane if it's already an agent pane;
      // otherwise put it in the primary/first pane so we never clobber side terminal splits.
      let targetPaneId: string;
      if (incoming?.is_agent) {
        targetPaneId =
          focusedPane && focusedPaneSession?.is_agent
            ? focusedPane.id
            : findFirstPane(existing).id;
      } else {
        targetPaneId = focusedPane?.id ?? findFirstPane(existing).id;
      }

      return {
        tree: setPaneSession(existing, targetPaneId, sessionId),
        paneId: targetPaneId,
      };
    },
    [],
  );

  // Keep layout synced when the daemon activates a newly created or switched session.
  // Intentionally reads `layoutsByWsRef` / `currentLayoutRef` instead of putting them in
  // the dependency array so local tab clicks never re-trigger this effect against a stale
  // `snapshot.active_session_id` before the daemon confirms the switch.
  useEffect(() => {
    const nextActiveId = snapshot?.active_session_id ?? null;
    if (!selectedWs || !nextActiveId) return;

    const pending = pendingActivateRef.current;
    if (pending) {
      if (nextActiveId === pending.sessionId) {
        pendingActivateRef.current = null;
        prevActiveSessionRef.current = nextActiveId;
        return;
      }
      if (Date.now() < pending.until) {
        return;
      }
      pendingActivateRef.current = null;
    }

    if (nextActiveId === prevActiveSessionRef.current) {
      return;
    }
    // Wait until the workspace's session list contains `nextActiveId` before marking handled.
    if (!sessionsById.has(nextActiveId)) return;
    prevActiveSessionRef.current = nextActiveId;

    if (splitTargetSessionsRef.current.has(nextActiveId)) {
      splitTargetSessionsRef.current.delete(nextActiveId);
      return;
    }
    // A split's new terminal can show up as active before the create call
    // returns; leave it for the split to place instead of swapping it into
    // the focused pane.
    if (splitsInFlightRef.current > 0) {
      const existing = layoutsByWsRef.current[selectedWs.id] ?? currentLayoutRef.current;
      if (!existing || !findPaneBySession(existing, nextActiveId)) return;
    }

    const { tree, paneId } = pickTargetPaneForSession(
      layoutsByWsRef.current[selectedWs.id] ?? currentLayoutRef.current,
      nextActiveId,
      sessionsById,
      focusedPaneRef.current,
    );
    setLayoutsByWs((prev) =>
      prev[selectedWs.id] === tree ? prev : { ...prev, [selectedWs.id]: tree },
    );
    setFocusedPaneId(paneId);
  }, [
    snapshot?.active_session_id,
    selectedWs?.id,
    sessionsById,
    pickTargetPaneForSession,
  ]);

  // Keep Sidebar pin/unpin button working harmoniously with the binary split tree.
  // Track previous pinned IDs *per workspace* so switching workspaces never treats
  // another workspace's existing pinned terminals as newly pinned splits.
  useEffect(() => {
    if (!selectedWs) return;
    const nextPinned = new Set(selectedWs.pinned_terminal_ids);
    const prevPinned = prevPinnedByWsRef.current.get(selectedWs.id);
    prevPinnedByWsRef.current.set(selectedWs.id, nextPinned);
    if (!prevPinned) return;

    for (const id of nextPinned) {
      if (!prevPinned.has(id) && sessionsById.has(id)) {
        const existing = layoutsByWs[selectedWs.id] ?? currentLayout;
        if (!existing || findPaneBySession(existing, id)) continue;
        const targetId =
          (focusedPaneRef.current &&
            findPaneById(existing, focusedPaneRef.current)?.id) ||
          findFirstPane(existing).id;
        const { tree, newPaneId } = splitPane(existing, targetId, "horizontal", id);
        setLayoutsByWs((prev) => ({ ...prev, [selectedWs.id]: tree }));
        setFocusedPaneId(newPaneId);
      }
    }
  }, [selectedWs, sessionsById, layoutsByWs, currentLayout]);

  useEffect(() => {
    if (focusedSession && !focusedSession.is_agent && mainViewMode === "thread") {
      setMainViewMode("terminal");
    }
  }, [focusedSession, mainViewMode]);

  useEffect(() => {
    if (!newMenuOpen) return;
    const onDown = () => setNewMenuOpen(false);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [newMenuOpen]);

  const handleSelectWorkspace = useCallback((workspaceId: string) => {
    setDeskOpen(false);
    setCanvasUrl(null);
    void daemon.cmd("workspace.select", { workspace_id: workspaceId });
  }, []);

  const handleSelectSession = useCallback(
    (
      sessionId: string,
      options?: { workspaceId?: string; keepAgentsFocus?: boolean },
    ) => {
      setDeskOpen(false);
      setCanvasUrl(null);
      const targetWsId =
        options?.workspaceId ??
        (snapshot
          ? Object.entries(snapshot.sessions).find(([, list]) =>
              list.some((s) => s.id === sessionId),
            )?.[0]
          : undefined) ??
        selectedWs?.id;

      if (targetWsId && snapshot) {
        const targetList = snapshot.sessions[targetWsId] ?? [];
        const targetMap = new Map(targetList.map((s) => [s.id, s]));
        if (targetMap.has(sessionId)) {
          const validIds = new Set(allSessionsRef.current.keys());
          const saved = layoutsByWs[targetWsId];
          const baseTree = saved
            ? reconcileLayout(saved, validIds, sessionId)
            : targetWsId === selectedWs?.id
              ? currentLayout
              : null;
          const { tree, paneId } = pickTargetPaneForSession(
            baseTree,
            sessionId,
            targetMap,
            targetWsId === selectedWs?.id ? focusedPaneRef.current : null,
          );
          prevActiveSessionRef.current = sessionId;
          pendingActivateRef.current = {
            sessionId,
            until: Date.now() + 1500,
          };
          setLayoutsByWs((prev) => ({ ...prev, [targetWsId]: tree }));
          setFocusedPaneId(paneId);
        }
      }

      setFocusArea(options?.keepAgentsFocus ? "agents" : "pane");
      void daemon.cmd("session.activate", { session_id: sessionId });
    },
    [snapshot, selectedWs, layoutsByWs, currentLayout, pickTargetPaneForSession],
  );

  // A session made by another Mac shows up with that Mac's next snapshot.
  const [awaited, setAwaited] = useState<string | null>(null);
  useEffect(() => {
    if (!awaited || !allSessionsById.has(awaited)) return;
    setAwaited(null);
    handleSelectSession(awaited);
  }, [awaited, allSessionsById, handleSelectSession]);

  const handleFocusPane = useCallback((paneId: string, sessionId: string) => {
    setFocusArea("pane");
    setFocusedPaneId(paneId);
    activateInProject(sessionId);
  }, [activateInProject]);

  /** Open a session from any project, on any Mac, next to what is on show. */
  const handleOpenBeside = useCallback(
    (sessionId: string) => {
      if (!selectedWs) return;
      setDeskOpen(false);
      setCanvasUrl(null);
      setFocusArea("pane");
      const machine = allSessionsRef.current.get(sessionId)?.machine;
      const existing = currentLayoutRef.current;
      const already = existing && findPaneBySession(existing, sessionId);
      if (already) {
        setFocusedPaneId(already.id);
        return;
      }
      if (!existing) {
        const single = { ...createSinglePane(sessionId), ...(machine && { machine }) };
        setFocusedPaneId(single.id);
        setLayoutsByWs((prev) => ({ ...prev, [selectedWs.id]: single }));
        return;
      }
      const targetId =
        (focusedPaneRef.current && findPaneById(existing, focusedPaneRef.current)?.id) ||
        findFirstPane(existing).id;
      const { tree, newPaneId } = splitPane(
        existing,
        targetId,
        "horizontal",
        sessionId,
        0.5,
        machine,
      );
      setFocusedPaneId(newPaneId);
      setLayoutsByWs((prev) => ({ ...prev, [selectedWs.id]: tree }));
    },
    [selectedWs],
  );

  const handleSplitPane = useCallback(
    async (targetPaneId: string | null, direction: SplitDirection) => {
      if (!selectedWs) return;
      setDeskOpen(false);
      setCanvasUrl(null);
      setPreviewOpen(false);
      splitsInFlightRef.current += 1;
      try {
        const res = await daemon.cmd<{ session_id?: string | null }>(
          "session.create_terminal",
          { workspace_id: selectedWs.id },
        );
        const newSessionId = res?.session_id;
        if (!newSessionId) return;
        pendingPaneSessionsRef.current.set(newSessionId, Date.now() + 5000);
        // If its activation already arrived, it was handled (left for us).
        if (prevActiveSessionRef.current !== newSessionId) {
          splitTargetSessionsRef.current.add(newSessionId);
        }
        setLayoutsByWs((prev) => {
          const existing = prev[selectedWs.id] ?? currentLayout;
          if (!existing) {
            const single = createSinglePane(newSessionId);
            setFocusedPaneId(single.id);
            return { ...prev, [selectedWs.id]: single };
          }
          const targetId =
            (targetPaneId && findPaneById(existing, targetPaneId)?.id) ||
            (focusedPaneRef.current &&
              findPaneById(existing, focusedPaneRef.current)?.id) ||
            findFirstPane(existing).id;
          const { tree, newPaneId } = splitPane(existing, targetId, direction, newSessionId);
          setFocusedPaneId(newPaneId);
          return { ...prev, [selectedWs.id]: tree };
        });
      } catch (err) {
        console.error("split pane: failed to create terminal", err);
      } finally {
        splitsInFlightRef.current -= 1;
      }
    },
    [selectedWs, currentLayout],
  );

  const handleClosePane = useCallback(
    (paneId: string) => {
      if (!selectedWs) return;
      setLayoutsByWs((prev) => {
        const existing = prev[selectedWs.id];
        if (!existing || countPanes(existing) <= 1) return prev;
        const next = closePane(existing, paneId);
        if (!next) return prev;
        if (focusedPaneRef.current === paneId) {
          const nextFocus = findFirstPane(next);
          setFocusedPaneId(nextFocus.id);
          activateInProject(nextFocus.sessionId);
        }
        return { ...prev, [selectedWs.id]: next };
      });
    },
    [selectedWs, activateInProject],
  );

  const handleResizeSplit = useCallback(
    (splitId: string, ratio: number) => {
      if (!selectedWs) return;
      setLayoutsByWs((prev) => {
        const existing = prev[selectedWs.id];
        if (!existing) return prev;
        return { ...prev, [selectedWs.id]: updateRatio(existing, splitId, ratio) };
      });
    },
    [selectedWs],
  );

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
      } else if (mod && e.shiftKey && key === "a") {
        e.preventDefault();
        setSidebarOpen(true);
        setSidebarTab("agents");
        setFocusArea("agents");
        window.setTimeout(() => agentsPanelRef.current?.focus({ preventScroll: true }), 0);
      } else if (mod && key === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (mod && (key === "\\" || key === "|")) {
        e.preventDefault();
        const dir: SplitDirection = e.shiftKey ? "vertical" : "horizontal";
        void handleSplitPane(effectiveFocusedPaneId, dir);
      } else if (mod && !e.shiftKey && key === "w") {
        if (currentLayout && countPanes(currentLayout) > 1 && effectiveFocusedPaneId) {
          e.preventDefault();
          handleClosePane(effectiveFocusedPaneId);
        }
      } else if (mod && (key === "=" || key === "+")) {
        e.preventDefault();
        setZoomLevel((z) => clampZoom(z + ZOOM_STEP));
      } else if (mod && (key === "-" || key === "_")) {
        e.preventDefault();
        setZoomLevel((z) => clampZoom(z - ZOOM_STEP));
      } else if (mod && key === "0") {
        e.preventDefault();
        setZoomLevel(1);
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
        if (newMenuOpen) setNewMenuOpen(false);
        else if (paletteOpen) setPaletteOpen(false);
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
    handleSplitPane,
    handleClosePane,
    effectiveFocusedPaneId,
    currentLayout,
    newMenuOpen,
    paletteOpen,
    mediaId,
    jobsOpen,
    parallelOpen,
    settingsOpen,
  ]);

  // Resizable dividers (sidebar + live preview)
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (dragModeRef.current === "sidebar") {
        setSidebarWidth(Math.max(216, Math.min(400, e.clientX)));
      } else if (dragModeRef.current === "preview" && mainAreaRef.current) {
        const rect = mainAreaRef.current.getBoundingClientRect();
        const ratio = (e.clientX - rect.left) / Math.max(rect.width, 1);
        setPreviewRatio(Math.max(0.28, Math.min(0.76, ratio)));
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
      <div
        data-tauri-drag-region
        className="h-full w-full flex flex-col items-center justify-center gap-3 px-6 text-center"
        style={{ backgroundColor: "var(--wb-sidebar)" }}
      >
        <div
          className="w-11 h-11 rounded-2xl border flex items-center justify-center mb-1"
          style={{
            backgroundColor: "var(--wb-pane-bg)",
            borderColor: "var(--wb-border-strong)",
          }}
        >
          <TerminalIcon className="w-5 h-5" style={{ color: "var(--wb-accent)" }} />
        </div>
        <div className="text-sm font-semibold tracking-tight">Workbench</div>
        <div
          className="text-xs max-w-md whitespace-pre-wrap selectable leading-relaxed"
          style={{ color: "var(--wb-fg-dim)" }}
        >
          {connError || "Connecting to workbench daemon..."}
        </div>
        {connError && (
          <button
            type="button"
            onClick={() => void daemon.connect()}
            className="wb-btn mt-1 px-3.5 py-1.5 rounded-lg text-xs font-medium border"
            style={{
              backgroundColor: "var(--wb-pane-bg)",
              borderColor: "var(--wb-border-strong)",
              color: "var(--wb-fg)",
            }}
          >
            Retry Connection
          </button>
        )}
      </div>
    );
  }

  const paneCount = countPanes(currentLayout);
  const mainSession = focusedSession;
  const enabledAgents = snapshot.launch_agents.filter((a) => a.enabled);
  const deskCount = snapshot.desk.length;
  const isSinglePane =
    !deskOpen && !canvasUrl && paneCount <= 1 && !previewOpen && Boolean(mainSession);

  return (
    <div
      className="h-full w-full flex overflow-hidden"
      style={{ backgroundColor: "transparent" }}
    >
      {/* Left Glassy Herdr Sidebar */}
      {sidebarOpen && (
        <div className="relative flex shrink-0 h-full">
          <Sidebar
            snapshot={snapshot}
            connected={connected}
            connError={connError}
            width={sidebarWidth}
            activeTab={sidebarTab}
            deskOpen={deskOpen}
            agentsFocused={focusArea === "agents"}
            agentsPanelRef={agentsPanelRef}
            onAgentsFocusChange={(isFocused) =>
              setFocusArea(isFocused ? "agents" : "pane")
            }
            onFocusMainPane={() => setFocusArea("pane")}
            onTabChange={setSidebarTab}
            onSelectWorkspace={handleSelectWorkspace}
            onSelectSession={(sessionId, wsId) =>
              handleSelectSession(sessionId, {
                workspaceId: wsId,
                keepAgentsFocus: true,
              })
            }
            onCollapseSidebar={() => setSidebarOpen(false)}
            onOpenPalette={() => setPaletteOpen(true)}
            onToggleDesk={() => setDeskOpen((v) => !v)}
            onOpenJobs={() => setJobsOpen(true)}
            onOpenSettings={() => openSettings()}
            onOpenMachines={() => openSettings("machines")}
            onOpenMacs={openMacs}
            onDropOnMac={(mac, paths) => {
              setFileDrop({ mac, paths });
              setMacsTab("files");
            }}
            onOpenBeside={handleOpenBeside}
            onOpenParallel={() => setParallelOpen(true)}
            onOpenCanvas={(wsId) => void handleOpenCanvas(wsId)}
            onOpenPreview={(url) => {
              setDeskOpen(false);
              setCanvasUrl(null);
              setPreviewUrl(url);
              setPreviewOpen(true);
            }}
            onOpenLatestMedia={() => {
              const latest = snapshot.media[snapshot.media.length - 1];
              if (latest) setMediaId(latest.id);
            }}
          />
          <div
            onMouseDown={() => {
              dragModeRef.current = "sidebar";
            }}
            className="absolute top-0 right-[-3px] bottom-0 w-[6px] cursor-col-resize z-20 group flex justify-center"
          >
            <div
              className="w-[2px] h-full opacity-0 group-hover:opacity-100 transition-opacity"
              style={{ backgroundColor: "var(--wb-accent)" }}
            />
          </div>
        </div>
      )}

      {/* Right Glassy Shell: Top Tab Strip + Floating Rounded Pane Cards */}
      <div
        className="flex-1 flex flex-col min-w-0 h-full overflow-hidden"
        style={{ backgroundColor: "var(--wb-shell)" }}
      >
        {/* Translucent 44px Top Tab Bar — keep drag region strictly on empty spacer so tab clicks never trigger macOS window dragging */}
        <header
          className={`h-11 shrink-0 flex items-center justify-between gap-2 pr-3 select-none ${
            !sidebarOpen && isMac && isTauriEnv() ? "pl-[78px]" : "pl-2"
          }`}
        >
          {/* Left: Sidebar reopen + Herdr-style Session Tabs */}
          <div className="flex items-center gap-1 min-w-0 flex-1 h-full">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="wb-hover p-1.5 rounded-md mr-1 shrink-0"
                style={{ color: "var(--wb-fg-dim)" }}
                title={`Show Sidebar (${isMac ? "⌘B" : "Ctrl+B"})`}
              >
                <PanelLeftOpen className="w-3.5 h-3.5" />
              </button>
            )}

            <div className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar py-1">
              {wsSessions.map((s) => {
                const isCurrent = !deskOpen && !canvasUrl && mainSession?.id === s.id;
                return (
                  <div
                    key={s.id}
                    role="tab"
                    aria-selected={isCurrent}
                    onClick={() => handleSelectSession(s.id)}
                    className={`${isCurrent ? "" : "wb-hover"} group inline-flex items-center gap-1.5 pl-2.5 pr-1.5 h-[30px] rounded-[7px] cursor-pointer text-[12px] shrink-0 max-w-[190px] transition-colors border`}
                    style={{
                      backgroundColor: isCurrent ? "var(--wb-selection)" : "transparent",
                      borderColor: isCurrent ? "var(--wb-border)" : "transparent",
                      color: isCurrent ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                    }}
                    title={`${s.label}${s.model ? ` · ${s.model}` : ""}`}
                  >
                    <ProviderIcon
                      command={s.command}
                      isTerminal={s.is_terminal}
                      size={13}
                    />
                    <span className={`truncate ${isCurrent ? "font-medium" : "font-normal"}`}>
                      {s.label}
                    </span>
                    <AgentStatusBadge session={s} preferDot />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void daemon.cmd("session.delete", { session_id: s.id });
                      }}
                      className={`${
                        isCurrent ? "opacity-55" : "opacity-0 group-hover:opacity-65"
                      } hover:!opacity-100 p-0.5 rounded transition-opacity`}
                      style={{ color: "var(--wb-fg-dim)" }}
                      title="Close session"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                );
              })}
            </div>
            <div data-tauri-drag-region className="flex-1 h-full min-w-[20px]" />
          </div>

          {/* Right: Quiet `+`, `Thread`, `Changes` (Diff), Split, Preview, Inspector */}
          <div className="flex items-center gap-1 shrink-0">
            {/* Quick "+" Launch Popover */}
            {selectedWs && (
              <div className="relative" onMouseDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => setNewMenuOpen((v) => !v)}
                  className="wb-hover w-7 h-7 rounded-md inline-flex items-center justify-center"
                  style={{ color: "var(--wb-fg-dim)" }}
                  title="New agent or terminal"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>

                {newMenuOpen && (
                  <div className="wb-popover absolute right-0 top-9 z-40 w-48 rounded-xl border p-1.5 space-y-0.5">
                    <div
                      className="px-2 py-1 text-[10px] font-medium"
                      style={{ color: "var(--wb-fg-faint)" }}
                    >
                      New in {selectedWs.name}
                      {selectedWs.machine && ` on ${selectedWs.machine}`}
                    </div>
                    {enabledAgents.map((agent) => (
                      <button
                        key={`${agent.command}-${agent.display_name}`}
                        type="button"
                        onClick={() => {
                          setNewMenuOpen(false);
                          void daemon.cmd("session.create", {
                            workspace_id: selectedWs.id,
                            command: agent.command,
                            api_key: agent.api_key,
                          });
                        }}
                        className="wb-hover w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-left"
                        style={{ color: "var(--wb-fg)" }}
                      >
                        <ProviderIcon command={agent.command} size={14} />
                        <span className="truncate">{agent.display_name}</span>
                      </button>
                    ))}
                    <div
                      className="my-1 border-t"
                      style={{ borderColor: "var(--wb-border)" }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setNewMenuOpen(false);
                        void daemon.cmd("session.create_terminal", {
                          workspace_id: selectedWs.id,
                        });
                      }}
                      className="wb-hover w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-left"
                      style={{ color: "var(--wb-fg)" }}
                    >
                      <ProviderIcon isTerminal size={14} />
                      <span>Terminal</span>
                    </button>
                    {!selectedWs.global && !selectedWs.machine && (
                      <button
                        type="button"
                        onClick={() => {
                          setNewMenuOpen(false);
                          setParallelOpen(true);
                        }}
                        className="wb-hover w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-left"
                        style={{ color: "var(--wb-fg)" }}
                      >
                        <Layers className="w-3.5 h-3.5" style={{ color: "var(--wb-accent)" }} />
                        <span>Parallel Race...</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Clean Herdr-style icon+label view controls (Thread · Changes) */}
            {isSinglePane && mainSession && (
              <>
                {mainSession.is_agent && (
                  <button
                    type="button"
                    onClick={() =>
                      setMainViewMode((m) => (m === "thread" ? "terminal" : "thread"))
                    }
                    className="wb-hover inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[12px]"
                    style={{
                      backgroundColor:
                        mainViewMode === "thread" ? "var(--wb-selection)" : "transparent",
                      color: mainViewMode === "thread" ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                    }}
                    title="Toggle Rich Conversation Thread"
                  >
                    <MessageSquareText className="w-3.5 h-3.5 opacity-80" />
                    <span>Thread</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    setMainViewMode((m) => (m === "diff" ? "terminal" : "diff"))
                  }
                  className="wb-hover inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[12px]"
                  style={{
                    backgroundColor:
                      mainViewMode === "diff" ? "var(--wb-selection)" : "transparent",
                    color: mainViewMode === "diff" ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                  }}
                  title="Toggle Git Changes & Diff Review"
                >
                  <FileDiff className="w-3.5 h-3.5 opacity-80" />
                  <span>Changes</span>
                  <DiffStatBadge stat={selectedWs?.diff_stat} showBar={false} />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => void handleSplitPane(effectiveFocusedPaneId, "horizontal")}
              className="wb-hover p-1.5 rounded-md"
              style={{
                backgroundColor: paneCount > 1 ? "var(--wb-selection)" : "transparent",
                color: paneCount > 1 ? "var(--wb-fg)" : "var(--wb-fg-dim)",
              }}
              title={`Split Right (${isMac ? "⌘\\" : "Ctrl+\\"})`}
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void handleSplitPane(effectiveFocusedPaneId, "vertical")}
              className="wb-hover p-1.5 rounded-md"
              style={{
                color: "var(--wb-fg-dim)",
              }}
              title={`Split Down (${isMac ? "⌘⇧\\" : "Ctrl+Shift+\\"})`}
            >
              <Rows2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                setDeskOpen(false);
                setCanvasUrl(null);
                setPreviewOpen((v) => !v);
              }}
              className="wb-hover p-1.5 rounded-md relative"
              style={{
                backgroundColor: previewOpen ? "var(--wb-selection)" : "transparent",
                color: previewOpen ? "var(--wb-fg)" : "var(--wb-fg-dim)",
              }}
              title="Toggle Live Dev-Server Preview"
            >
              <Globe className="w-3.5 h-3.5" />
              {snapshot.servers.length > 0 && !previewOpen && (
                <span
                  className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: "var(--wb-success)" }}
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              className="wb-hover p-1.5 rounded-md"
              style={{
                backgroundColor: inspectorOpen ? "var(--wb-selection)" : "transparent",
                color: inspectorOpen ? "var(--wb-fg)" : "var(--wb-fg-dim)",
              }}
              title="Toggle TODO & Notepad Inspector"
            >
              <PanelRight className="w-3.5 h-3.5" />
            </button>

            {!sidebarOpen && (
              <>
                {deskCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setDeskOpen((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold"
                    style={{
                      backgroundColor: "rgba(217, 155, 78, 0.16)",
                      color: "var(--wb-warning)",
                    }}
                  >
                    <Inbox className="w-3 h-3" /> {deskCount}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="wb-hover p-1.5 rounded-md"
                  style={{ color: "var(--wb-fg-dim)" }}
                  title="Settings & Themes"
                >
                  <Settings className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </header>

        {/* Main Workspace Body: Floating Rounded Dark Cards over Glassy Shell */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <main
            ref={mainAreaRef}
            className="flex-1 flex min-w-0 min-h-0 px-2 pb-2 gap-2 overflow-hidden relative"
          >
            {deskOpen ? (
              <div
                className="h-full w-full rounded-[10px] border overflow-hidden"
                style={{
                  backgroundColor: "var(--wb-pane-bg)",
                  borderColor: "var(--wb-border)",
                }}
              >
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
              </div>
            ) : canvasUrl ? (
              <div
                className="flex flex-col h-full w-full rounded-[10px] border overflow-hidden"
                style={{
                  backgroundColor: "var(--wb-pane-bg)",
                  borderColor: "var(--wb-border)",
                }}
              >
                <div
                  className="flex items-center justify-between px-3.5 h-[34px] border-b text-xs shrink-0"
                  style={{ borderColor: "var(--wb-border)" }}
                >
                  <div className="flex items-center gap-2 font-medium">
                    <MapIcon className="w-3.5 h-3.5" style={{ color: "var(--wb-accent)" }} />
                    Repository Map · {selectedWs?.name}
                  </div>
                  <button
                    type="button"
                    onClick={() => setCanvasUrl(null)}
                    className="wb-hover inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px]"
                    style={{ color: "var(--wb-fg-dim)" }}
                  >
                    <X className="w-3 h-3" /> Close
                  </button>
                </div>
                <iframe
                  src={canvasUrl}
                  title="Repository Map Canvas"
                  className="flex-1 w-full border-0"
                  style={{ backgroundColor: "var(--wb-pane-bg)" }}
                />
              </div>
            ) : (
              <>
                <div
                  className="h-full min-w-0 flex flex-col"
                  style={{
                    width: previewOpen
                      ? `${Math.round(previewRatio * 100)}%`
                      : "100%",
                  }}
                >
                  {currentLayout ? (
                    <SplitTreeView
                      node={currentLayout}
                      sessionsById={allSessionsById}
                      pathFor={(s) =>
                        snapshot.workspaces.find((w) => w.id === s.workspace_id)?.path
                      }
                      machineFor={(name) => snapshot.machines.find((m) => m.name === name)}
                      theme={snapshot.theme}
                      focusedPaneId={effectiveFocusedPaneId}
                      autoFocusTerminal={focusArea === "pane"}
                      isSinglePane={isSinglePane}
                      singlePaneViewMode={isSinglePane ? mainViewMode : undefined}
                      onSinglePaneViewModeChange={isSinglePane ? setMainViewMode : undefined}
                      onFocusPane={handleFocusPane}
                      onSplitPane={(paneId, dir) => void handleSplitPane(paneId, dir)}
                      onClosePane={handleClosePane}
                      onResizeSplit={handleResizeSplit}
                    />
                  ) : (
                    /* Clean dark floating empty space card */
                    <div
                      className="h-full w-full rounded-[10px] border flex flex-col items-center justify-center px-8 text-center"
                      style={{
                        backgroundColor: "var(--wb-pane-bg)",
                        borderColor: "var(--wb-border)",
                      }}
                    >
                      <div className="max-w-md w-full space-y-6">
                        <div className="space-y-1.5">
                          <h1
                            className="text-base font-semibold tracking-tight"
                            style={{ color: "var(--wb-fg)" }}
                          >
                            {selectedWs ? selectedWs.name : "Welcome to Workbench"}
                          </h1>
                          {selectedWs && (
                            <p
                              className="text-[11.5px] font-mono truncate"
                              style={{ color: "var(--wb-fg-faint)" }}
                            >
                              {selectedWs.machine && `${selectedWs.machine}: `}
                              {selectedWs.path}
                            </p>
                          )}
                        </div>

                        {selectedWs && (
                          <div className="grid grid-cols-2 gap-2">
                            {enabledAgents.map((agent) => (
                              <button
                                key={`${agent.command}-${agent.display_name}`}
                                type="button"
                                onClick={() =>
                                  void daemon.cmd("session.create", {
                                    workspace_id: selectedWs.id,
                                    command: agent.command,
                                    api_key: agent.api_key,
                                  })
                                }
                                className="wb-btn flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border text-left"
                                style={{
                                  backgroundColor: "rgba(255, 255, 255, 0.03)",
                                  borderColor: "var(--wb-border)",
                                  color: "var(--wb-fg)",
                                }}
                              >
                                <ProviderIcon command={agent.command} size={18} />
                                <div className="min-w-0">
                                  <div className="text-xs font-medium truncate">
                                    {agent.display_name}
                                  </div>
                                  <div
                                    className="text-[10px] font-mono truncate"
                                    style={{ color: "var(--wb-fg-faint)" }}
                                  >
                                    {agent.command}
                                  </div>
                                </div>
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() =>
                                void daemon.cmd("session.create_terminal", {
                                  workspace_id: selectedWs.id,
                                })
                              }
                              className="wb-btn flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border text-left"
                              style={{
                                backgroundColor: "rgba(255, 255, 255, 0.03)",
                                borderColor: "var(--wb-border)",
                                color: "var(--wb-fg)",
                              }}
                            >
                              <ProviderIcon isTerminal size={18} />
                              <div className="min-w-0">
                                <div className="text-xs font-medium">Terminal</div>
                                <div
                                  className="text-[10px]"
                                  style={{ color: "var(--wb-fg-faint)" }}
                                >
                                  Interactive shell
                                </div>
                              </div>
                            </button>
                          </div>
                        )}

                        <div
                          className="flex items-center justify-center gap-4 text-[11px] pt-1"
                          style={{ color: "var(--wb-fg-faint)" }}
                        >
                          <button
                            type="button"
                            onClick={() => setPaletteOpen(true)}
                            className="inline-flex items-center gap-1.5 hover:opacity-80"
                          >
                            <kbd
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-mono"
                              style={{
                                backgroundColor: "rgba(255,255,255,0.04)",
                                borderColor: "var(--wb-border)",
                                color: "var(--wb-fg-dim)",
                              }}
                            >
                              <Command className="w-2.5 h-2.5" />P
                            </kbd>
                            <span>Palette</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSettingsOpen(true)}
                            className="inline-flex items-center gap-1.5 hover:opacity-80"
                          >
                            <kbd
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-mono"
                              style={{
                                backgroundColor: "rgba(255,255,255,0.04)",
                                borderColor: "var(--wb-border)",
                                color: "var(--wb-fg-dim)",
                              }}
                            >
                              <Command className="w-2.5 h-2.5" />,
                            </kbd>
                            <span>Themes</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {previewOpen && (
                  <>
                    <div
                      onMouseDown={() => {
                        dragModeRef.current = "preview";
                      }}
                      className="w-1 -mx-1 cursor-col-resize shrink-0 group flex justify-center z-10"
                    >
                      <div
                        className="w-[2px] h-full rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                        style={{ backgroundColor: "var(--wb-accent)" }}
                      />
                    </div>
                    <div
                      className="flex-1 min-w-0 h-full rounded-[10px] border overflow-hidden"
                      style={{
                        backgroundColor: "var(--wb-pane-bg)",
                        borderColor: "var(--wb-border)",
                      }}
                    >
                      <PreviewPane
                        servers={snapshot.servers}
                        selectedWorkspaceId={snapshot.selected_workspace_id}
                        activeSession={mainSession}
                        initialUrl={previewUrl}
                        onClose={() => setPreviewOpen(false)}
                      />
                    </div>
                  </>
                )}
              </>
            )}

            {/* Floating frosted toasts from daemon */}
            {snapshot.toasts.length > 0 && (
              <div className="fixed bottom-4 right-4 z-40 space-y-2 pointer-events-none">
                {snapshot.toasts.map((t, i) => (
                  <div
                    key={i}
                    className="wb-popover px-3.5 py-2.5 rounded-xl border text-xs max-w-sm"
                    style={{
                      borderColor:
                        t.level === "error"
                          ? "color-mix(in srgb, var(--wb-error) 50%, var(--wb-border))"
                          : t.level === "warning"
                            ? "color-mix(in srgb, var(--wb-warning) 50%, var(--wb-border))"
                            : t.level === "success"
                              ? "color-mix(in srgb, var(--wb-success) 50%, var(--wb-border))"
                              : "var(--wb-border-strong)",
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
      </div>

      <CommandPalette
        open={paletteOpen}
        snapshot={snapshot}
        onClose={() => setPaletteOpen(false)}
        onSelectWorkspace={handleSelectWorkspace}
        onSelectSession={handleSelectSession}
        onOpenDesk={() => setDeskOpen(true)}
        onOpenJobs={() => setJobsOpen(true)}
        onOpenSettings={() => openSettings()}
        onOpenMachines={() => openSettings("machines")}
            onOpenMacs={openMacs}
        onOpenParallel={() => setParallelOpen(true)}
        onOpenCanvas={(wsId) => void handleOpenCanvas(wsId)}
        onTogglePreview={() => {
          setDeskOpen(false);
          setCanvasUrl(null);
          setPreviewOpen((v) => !v);
        }}
        onToggleSplit={() => void handleSplitPane(effectiveFocusedPaneId, "horizontal")}
        onToggleInspector={() => setInspectorOpen((v) => !v)}
      />

      <JobsModal
        open={jobsOpen}
        snapshot={snapshot}
        onClose={() => setJobsOpen(false)}
        onJumpSession={handleSelectSession}
        onAwaitSession={setAwaited}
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

      <MacsWindow
        open={macsTab !== null}
        initialTab={macsTab ?? "projects"}
        drop={fileDrop}
        snapshot={snapshot}
        onClose={() => setMacsTab(null)}
        onOpenMachines={() => {
          setMacsTab(null);
          openSettings("machines");
        }}
      />

      {snapshot.pair_request && <PairRequestDialog request={snapshot.pair_request} />}

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        snapshot={snapshot}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}

export default App;
