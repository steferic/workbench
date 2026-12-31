import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  Pin,
  PinOff,
  RotateCcw,
  Trash2,
  GitBranch,
  GitMerge,
  Zap,
  Globe,
  ExternalLink,
  Square,
  RefreshCw,
  Layers,
  Map as MapIcon,
  Crown,
  ArrowLeftRight,
  Code2,
  Columns2,
  X,
  PanelLeftClose,
  Search,
  Settings,
  Plus,
  Monitor,
  ChevronDown,
  ChevronRight,
  Inbox,
  Briefcase,
  Image as ImageIcon,
  Laptop,
} from "lucide-react";
import type { AgentConfigDto, DesktopSnapshot, SessionDto, WorkspaceDto } from "../types";
import { daemon, isTauriEnv } from "../lib/daemon";
import { macAtPhysicalPoint } from "../lib/files";
import { machineColor } from "./Machines";
import {
  AgentStatusBadge,
  DiffStatBadge,
  NeedsYouPill,
  ProviderIcon,
  WorkingSpinner,
} from "./Icons";

const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const SHIFTED_DIGITS: Record<string, string> = {
  "!": "1",
  "@": "2",
  "#": "3",
  $: "4",
  "%": "5",
  "^": "6",
  "&": "7",
  "*": "8",
  "(": "9",
  ")": "0",
};

function matchAgentHotkey(
  e: React.KeyboardEvent,
  agents: AgentConfigDto[],
): { agent: AgentConfigDto; skipPermissions: boolean; withWorktree: boolean } | null {
  if (e.metaKey || e.ctrlKey) return null;

  const digitFromCode = /^Digit([0-9])$/.exec(e.code)?.[1] ?? null;
  const unshiftedFromKey = SHIFTED_DIGITS[e.key] ?? null;
  const rawKey = e.key.length === 1 ? e.key : null;

  for (const agent of agents) {
    if (!agent.enabled || !agent.hotkey) continue;
    const hk = agent.hotkey.trim();
    if (!hk) continue;

    const matched =
      hk === rawKey ||
      hk === unshiftedFromKey ||
      (digitFromCode !== null && hk === digitFromCode) ||
      (rawKey !== null && hk.length === 1 && hk.toLowerCase() === rawKey.toLowerCase());

    if (matched) {
      const skipPermissions = e.shiftKey || unshiftedFromKey !== null;
      return { agent, skipPermissions, withWorktree: e.altKey };
    }
  }
  return null;
}

interface SidebarProps {
  snapshot: DesktopSnapshot;
  connected: boolean;
  connError: string | null;
  width: number;
  activeTab: "agents" | "terminals" | "servers";
  deskOpen: boolean;
  agentsFocused: boolean;
  agentsPanelRef: RefObject<HTMLDivElement | null>;
  onAgentsFocusChange: (focused: boolean) => void;
  onFocusMainPane: () => void;
  onTabChange: (tab: "agents" | "terminals" | "servers") => void;
  onSelectWorkspace: (wsId: string) => void;
  onSelectSession: (sessionId: string, workspaceId?: string) => void;
  onCollapseSidebar: () => void;
  onOpenPalette: () => void;
  onToggleDesk: () => void;
  onOpenJobs: () => void;
  onOpenSettings: () => void;
  onOpenMachines: () => void;
  onOpenMacs: (tab: "projects" | "files") => void;
  onDropOnMac: (mac: string, paths: string[]) => void;
  onOpenBeside: (sessionId: string) => void;
  onOpenParallel: () => void;
  onOpenCanvas: (wsId: string) => void;
  onOpenPreview: (url: string) => void;
  onOpenLatestMedia: () => void;
}

