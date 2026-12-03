import { useState } from "react";
import {
  FolderPlus,
  Terminal,
  Bot,
  Server,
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
  ShieldAlert,
  Crown,
  ArrowLeftRight,
  Code2,
  X,
} from "lucide-react";
import type { DesktopSnapshot, SessionDto, WorkspaceDto } from "../types";
import { daemon, isTauriEnv } from "../lib/daemon";

interface SidebarProps {
  snapshot: DesktopSnapshot;
  width: number;
  activeTab: "agents" | "terminals" | "servers";
  onTabChange: (tab: "agents" | "terminals" | "servers") => void;
  onSelectWorkspace: (wsId: string) => void;
  onSelectSession: (sessionId: string) => void;
  onOpenParallel: () => void;
  onOpenCanvas: (wsId: string) => void;
}

export function Sidebar({
  snapshot,
  width,
  activeTab,
  onTabChange,
  onSelectWorkspace,
  onSelectSession,
  onOpenParallel,
  onOpenCanvas,
}: SidebarProps) {
  const [skipPerms, setSkipPerms] = useState(false);
  const [withWorktree, setWithWorktree] = useState(false);
  const [asManager, setAsManager] = useState(false);
  const [showAddPrompt, setShowAddPrompt] = useState(false);
  const [manualPath, setManualPath] = useState("");
  const [confirmDeleteWs, setConfirmDeleteWs] = useState<string | null>(null);
  const [mergeTarget, setMergeTarget] = useState<SessionDto | null>(null);
  const [startCmdTarget, setStartCmdTarget] = useState<SessionDto | null>(null);
  const [startCmdDraft, setStartCmdDraft] = useState("");

  const selectedWs: WorkspaceDto | undefined = snapshot.workspaces.find(
    (w) => w.id === snapshot.selected_workspace_id,
  );
  const allSessions: SessionDto[] = selectedWs
    ? snapshot.sessions[selectedWs.id] ?? []
    : [];
  const agents = allSessions.filter((s) => !s.is_terminal);
  const terminals = allSessions.filter((s) => s.is_terminal);
  const pinnedIds = new Set(selectedWs?.pinned_terminal_ids ?? []);

  const handleAddWorkspace = async () => {
    if (isTauriEnv()) {
      try {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const picked = await open({
          directory: true,
          multiple: false,
          title: "Open Workspace Folder",
        });
        if (typeof picked === "string" && picked) {
          await daemon.cmd("workspace.add", { path: picked });
        }
        return;
      } catch {
        // fall through to manual prompt
      }
    }
    setShowAddPrompt((v) => !v);
  };

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualPath.trim()) return;
    await daemon.cmd("workspace.add", { path: manualPath.trim() });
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

  const enabledAgents = snapshot.agents_config.filter((a) => a.enabled);

  return (
    <aside
      className="flex flex-col h-full shrink-0 border-r select-none overflow-hidden"
      style={{
        width,
        backgroundColor: "var(--wb-surface)",
        borderColor: "var(--wb-border)",
      }}
    >
      {/* Workspaces section */}
      <div className="flex flex-col min-h-[140px] max-h-[38%] border-b" style={{ borderColor: "var(--wb-border)" }}>
        <div className="flex items-center justify-between px-3 py-2 text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--wb-fg-dim)" }}>
          <span>Workspaces</span>
          <div className="flex items-center gap-1">
            {selectedWs && !selectedWs.global && (
              <button
                type="button"
                onClick={() => onOpenCanvas(selectedWs.id)}
                className="p-1 rounded hover:opacity-80"
                style={{ color: "var(--wb-fg-dim)" }}
                title="Open Repository Map Canvas"
              >
                <MapIcon className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleAddWorkspace()}
              className="p-1 rounded hover:opacity-80"
              style={{ color: "var(--wb-accent)" }}
              title="Add Workspace Folder"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {showAddPrompt && (
          <form onSubmit={(e) => void handleManualAdd(e)} className="px-2 pb-2 flex gap-1">
            <input
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              placeholder="/path/to/repo"
              className="flex-1 px-2 py-1 text-xs rounded border outline-none"
              style={{
                backgroundColor: "var(--wb-bg)",
                borderColor: "var(--wb-border)",
                color: "var(--wb-fg)",
              }}
              autoFocus
            />
            <button
              type="submit"
              className="px-2 py-1 text-xs rounded font-medium"
              style={{ backgroundColor: "var(--wb-accent)", color: "var(--wb-on-accent)" }}
            >
              Add
            </button>
          </form>
        )}

        <div className="flex-1 overflow-y-auto px-1.5 pb-1.5 space-y-0.5">
          {snapshot.workspaces.map((ws) => {
            const active = ws.id === snapshot.selected_workspace_id;
            return (
              <div
                key={ws.id}
                onClick={() => onSelectWorkspace(ws.id)}
                className="group flex items-center justify-between px-2 py-1.5 rounded-md cursor-pointer text-xs transition-colors"
                style={{
                  backgroundColor: active ? "var(--wb-selection)" : "transparent",
                  color: active ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {ws.global ? (
                    <Globe className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--wb-info)" }} />
                  ) : (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{
                        backgroundColor:
                          ws.blocked_count > 0
                            ? "var(--wb-warning)"
                            : ws.is_working
                              ? "var(--wb-success)"
                              : "var(--wb-fg-faint)",
                      }}
                    />
                  )}
                  <span className="truncate font-medium">{ws.name}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {ws.blocked_count > 0 && (
                    <span
                      className="px-1.5 py-0.2 rounded-full text-[10px] font-bold"
                      style={{
                        backgroundColor: "var(--wb-warning)",
                        color: "var(--wb-on-accent)",
                      }}
                    >
                      !{ws.blocked_count}
                    </span>
                  )}
                  {ws.diff_stat && (ws.diff_stat.insertions > 0 || ws.diff_stat.deletions > 0) && (
                    <span className="text-[10px] font-mono opacity-75">
                      <span style={{ color: "var(--wb-success)" }}>+{ws.diff_stat.insertions}</span>{" "}
                      <span style={{ color: "var(--wb-error)" }}>-{ws.diff_stat.deletions}</span>
                    </span>
                  )}
                  {!ws.global && (
                    confirmDeleteWs === ws.id ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteWs(null);
                          void daemon.cmd("workspace.delete", { workspace_id: ws.id });
                        }}
                        className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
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
                        className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:opacity-80"
                        style={{ color: "var(--wb-fg-faint)" }}
                        title="Remove workspace"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Sessions / Terminals / Servers tabs */}
      <div className="flex items-center border-b px-1.5 pt-1.5 gap-1 shrink-0" style={{ borderColor: "var(--wb-border)" }}>
        {(
          [
            ["agents", "Agents", Bot, agents.length],
            ["terminals", "Terms", Terminal, terminals.length],
            ["servers", "Servers", Server, snapshot.servers.length],
          ] as const
        ).map(([key, label, Icon, count]) => {
          const isCurrent = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onTabChange(key)}
              className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[11px] font-medium rounded-t-md border-b-2 transition-colors"
              style={{
                borderColor: isCurrent ? "var(--wb-accent)" : "transparent",
                color: isCurrent ? "var(--wb-fg)" : "var(--wb-fg-dim)",
              }}
            >
              <Icon className="w-3 h-3" />
              <span>{label}</span>
              <span className="text-[10px] opacity-65">({count})</span>
            </button>
          );
        })}
      </div>

      {/* Quick launch bar for Agents / Terminals */}
      {selectedWs && activeTab !== "servers" && (
        <div
          className="px-2 py-2 border-b space-y-1.5 shrink-0"
          style={{ borderColor: "var(--wb-border)", backgroundColor: "var(--wb-surface-2)" }}
        >
          {activeTab === "agents" ? (
            <>
              <div className="flex flex-wrap gap-1">
                {enabledAgents.map((agent) => (
                  <button
                    key={`${agent.command}-${agent.hotkey}-${agent.display_name}`}
                    type="button"
                    onClick={() =>
                      void daemon.cmd("session.create", {
                        workspace_id: selectedWs.id,
                        command: agent.command,
                        api_key: agent.api_key,
                        skip_permissions: skipPerms,
                        with_worktree: withWorktree,
                        is_manager: asManager,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border hover:opacity-90 transition-opacity"
                    style={{
                      backgroundColor: "var(--wb-surface)",
                      borderColor: "var(--wb-border)",
                      color: "var(--wb-fg)",
                    }}
                    title={`Start ${agent.display_name}${asManager ? " (manager)" : ""}${skipPerms ? " (skip permissions)" : ""}${withWorktree ? " (in git worktree)" : ""}`}
                  >
                    <span className="font-mono text-[10px]" style={{ color: "var(--wb-accent)" }}>
                      +{agent.badge}
                    </span>
                    <span>{agent.display_name}</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between text-[11px] pt-0.5 gap-1">
                <div className="flex items-center gap-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setSkipPerms((v) => !v)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px]"
                    style={{
                      borderColor: skipPerms ? "var(--wb-danger)" : "var(--wb-border)",
                      backgroundColor: skipPerms
                        ? "color-mix(in srgb, var(--wb-danger) 18%, transparent)"
                        : "transparent",
                      color: skipPerms ? "var(--wb-danger)" : "var(--wb-fg-dim)",
                    }}
                    title="Launch with skip-permissions flag"
                  >
                    <Zap className="w-3 h-3" /> Auto
                  </button>
                  {!selectedWs.global && (
                    <button
                      type="button"
                      onClick={() => setWithWorktree((v) => !v)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px]"
                      style={{
                        borderColor: withWorktree ? "var(--wb-special)" : "var(--wb-border)",
                        backgroundColor: withWorktree
                          ? "color-mix(in srgb, var(--wb-special) 18%, transparent)"
                          : "transparent",
                        color: withWorktree ? "var(--wb-special)" : "var(--wb-fg-dim)",
                      }}
                      title="Isolate agent in a new git worktree"
                    >
                      <GitBranch className="w-3 h-3" /> Worktree
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setAsManager((v) => !v)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px]"
                    style={{
                      borderColor: asManager ? "var(--wb-warning)" : "var(--wb-border)",
                      backgroundColor: asManager
                        ? "color-mix(in srgb, var(--wb-warning) 18%, transparent)"
                        : "transparent",
                      color: asManager ? "var(--wb-warning)" : "var(--wb-fg-dim)",
                    }}
                    title="Launch as a Manager agent (proposes work and reviews objectives)"
                  >
                    <Crown className="w-3 h-3" /> Mgr
                  </button>
                </div>
                {!selectedWs.global && (
                  <button
                    type="button"
                    onClick={onOpenParallel}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] hover:opacity-80"
                    style={{ color: "var(--wb-info)" }}
                    title="Race multiple agents in parallel worktrees"
                  >
                    <Layers className="w-3 h-3" /> Parallel
                  </button>
                )}
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() =>
                void daemon.cmd("session.create_terminal", { workspace_id: selectedWs.id })
              }
              className="w-full inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-xs font-medium border hover:opacity-90"
              style={{
                backgroundColor: "var(--wb-surface)",
                borderColor: "var(--wb-border)",
                color: "var(--wb-fg)",
              }}
            >
              <Terminal className="w-3.5 h-3.5" style={{ color: "var(--wb-command)" }} />
              New Terminal
            </button>
          )}
        </div>
      )}

      {/* List content */}
      <div className="flex-1 overflow-y-auto px-1.5 py-1.5 space-y-1">
        {activeTab === "servers" ? (
          <>
            <div className="flex items-center justify-between px-1.5 pb-1">
              <span className="text-[11px]" style={{ color: "var(--wb-fg-dim)" }}>
                Detected local dev servers
              </span>
              <button
                type="button"
                onClick={() => void daemon.cmd("server.refresh")}
                className="p-1 rounded hover:opacity-80"
                style={{ color: "var(--wb-fg-dim)" }}
                title="Refresh servers"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
            </div>
            {snapshot.servers.length === 0 ? (
              <div className="px-2 py-6 text-center text-xs" style={{ color: "var(--wb-fg-faint)" }}>
                No active dev servers detected
              </div>
            ) : (
              snapshot.servers.map((srv) => (
                <div
                  key={`${srv.pid}-${srv.port}`}
                  className="p-2 rounded-md border text-xs space-y-1"
                  style={{
                    backgroundColor: "var(--wb-bg)",
                    borderColor: "var(--wb-border)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate">{srv.project_name}</span>
                    <span className="font-mono text-[11px]" style={{ color: "var(--wb-success)" }}>
                      :{srv.port}
                    </span>
                  </div>
                  <div className="text-[11px] truncate" style={{ color: "var(--wb-fg-dim)" }}>
                    {srv.command} (pid {srv.pid})
                  </div>
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void openExternal(srv.url)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px]"
                      style={{
                        backgroundColor: "var(--wb-surface-2)",
                        color: "var(--wb-accent)",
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
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px]"
                      style={{
                        backgroundColor: "var(--wb-surface-2)",
                        color: "var(--wb-error)",
                      }}
                    >
                      <Square className="w-3 h-3" /> {srv.stopping ? "Stopping..." : "Stop"}
                    </button>
                  </div>
                </div>
              ))
            )}
          </>
        ) : (
          (activeTab === "agents" ? agents : terminals).map((session) => {
            const isActive = session.id === snapshot.active_session_id;
            const isPinned = pinnedIds.has(session.id);
            const dotColor =
              session.activity === "blocked"
                ? "var(--wb-warning)"
                : session.activity === "working"
                  ? "var(--wb-success)"
                  : session.status === "errored"
                    ? "var(--wb-error)"
                    : "var(--wb-fg-faint)";

            return (
              <div
                key={session.id}
                onClick={() => onSelectSession(session.id)}
                className="group p-2 rounded-md cursor-pointer border transition-colors"
                style={{
                  backgroundColor: isActive ? "var(--wb-selection)" : "transparent",
                  borderColor: isActive ? "var(--wb-border-focused)" : "transparent",
                }}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: dotColor }}
                    />
                    <span className="text-xs font-medium truncate" style={{ color: "var(--wb-fg)" }}>
                      {session.label}
                    </span>
                    {session.skip_permissions && (
                      <span className="text-[10px]" style={{ color: "var(--wb-danger)" }}>
                        ⚡
                      </span>
                    )}
                    {isPinned && (
                      <Pin className="w-3 h-3 shrink-0" style={{ color: "var(--wb-special)" }} />
                    )}
                  </div>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void daemon.cmd(isPinned ? "session.unpin" : "session.pin", {
                          session_id: session.id,
                        });
                      }}
                      className="p-0.5 rounded hover:opacity-80"
                      style={{ color: isPinned ? "var(--wb-special)" : "var(--wb-fg-dim)" }}
                      title={isPinned ? "Unpin" : "Pin to split pane"}
                    >
                      {isPinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                    </button>
                    {session.is_terminal && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setStartCmdTarget(session);
                          setStartCmdDraft(session.start_command ?? "");
                        }}
                        className="p-0.5 rounded hover:opacity-80"
                        style={{
                          color: session.start_command
                            ? "var(--wb-command)"
                            : "var(--wb-fg-dim)",
                        }}
                        title={
                          session.start_command
                            ? `Edit start command: ${session.start_command}`
                            : "Set start command"
                        }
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
                              selectedWs?.active_worktree_session_id === session.id;
                            void daemon.cmd("session.worktree_switch", {
                              session_id: isViewing ? null : session.id,
                            });
                          }}
                          className="p-0.5 rounded hover:opacity-80"
                          style={{
                            color:
                              selectedWs?.active_worktree_session_id === session.id
                                ? "var(--wb-success)"
                                : "var(--wb-info)",
                          }}
                          title={
                            selectedWs?.active_worktree_session_id === session.id
                              ? "Switch back to main checkout"
                              : "Switch workspace view to this worktree"
                          }
                        >
                          <ArrowLeftRight className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMergeTarget(session);
                          }}
                          className="p-0.5 rounded hover:opacity-80"
                          style={{ color: "var(--wb-special)" }}
                          title="Merge worktree branch into main"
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
                          void daemon.cmd("session.restart", { session_id: session.id });
                        }}
                        className="p-0.5 rounded hover:opacity-80"
                        style={{ color: "var(--wb-success)" }}
                        title="Restart session"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void daemon.cmd("session.kill", { session_id: session.id });
                        }}
                        className="p-0.5 rounded hover:opacity-80"
                        style={{ color: "var(--wb-warning)" }}
                        title="Kill process"
                      >
                        <Square className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void daemon.cmd("session.delete", { session_id: session.id });
                      }}
                      className="p-0.5 rounded hover:opacity-80"
                      style={{ color: "var(--wb-error)" }}
                      title="Delete session"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 mt-1 text-[10px] truncate" style={{ color: "var(--wb-fg-dim)" }}>
                  <span className="font-mono">{session.short_id}</span>
                  {session.model && <span>· {session.model}</span>}
                  {session.worktree_branch && (
                    <span className="font-mono truncate" style={{ color: "var(--wb-special)" }}>
                      · {session.worktree_branch}
                      {selectedWs?.active_worktree_session_id === session.id ? " [viewing]" : ""}
                    </span>
                  )}
                  {session.start_command && (
                    <span className="font-mono truncate" style={{ color: "var(--wb-command)" }}>
                      · $ {session.start_command}
                    </span>
                  )}
                  {session.todos.filter((t) => t.state !== "done").length > 0 && (
                    <span style={{ color: "var(--wb-info)" }}>
                      · {session.todos.filter((t) => t.state !== "done").length} queued
                    </span>
                  )}
                </div>

                {session.activity === "blocked" && (
                  <div
                    className="mt-1 flex items-center gap-1 text-[10px] font-medium truncate"
                    style={{ color: "var(--wb-warning)" }}
                  >
                    <ShieldAlert className="w-3 h-3 shrink-0" />
                    <span className="truncate">{session.blocked_reason || "Needs approval"}</span>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Worktree Merge Confirmation Modal */}
      {mergeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onMouseDown={() => setMergeTarget(null)}
        >
          <div
            className="w-[460px] max-w-[92vw] rounded-xl border shadow-2xl overflow-hidden"
            style={{
              backgroundColor: "var(--wb-surface)",
              borderColor: "var(--wb-border-focused)",
            }}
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
                Merge <span className="font-mono font-semibold" style={{ color: "var(--wb-special)" }}>{mergeTarget.worktree_branch}</span> into the workspace&apos;s main branch and clean up the isolated worktree?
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
                className="px-3 py-1.5 rounded text-xs border"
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
                className="px-3 py-1.5 rounded text-xs border"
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
                className="px-3 py-1.5 rounded text-xs font-semibold"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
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
            className="w-[460px] max-w-[92vw] rounded-xl border shadow-2xl overflow-hidden"
            style={{
              backgroundColor: "var(--wb-surface)",
              borderColor: "var(--wb-border-focused)",
            }}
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
                className="w-full px-3 py-2 rounded-md border font-mono text-xs outline-none"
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
                className="px-3 py-1.5 rounded text-xs border"
                style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg-dim)" }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded text-xs font-semibold"
                style={{
                  backgroundColor: "var(--wb-accent)",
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