export function Sidebar({
  snapshot,
  connected,
  connError,
  width,
  activeTab,
  deskOpen,
  agentsFocused,
  agentsPanelRef,
  onAgentsFocusChange,
  onFocusMainPane,
  onTabChange,
  onSelectWorkspace,
  onSelectSession,
  onCollapseSidebar,
  onOpenPalette,
  onToggleDesk,
  onOpenJobs,
  onOpenSettings,
  onOpenMachines,
  onOpenMacs,
  onDropOnMac,
  onOpenBeside,
  onOpenParallel,
  onOpenCanvas,
  onOpenPreview,
  onOpenLatestMedia,
}: SidebarProps) {
  const [localExpanded, setLocalExpanded] = useState(true);
  const [collapsedMachines, setCollapsedMachines] = useState<Set<string>>(new Set());
  /** The Mac that files are being dragged over. */
  const [dropMac, setDropMac] = useState<string | null>(null);
  const onDropOnMacRef = useRef(onDropOnMac);
  onDropOnMacRef.current = onDropOnMac;
  useEffect(() => {
    if (!isTauriEnv()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void import("@tauri-apps/api/webview").then(async ({ getCurrentWebview }) => {
      const stop = await getCurrentWebview().onDragDropEvent(({ payload }) => {
        const mac = payload.type === "leave" ? null : macAtPhysicalPoint(payload.position);
        setDropMac(payload.type === "drop" ? null : mac);
        if (payload.type === "drop" && mac && payload.paths.length > 0) {
          onDropOnMacRef.current(mac, payload.paths);
        }
      });
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  /** The other Mac to add a typed project path on; `null` for this one. */
  const [addOn, setAddOn] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [showAllSpaces, setShowAllSpaces] = useState(false);
  const [launchMenuOpen, setLaunchMenuOpen] = useState(false);
  const [skipPerms, setSkipPerms] = useState(false);
  const [withWorktree, setWithWorktree] = useState(false);
  const [asManager, setAsManager] = useState(false);
  const [showAddPrompt, setShowAddPrompt] = useState(false);
  const [manualPath, setManualPath] = useState("");
  const [confirmDeleteWs, setConfirmDeleteWs] = useState<string | null>(null);
  const [mergeTarget, setMergeTarget] = useState<SessionDto | null>(null);
  const [startCmdTarget, setStartCmdTarget] = useState<SessionDto | null>(null);
  const [startCmdDraft, setStartCmdDraft] = useState("");
  const [shiftHeld, setShiftHeld] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(false);
    };
    const onBlur = () => setShiftHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    if (!launchMenuOpen) return;
    const onDown = () => setLaunchMenuOpen(false);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [launchMenuOpen]);

  const selectedWs: WorkspaceDto | undefined = snapshot.workspaces.find(
    (w) => w.id === snapshot.selected_workspace_id,
  );
  const enabledAgents = snapshot.launch_agents.filter((a) => a.enabled);
  const quickLaunchAgents = useMemo(
    () => enabledAgents.filter((a) => a.hotkey && a.hotkey.trim().length > 0).slice(0, 4),
    [enabledAgents],
  );
  const deskCount = snapshot.desk.length;
  const mediaCount = snapshot.media.length;

  const launchAgent = (
    agent: AgentConfigDto,
    opts?: { skipPermissions?: boolean; withWorktree?: boolean; isManager?: boolean },
  ) => {
    if (!selectedWs) return;
    setLaunchMenuOpen(false);
    onAgentsFocusChange(false);
    void daemon.cmd("session.create", {
      workspace_id: selectedWs.id,
      command: agent.command,
      api_key: agent.api_key,
      skip_permissions: opts?.skipPermissions ?? skipPerms,
      with_worktree: (opts?.withWorktree ?? withWorktree) && !selectedWs.global,
      is_manager: opts?.isManager ?? asManager,
    });
  };

  const handleAddWorkspace = async () => {
    if (isTauriEnv()) {
      try {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const picked = await open({
          directory: true,
          multiple: false,
          title: "Open Space (Workspace Folder)",
        });
        if (typeof picked === "string" && picked) {
          await daemon.cmd("workspace.add", { path: picked });
        }
        return;
      } catch {
        // fall through to manual prompt
      }
    }
    setAddOn(null);
    setAddError(null);
    setShowAddPrompt((v) => !v);
  };

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualPath.trim()) return;
    const params = { path: manualPath.trim() };
    try {
      await (addOn
        ? daemon.cmdOn(addOn, "workspace.add", params)
        : daemon.cmd("workspace.add", params));
    } catch (err) {
      setAddError(err instanceof Error ? err.message : String(err));
      return;
    }
    setAddError(null);
    setManualPath("");
    setShowAddPrompt(false);
  };

  const openExternal = async (url: string) => {
    if (isTauriEnv()) {
      try {
        const { openUrl } = await import("@tauri-apps/plugin-opener");
        await openUrl(url);
        return;
      } catch {
        // fallback
      }
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  // Show sessions for the selected Space by default (with optional "All" toggle)
  const visibleWorkspaces = showAllSpaces
    ? snapshot.workspaces
    : selectedWs
      ? [selectedWs]
      : [];

  const groupedSessions = visibleWorkspaces
    .map((ws) => {
      const list = (snapshot.sessions[ws.id] ?? []).filter((s) =>
        activeTab === "terminals" ? s.is_terminal : !s.is_terminal,
      );
      return { ws, sessions: list };
    })
    .filter((g) => g.sessions.length > 0);

  const renderSpace = (ws: WorkspaceDto) => {
      const active = ws.id === snapshot.selected_workspace_id;
      return (
        <div
          key={ws.id}
          onClick={() => onSelectWorkspace(ws.id)}
          className={`${active ? "" : "wb-hover"} group flex items-center justify-between gap-2 h-[30px] px-2 rounded-[7px] cursor-pointer transition-colors`}
          style={{
            backgroundColor: active ? "var(--wb-selection)" : "transparent",
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`text-[12.5px] leading-none truncate ${active ? "font-medium" : "font-normal"}`}
              style={{ color: active ? "var(--wb-fg)" : "var(--wb-fg-dim)" }}
            >
              {ws.name}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {ws.blocked_count > 0 ? (
              <NeedsYouPill compact />
            ) : (
              <>
                <DiffStatBadge stat={ws.diff_stat} />
                {ws.is_working && (
                  <WorkingSpinner size={12} title="Agent working in space" />
                )}
              </>
            )}

            {!ws.global &&
              (confirmDeleteWs === ws.id ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDeleteWs(null);
                    void daemon.cmd("workspace.delete", { workspace_id: ws.id });
                  }}
                  className="px-1.5 py-0.5 rounded text-[10px] leading-none font-semibold"
                  style={{ backgroundColor: "var(--wb-danger)", color: "#fff" }}
                >
                  Remove?
                </button>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDeleteWs(ws.id);
                    window.setTimeout(() => setConfirmDeleteWs(null), 2500);
                  }}
                  className="hidden group-hover:inline-flex items-center justify-center w-5 h-5 rounded hover:opacity-100"
                  style={{ color: "var(--wb-fg-faint)" }}
                  title="Remove space"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              ))}
          </div>
        </div>
      );
  };

  return (
    <aside
      className="flex flex-col h-full shrink-0 border-r select-none overflow-hidden"
      style={{
        width,
        backgroundColor: "var(--wb-sidebar)",
        borderColor: "var(--wb-border)",
      }}
    >
      {/* Top glassy macOS drag header (44px) */}
      <div
        data-tauri-drag-region
        className={`h-11 shrink-0 flex items-center justify-between pr-2.5 ${
          isMac && isTauriEnv() ? "pl-[78px]" : "pl-3.5"
        }`}
      >
        <div data-tauri-drag-region className="flex items-center gap-2 min-w-0">
          <span
            data-tauri-drag-region
            className="text-[13px] font-semibold tracking-[-0.015em] truncate"
            style={{ color: "var(--wb-fg)" }}
          >
            Workbench
          </span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onOpenPalette}
            className="wb-hover p-1.5 rounded-md"
            style={{ color: "var(--wb-fg-dim)" }}
            title={`Command Palette (${isMac ? "⌘P" : "Ctrl+P"})`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onCollapseSidebar}
            className="wb-hover p-1.5 rounded-md"
            style={{ color: "var(--wb-fg-dim)" }}
            title={`Hide Sidebar (${isMac ? "⌘B" : "Ctrl+B"})`}
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* TOP HALF: Spaces (grouped by machine) */}
      <div
        className="flex flex-col min-h-[128px] max-h-[43%] px-2 pb-3 border-b"
        style={{ borderColor: "var(--wb-border)" }}
      >
        <div className="flex items-center justify-between px-2 pt-1 pb-1.5 shrink-0">
          <span className="text-[11px] font-medium" style={{ color: "var(--wb-fg-faint)" }}>
            Spaces
          </span>
          <div className="flex items-center gap-0.5">
            {selectedWs && !selectedWs.global && !selectedWs.machine && (
              <button
                type="button"
                onClick={() => onOpenCanvas(selectedWs.id)}
                className="wb-hover p-1 rounded-md"
                style={{ color: "var(--wb-fg-faint)" }}
                title="Repository Map Canvas"
              >
                <MapIcon className="w-3 h-3" />
              </button>
            )}
            {snapshot.machines.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenMacs("projects")}
                className="wb-hover p-1 rounded-md"
                style={{ color: "var(--wb-fg-faint)" }}
                title="Sync projects and copy files between your Macs"
              >
                <ArrowLeftRight className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleAddWorkspace()}
              className="wb-hover p-1 rounded-md"
              style={{ color: "var(--wb-fg-faint)" }}
              title="Add Space (Workspace Folder)"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {showAddPrompt && (
          <form
            onSubmit={(e) => void handleManualAdd(e)}
            className="px-1.5 pb-2 flex flex-wrap gap-1.5"
          >
            <input
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              placeholder={addOn ? `~/path on ${addOn}` : "/path/to/repo"}
              className="wb-input flex-1 min-w-0 px-2.5 py-1 text-xs rounded-md border outline-none"
              style={{
                backgroundColor: "var(--wb-bg)",
                borderColor: "var(--wb-border-strong)",
                color: "var(--wb-fg)",
              }}
              autoFocus
            />
            <button
              type="submit"
              className="px-2.5 py-1 text-xs rounded-md font-semibold"
              style={{ backgroundColor: "var(--wb-fg)", color: "var(--wb-on-accent)" }}
            >
              Add
            </button>
            {addError && (
              <div className="w-full text-[11px]" style={{ color: "var(--wb-error)" }}>
                {addError}
              </div>
            )}
          </form>
        )}

        <div className="flex-1 overflow-y-auto space-y-0.5 pr-0.5">
          {/* Local machine header */}
          <button
            type="button"
            onClick={() => setLocalExpanded((v) => !v)}
            className="w-full flex items-center justify-between px-2 py-1 rounded-md text-[11px] hover:opacity-90"
            style={{ color: "var(--wb-fg-faint)" }}
          >
            <span className="inline-flex items-center gap-1.5">
              <Monitor className="w-3 h-3 opacity-75" />
              <span>This computer</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor: connected ? "var(--wb-success)" : "var(--wb-error)",
                }}
                title={connected ? `Daemon v${snapshot.version}` : connError || "Disconnected"}
              />
              {localExpanded ? (
                <ChevronDown className="w-3 h-3 opacity-70" />
              ) : (
                <ChevronRight className="w-3 h-3 opacity-70" />
              )}
            </span>
          </button>

          {localExpanded && snapshot.workspaces.filter((ws) => !ws.machine).map(renderSpace)}

          {/* Your other Macs, each with its own projects */}
          {snapshot.machines.map((m) => {
            const expanded = !collapsedMachines.has(m.name);
            const spaces = snapshot.workspaces.filter((ws) => ws.machine === m.name);
            const note =
              m.status === "offline"
                ? "Can’t reach this Mac"
                : m.status !== "online"
                  ? "Connecting…"
                  : !m.desktop
                    ? `Update Workbench on ${m.name} to open its projects here`
                    : !m.open
                      ? "Opening…"
                      : null;
            return (
              <div
                key={m.name}
                data-drop-mac={m.name}
                className="mt-1.5 space-y-0.5 rounded-md"
                style={{
                  boxShadow: dropMac === m.name ? "inset 0 0 0 1px var(--wb-accent)" : undefined,
                }}
              >
                <div
                  className="group w-full flex items-center justify-between px-2 py-1 rounded-md text-[11px]"
                  style={{ color: "var(--wb-fg-faint)" }}
                  title={m.error ? `${m.name}: ${m.error}` : m.name}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedMachines((prev) => {
                        const next = new Set(prev);
                        if (!next.delete(m.name)) next.add(m.name);
                        return next;
                      })
                    }
                    className="inline-flex flex-1 items-center gap-1.5 min-w-0 hover:opacity-90"
                  >
                    <Laptop className="w-3 h-3 opacity-75 shrink-0" />
                    <span className="truncate">{m.name}</span>
                  </button>
                  <span className="inline-flex items-center gap-1.5 shrink-0">
                    {m.open && (
                      <button
                        type="button"
                        onClick={() => {
                          setAddOn(m.name);
                          setAddError(null);
                          setShowAddPrompt(true);
                        }}
                        className="wb-hover hidden group-hover:inline-flex p-0.5 rounded"
                        title={`Add a project on ${m.name}`}
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                    {m.blocked > 0 && (!expanded || !m.open) && <NeedsYouPill compact />}
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: machineColor(m) }}
                    />
                    {expanded ? (
                      <ChevronDown className="w-3 h-3 opacity-70" />
                    ) : (
                      <ChevronRight className="w-3 h-3 opacity-70" />
                    )}
                  </span>
                </div>
                {expanded && note && (
                  <button
                    type="button"
                    onClick={onOpenMachines}
                    className="wb-hover w-full text-left px-2 py-1 rounded-md text-[11px]"
                    style={{ color: "var(--wb-fg-faint)" }}
                  >
                    {note}
                  </button>
                )}
                {expanded && (
                  <div className={m.open && !m.live ? "opacity-50" : undefined}>
                    {spaces.map(renderSpace)}
                  </div>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={onOpenMachines}
            className="wb-hover w-full flex items-center gap-1.5 px-2 py-1 mt-1 rounded-md text-[11px]"
            style={{ color: "var(--wb-fg-faint)" }}
          >
            <Plus className="w-3 h-3 opacity-75" />
            Add a Mac
          </button>
        </div>
      </div>

      {/* BOTTOM HALF: Unified Agents / Terminals / Servers list */}
      <div
        ref={agentsPanelRef}
        tabIndex={0}
        onFocus={() => onAgentsFocusChange(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            onAgentsFocusChange(false);
          }
        }}
        onMouseDown={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest("input, textarea, [contenteditable]")) return;
          agentsPanelRef.current?.focus({ preventScroll: true });
          onAgentsFocusChange(true);
        }}
        onKeyDown={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest("input, textarea, [contenteditable]")) return;
          if (e.metaKey || e.ctrlKey) return;

          if (e.key === "Tab") {
            e.preventDefault();
            const tabs = ["agents", "terminals", "servers"] as const;
            const idx = tabs.indexOf(activeTab);
            const next = tabs[(idx + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length];
            onTabChange(next);
            return;
          }

          if (activeTab !== "servers") {
            const matched = matchAgentHotkey(e, enabledAgents);
            if (matched && selectedWs) {
              e.preventDefault();
              e.stopPropagation();
              launchAgent(matched.agent, {
                skipPermissions: matched.skipPermissions,
                withWorktree: matched.withWorktree,
              });
              return;
            }

            if (e.key === "t" && !e.shiftKey && !e.altKey && selectedWs) {
              e.preventDefault();
              e.stopPropagation();
              onAgentsFocusChange(false);
              void daemon.cmd("session.create_terminal", { workspace_id: selectedWs.id });
              return;
            }

            const flatSessions = groupedSessions.flatMap(({ ws, sessions }) =>
              sessions.map((s) => ({ wsId: ws.id, session: s })),
            );
            if (flatSessions.length > 0) {
              const curIdx = flatSessions.findIndex(
                (item) => item.session.id === snapshot.active_session_id,
              );
              if (e.key === "ArrowDown" || e.key === "j") {
                e.preventDefault();
                const next = flatSessions[(curIdx + 1) % flatSessions.length];
                onSelectSession(next.session.id, next.wsId);
                return;
              }
              if (e.key === "ArrowUp" || e.key === "k") {
                e.preventDefault();
                const prev =
                  flatSessions[
                    curIdx <= 0 ? flatSessions.length - 1 : curIdx - 1
                  ];
                onSelectSession(prev.session.id, prev.wsId);
                return;
              }
              if (e.key === "Enter" || e.key === "ArrowRight" || e.key === "l") {
                e.preventDefault();
                onFocusMainPane();
                return;
              }
            }
          }
        }}
        className="flex-1 flex flex-col min-h-0 px-2 pt-2.5 overflow-hidden outline-none relative transition-colors"
        style={{
          boxShadow: agentsFocused
            ? "inset 0 1px 0 0 color-mix(in srgb, var(--wb-accent) 70%, transparent)"
            : undefined,
        }}
      >
        <div className="flex items-center justify-between px-2 pb-1.5 shrink-0">
          <div className="flex items-center gap-2">
            {(
              [
                ["agents", "Agents"],
                ["terminals", "Terms"],
                ["servers", "Servers"],
              ] as const
            ).map(([key, label]) => {
              const current = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onTabChange(key)}
                  className="text-[11px] font-medium transition-colors inline-flex items-center gap-1"
                  style={{
                    color: current ? "var(--wb-fg)" : "var(--wb-fg-faint)",
                  }}
                >
                  <span>{label}</span>
                  {key === "servers" && snapshot.servers.length > 0 && (
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: "var(--wb-success)" }}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Sleek "All" filter toggle + "+" Launch Popover */}
          {selectedWs && activeTab !== "servers" && (
            <div className="flex items-center gap-0.5" onMouseDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setShowAllSpaces((v) => !v)}
                className="wb-hover px-1.5 py-0.5 rounded text-[10px] font-medium"
                style={{
                  backgroundColor: showAllSpaces ? "var(--wb-selection)" : "transparent",
                  color: showAllSpaces ? "var(--wb-fg)" : "var(--wb-fg-faint)",
                }}
                title={
                  showAllSpaces
                    ? "Showing all spaces — click to show only the selected space"
                    : "Showing selected space — click to show all spaces"
                }
              >
                All
              </button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setLaunchMenuOpen((v) => !v)}
                  className="wb-hover p-1 rounded-md"
                  style={{ color: "var(--wb-fg-faint)" }}
                  title={`Launch new session in ${selectedWs.name}`}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>

              {launchMenuOpen && (
                <div className="wb-popover absolute right-0 top-7 z-40 w-52 rounded-xl border p-1.5 space-y-1">
                  <div
                    className="px-2 py-0.5 text-[10px] font-medium"
                    style={{ color: "var(--wb-fg-faint)" }}
                  >
                    New in {selectedWs.name}
                    {selectedWs.machine && ` on ${selectedWs.machine}`}
                  </div>
                  <div className="space-y-0.5">
                    {enabledAgents.map((agent) => {
                      const dangerActive = skipPerms || shiftHeld;
                      return (
                        <button
                          key={`${agent.command}-${agent.display_name}`}
                          type="button"
                          onClick={(e) => {
                            launchAgent(agent, {
                              skipPermissions: skipPerms || e.shiftKey,
                              withWorktree: withWorktree || e.altKey,
                            });
                          }}
                          className="wb-hover w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs text-left"
                          style={{ color: "var(--wb-fg)" }}
                          title={`Press ${agent.hotkey || "click"} to launch · Shift for dangerously-skip-permissions`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <ProviderIcon command={agent.command} size={14} />
                            <span className="truncate">{agent.display_name}</span>
                          </span>
                          {agent.hotkey && (
                            <kbd
                              className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded text-[10px] font-mono shrink-0 border"
                              style={{
                                borderColor: dangerActive
                                  ? "color-mix(in srgb, var(--wb-danger) 55%, transparent)"
                                  : "var(--wb-border)",
                                backgroundColor: dangerActive
                                  ? "color-mix(in srgb, var(--wb-danger) 14%, transparent)"
                                  : "rgba(255, 255, 255, 0.04)",
                                color: dangerActive ? "var(--wb-danger)" : "var(--wb-fg-faint)",
                              }}
                            >
                              {dangerActive ? `⚡${agent.hotkey}` : agent.hotkey}
                            </kbd>
                          )}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        setLaunchMenuOpen(false);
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
                  </div>

                  {/* Compact launch flags */}
                  <div
                    className="pt-1.5 mt-1 border-t flex flex-wrap gap-1 px-1"
                    style={{ borderColor: "var(--wb-border)" }}
                  >
                    <button
                      type="button"
                      onClick={() => setSkipPerms((v) => !v)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border"
                      style={{
                        borderColor: skipPerms ? "var(--wb-danger)" : "var(--wb-border)",
                        color: skipPerms ? "var(--wb-danger)" : "var(--wb-fg-dim)",
                      }}
                    >
                      <Zap className="w-2.5 h-2.5" /> Auto
                    </button>
                    {!selectedWs.global && (
                      <button
                        type="button"
                        onClick={() => setWithWorktree((v) => !v)}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border"
                        style={{
                          borderColor: withWorktree ? "var(--wb-special)" : "var(--wb-border)",
                          color: withWorktree ? "var(--wb-special)" : "var(--wb-fg-dim)",
                        }}
                      >
                        <GitBranch className="w-2.5 h-2.5" /> Worktree
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setAsManager((v) => !v)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border"
                      style={{
                        borderColor: asManager ? "var(--wb-warning)" : "var(--wb-border)",
                        color: asManager ? "var(--wb-warning)" : "var(--wb-fg-dim)",
                      }}
                    >
                      <Crown className="w-2.5 h-2.5" /> Mgr
                    </button>
                    {!selectedWs.global && !selectedWs.machine && (
                      <button
                        type="button"
                        onClick={() => {
                          setLaunchMenuOpen(false);
                          onOpenParallel();
                        }}
                        className="wb-hover inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px]"
                        style={{ color: "var(--wb-accent)" }}
                      >
                        <Layers className="w-2.5 h-2.5" /> Race
                      </button>
                    )}
                  </div>
                </div>
              )}
              </div>
            </div>
          )}

          {activeTab === "servers" && (
            <button
              type="button"
              onClick={() => void daemon.cmd("server.refresh")}
              className="wb-hover p-1 rounded-md"
              style={{ color: "var(--wb-fg-faint)" }}
              title="Refresh local dev servers"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Scrollable list with smooth bottom alpha fade */}
        <div className="wb-scroll-fade flex-1 overflow-y-auto pb-6 space-y-2.5 pr-0.5">
          {activeTab === "servers" ? (
            snapshot.servers.length === 0 ? (
              <div
                className="px-2 py-8 text-center text-[11.5px]"
                style={{ color: "var(--wb-fg-faint)" }}
              >
                No local dev servers detected
              </div>
            ) : (
              <div className="space-y-1.5">
                {snapshot.servers.map((srv) => (
                  <div
                    key={`${srv.pid}-${srv.port}`}
                    className="p-2.5 rounded-lg border text-xs space-y-1.5"
                    style={{
                      backgroundColor: "rgba(0, 0, 0, 0.22)",
                      borderColor: "var(--wb-border)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium truncate">{srv.project_name}</span>
                      <span
                        className="font-mono text-[11px] tabular-nums"
                        style={{ color: "var(--wb-success)" }}
                      >
                        :{srv.port}
                      </span>
                    </div>
                    <div
                      className="text-[10.5px] truncate"
                      style={{ color: "var(--wb-fg-faint)" }}
                    >
                      {srv.command} · pid {srv.pid}
                    </div>
                    <div className="flex items-center gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onOpenPreview(srv.url)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold"
                        style={{
                          backgroundColor: "var(--wb-fg)",
                          color: "var(--wb-on-accent)",
                        }}
                      >
                        <Globe className="w-3 h-3" /> Preview
                      </button>
                      <button
                        type="button"
                        onClick={() => void openExternal(srv.url)}
                        className="wb-hover inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px]"
                        style={{
                          backgroundColor: "var(--wb-selection)",
                          color: "var(--wb-fg-dim)",
                        }}
                      >
                        <ExternalLink className="w-3 h-3" /> Open
                      </button>
                      <button
                        type="button"
                        disabled={srv.stopping}
                        onClick={() =>
                          void daemon.cmd("server.stop", { pid: srv.pid, port: srv.port })
                        }
                        className="wb-hover inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px]"
                        style={{
                          backgroundColor: "var(--wb-selection)",
                          color: "var(--wb-error)",
                        }}
                      >
                        <Square className="w-2.5 h-2.5" /> Stop
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : groupedSessions.length === 0 ? (
            <div
              className="px-3 py-8 text-center text-[11.5px] leading-relaxed"
              style={{ color: "var(--wb-fg-faint)" }}
            >
              {activeTab === "agents"
                ? "No active agents yet. Click + to launch Claude, Codex, or Gemini."
                : "No terminals yet. Click + to open a shell."}
            </div>
          ) : (
            groupedSessions.map(({ ws, sessions }) => {
              const wsPinnedIds = new Set(ws.pinned_terminal_ids ?? []);
              return (
                <div key={ws.id} className="space-y-0.5">
                  {showAllSpaces && (
                    <div
                      className="px-2 pt-0.5 pb-0.5 text-[10.5px] font-medium truncate"
                      style={{ color: "var(--wb-fg-faint)" }}
                    >
                      {ws.name}
                      {ws.machine && ` @ ${ws.machine}`}
                    </div>
                  )}
                  {sessions.map((session) => {
                    const isActive = session.id === snapshot.active_session_id;
                    const isPinned = wsPinnedIds.has(session.id);

                    return (
                      <div
                        key={session.id}
                        onClick={() => {
                          onSelectSession(session.id, ws.id);
                        }}
                        onDoubleClick={() => {
                          onSelectSession(session.id, ws.id);
                          onFocusMainPane();
                        }}
                        className={`${isActive ? "" : "wb-hover"} group flex items-center justify-between gap-2 h-[30px] px-2 rounded-[7px] cursor-pointer transition-colors`}
                        style={{
                          backgroundColor: isActive ? "var(--wb-selection)" : "transparent",
                        }}
                        title={`${session.label}${session.model ? ` · ${session.model}` : ""}${session.blocked_reason ? ` · ${session.blocked_reason}` : ""}`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ProviderIcon
                            command={session.command}
                            isTerminal={session.is_terminal}
                            size={15}
                          />
                          <span
                            className={`text-[12.5px] truncate ${isActive ? "font-medium" : "font-normal"}`}
                            style={{ color: isActive ? "var(--wb-fg)" : "var(--wb-fg-dim)" }}
                          >
                            {session.label}
                          </span>
                          {session.skip_permissions && (
                            <span
                              className="text-[9.5px] shrink-0"
                              style={{ color: "var(--wb-danger)" }}
                              title="Skip permissions"
                            >
                              ⚡
                            </span>
                          )}
                          {isPinned && (
                            <Pin
                              className="w-2.5 h-2.5 shrink-0 opacity-75"
                              style={{ color: "var(--wb-special)" }}
                            />
                          )}
                        </div>

                        <div className="flex items-center shrink-0">
                          {/* Default right side: duration + status dot/pill */}
                          <div className="flex items-center gap-1.5 group-hover:hidden">
                            <span
                              className="text-[10.5px] font-mono tabular-nums"
                              style={{ color: "var(--wb-fg-faint)" }}
                            >
                              {session.duration}
                            </span>
                            <AgentStatusBadge session={session} showPill />
                          </div>

                          {/* Hover actions */}
                          <div className="hidden group-hover:flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenBeside(session.id);
                              }}
                              className="wb-hover p-1 rounded"
                              style={{ color: "var(--wb-fg-dim)" }}
                              title="Open beside what is on show"
                            >
                              <Columns2 className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void daemon.cmd(isPinned ? "session.unpin" : "session.pin", {
                                  session_id: session.id,
                                });
                              }}
                              className="wb-hover p-1 rounded"
                              style={{
                                color: isPinned ? "var(--wb-special)" : "var(--wb-fg-dim)",
                              }}
                              title={isPinned ? "Unpin split" : "Pin to split pane"}
                            >
                              {isPinned ? (
                                <PinOff className="w-3 h-3" />
                              ) : (
                                <Pin className="w-3 h-3" />
                              )}
                            </button>
                            {session.is_terminal && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setStartCmdTarget(session);
                                  setStartCmdDraft(session.start_command ?? "");
                                }}
                                className="wb-hover p-1 rounded"
                                style={{
                                  color: session.start_command
                                    ? "var(--wb-command)"
                                    : "var(--wb-fg-dim)",
                                }}
                                title="Set start command"
                              >
                                <Code2 className="w-3 h-3" />
                              </button>
                            )}
                            {session.worktree_branch && (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const isViewing =
                                      ws.active_worktree_session_id === session.id;
                                    void daemon.cmd("session.worktree_switch", {
                                      session_id: isViewing ? null : session.id,
                                      workspace_id: ws.id,
                                    });
                                  }}
                                  className="wb-hover p-1 rounded"
                                  style={{
                                    color:
                                      ws.active_worktree_session_id === session.id
                                        ? "var(--wb-success)"
                                        : "var(--wb-info)",
                                  }}
                                  title="Switch worktree view"
                                >
                                  <ArrowLeftRight className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMergeTarget(session);
                                  }}
                                  className="wb-hover p-1 rounded"
                                  style={{ color: "var(--wb-special)" }}
                                  title="Merge worktree branch"
                                >
                                  <GitMerge className="w-3 h-3" />
                                </button>
                              </>
                            )}
                            {session.status !== "running" ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void daemon.cmd("session.restart", {
                                    session_id: session.id,
                                  });
                                }}
                                className="wb-hover p-1 rounded"
                                style={{ color: "var(--wb-success)" }}
                                title="Restart"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void daemon.cmd("session.kill", {
                                    session_id: session.id,
                                  });
                                }}
                                className="wb-hover p-1 rounded"
                                style={{ color: "var(--wb-warning)" }}
                                title="Stop"
                              >
                                <Square className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void daemon.cmd("session.delete", {
                                  session_id: session.id,
                                });
                              }}
                              className="wb-hover p-1 rounded"
                              style={{ color: "var(--wb-error)" }}
                              title="Close session"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        {/* Compact TUI-style 1-4 quick-launch hotkey bar (Shift = dangerously skip permissions) */}
        {activeTab === "agents" && selectedWs && quickLaunchAgents.length > 0 && (
          <div
            className="shrink-0 pt-1.5 pb-1.5 border-t flex items-center justify-between gap-1"
            style={{ borderColor: "var(--wb-border)" }}
          >
            <div className="flex items-center gap-1 min-w-0 flex-wrap">
              {quickLaunchAgents.map((agent) => {
                const dangerMode = shiftHeld && agentsFocused;
                return (
                  <button
                    key={`${agent.command}-${agent.hotkey}`}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      launchAgent(agent, {
                        skipPermissions: e.shiftKey,
                        withWorktree: e.altKey,
                      });
                    }}
                    className="wb-hover inline-flex items-center gap-1 px-1.5 py-[3px] rounded-md text-[10px] border transition-colors"
                    style={{
                      borderColor: dangerMode
                        ? "color-mix(in srgb, var(--wb-danger) 55%, transparent)"
                        : "var(--wb-border)",
                      backgroundColor: dangerMode
                        ? "color-mix(in srgb, var(--wb-danger) 14%, transparent)"
                        : "rgba(255, 255, 255, 0.03)",
                      color: dangerMode ? "var(--wb-danger)" : "var(--wb-fg-dim)",
                    }}
                    title={`Launch ${agent.display_name} (Key ${agent.hotkey} · Shift+${agent.hotkey} for ⚡ skip permissions${selectedWs.global ? "" : ` · Option+${agent.hotkey} for worktree`})`}
                  >
                    <span
                      className="font-mono font-semibold text-[9.5px]"
                      style={{
                        color: dangerMode ? "var(--wb-danger)" : "var(--wb-fg-faint)",
                      }}
                    >
                      {dangerMode ? `⚡${agent.hotkey}` : agent.hotkey}
                    </span>
                    <ProviderIcon command={agent.command} size={11} />
                  </button>
                );
              })}
            </div>
            <span
              className="text-[9.5px] font-mono shrink-0 px-1"
              style={{
                color:
                  shiftHeld && agentsFocused ? "var(--wb-danger)" : "var(--wb-fg-faint)",
              }}
              title="Focus Agents panel (⌘⇧A) and press 1-4 to launch, Shift+1-4 for dangerously-skip-permissions, t for terminal"
            >
              {shiftHeld && agentsFocused ? "⚡auto" : "⇧⚡"}
            </span>
          </div>
        )}
      </div>

      {/* Quiet glassy Settings / Desk / Jobs footer */}
      <div
        className="h-10 shrink-0 flex items-center justify-between px-2.5 border-t text-[11.5px]"
        style={{
          borderColor: "var(--wb-border)",
          color: "var(--wb-fg-dim)",
        }}
      >
        <button
          type="button"
          onClick={onOpenSettings}
          className="wb-hover inline-flex items-center gap-2 px-2 py-1 rounded-md"
          style={{ color: "var(--wb-fg-dim)" }}
          title={`Settings & Themes (${isMac ? "⌘," : "Ctrl+,"})`}
        >
          <Settings className="w-3.5 h-3.5 opacity-80" />
          <span>Settings</span>
        </button>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onToggleDesk}
            className="wb-hover inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px]"
            style={{
              color:
                deskCount > 0
                  ? "var(--wb-warning)"
                  : deskOpen
                    ? "var(--wb-fg)"
                    : "var(--wb-fg-faint)",
            }}
            title="Desk — Decisions & blocked agents"
          >
            <Inbox className="w-3 h-3" />
            <span>Desk</span>
            {deskCount > 0 && (
              <span className="font-mono font-semibold text-[10px]">{deskCount}</span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenJobs}
            className="wb-hover inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px]"
            style={{ color: "var(--wb-fg-faint)" }}
            title="Project Jobs"
          >
            <Briefcase className="w-3 h-3" />
            <span>Jobs</span>
          </button>

          {mediaCount > 0 && (
            <button
              type="button"
              onClick={onOpenLatestMedia}
              className="wb-hover p-1 rounded-md"
              style={{ color: "var(--wb-accent)" }}
              title={`Media Previews (${mediaCount})`}
            >
              <ImageIcon className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Worktree Merge Confirmation Modal */}
      {mergeTarget && (
        <div
          className="wb-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onMouseDown={() => setMergeTarget(null)}
        >
          <div
            className="wb-modal w-[460px] max-w-[92vw] rounded-xl border overflow-hidden"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center justify-between px-4 py-3 border-b"
              style={{ borderColor: "var(--wb-border)" }}
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                <GitMerge className="w-4 h-4" style={{ color: "var(--wb-special)" }} />
                Merge Worktree Branch
              </div>
              <button
                type="button"
                onClick={() => setMergeTarget(null)}
                style={{ color: "var(--wb-fg-dim)" }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5 text-xs">
              <div>
                Merge{" "}
                <span
                  className="font-mono font-semibold"
                  style={{ color: "var(--wb-special)" }}
                >
                  {mergeTarget.worktree_branch}
                </span>{" "}
                into the workspace&apos;s main branch and clean up the isolated worktree?
              </div>
              {mergeTarget.worktree_path && (
                <div
                  className="p-2 rounded border font-mono text-[11px] break-all selectable"
                  style={{
                    backgroundColor: "var(--wb-bg)",
                    borderColor: "var(--wb-border)",
                    color: "var(--wb-fg-dim)",
                  }}
                >
                  {mergeTarget.worktree_path}
                </div>
              )}
            </div>
            <div
              className="flex items-center justify-end gap-2 px-4 py-3 border-t"
              style={{ borderColor: "var(--wb-border)" }}
            >
              <button
                type="button"
                onClick={() => setMergeTarget(null)}
                className="wb-btn px-3 py-1.5 rounded-lg text-xs border"
                style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg-dim)" }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = mergeTarget.id;
                  setMergeTarget(null);
                  void daemon.cmd("session.worktree_merge", {
                    session_id: id,
                    confirm_commit: false,
                  });
                }}
                className="wb-btn px-3 py-1.5 rounded-lg text-xs border"
                style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg)" }}
              >
                Merge Committed Only
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = mergeTarget.id;
                  setMergeTarget(null);
                  void daemon.cmd("session.worktree_merge", {
                    session_id: id,
                    confirm_commit: true,
                  });
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                style={{
                  backgroundColor: "var(--wb-special)",
                  color: "var(--wb-on-accent)",
                }}
              >
                Auto-Commit &amp; Merge
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Terminal Start Command Modal */}
      {startCmdTarget && (
        <div
          className="wb-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onMouseDown={() => setStartCmdTarget(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const id = startCmdTarget.id;
              setStartCmdTarget(null);
              void daemon.cmd("session.set_start_command", {
                session_id: id,
                command: startCmdDraft.trim(),
              });
            }}
            className="wb-modal w-[460px] max-w-[92vw] rounded-xl border overflow-hidden"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center justify-between px-4 py-3 border-b"
              style={{ borderColor: "var(--wb-border)" }}
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Code2 className="w-4 h-4" style={{ color: "var(--wb-command)" }} />
                Start Command · {startCmdTarget.label}
              </div>
              <button
                type="button"
                onClick={() => setStartCmdTarget(null)}
                style={{ color: "var(--wb-fg-dim)" }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2 text-xs">
              <div style={{ color: "var(--wb-fg-dim)" }}>
                Command run automatically whenever this terminal starts (leave blank to clear).
              </div>
              <input
                value={startCmdDraft}
                onChange={(e) => setStartCmdDraft(e.target.value)}
                placeholder="e.g. npm run dev"
                className="wb-input w-full px-3 py-2 rounded-lg border font-mono text-xs outline-none"
                style={{
                  backgroundColor: "var(--wb-bg)",
                  borderColor: "var(--wb-border)",
                  color: "var(--wb-fg)",
                }}
                autoFocus
              />
            </div>
            <div
              className="flex items-center justify-end gap-2 px-4 py-3 border-t"
              style={{ borderColor: "var(--wb-border)" }}
            >
              <button
                type="button"
                onClick={() => setStartCmdTarget(null)}
                className="wb-btn px-3 py-1.5 rounded-lg text-xs border"
                style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg-dim)" }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold"
                style={{
                  backgroundColor: "var(--wb-fg)",
                  color: "var(--wb-on-accent)",
                }}
              >
                Save Command
              </button>
            </div>
          </form>
        </div>
      )}
    </aside>
  );
}
