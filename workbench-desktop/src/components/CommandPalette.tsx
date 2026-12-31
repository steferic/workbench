import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Terminal, Bot, Folder, Briefcase, Inbox, Map as MapIcon, Settings, Layers } from "lucide-react";
import type { DesktopSnapshot } from "../types";

export interface PaletteCommand {
  id: string;
  label: string;
  subtitle?: string;
  category: string;
  icon: "workspace" | "agent" | "terminal" | "action";
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  snapshot: DesktopSnapshot;
  onClose: () => void;
  onSelectWorkspace: (id: string) => void;
  onSelectSession: (id: string) => void;
  onOpenDesk: () => void;
  onOpenJobs: () => void;
  onOpenSettings: () => void;
  onOpenMachines: () => void;
  onOpenMacs: (tab: "projects" | "files") => void;
  onOpenParallel: () => void;
  onOpenCanvas: (wsId: string) => void;
  onTogglePreview: () => void;
  onToggleSplit: () => void;
  onToggleInspector: () => void;
}

export function CommandPalette({
  open,
  snapshot,
  onClose,
  onSelectWorkspace,
  onSelectSession,
  onOpenDesk,
  onOpenJobs,
  onOpenSettings,
  onOpenMachines,
  onOpenMacs,
  onOpenParallel,
  onOpenCanvas,
  onTogglePreview,
  onToggleSplit,
  onToggleInspector,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const items: PaletteCommand[] = [
      {
        id: "open-desk",
        label: "Open Desk (Decisions & Blocked Agents)",
        category: "Views",
        icon: "action",
        run: onOpenDesk,
      },
      {
        id: "open-jobs",
        label: "Open Project Jobs",
        category: "Views",
        icon: "action",
        run: onOpenJobs,
      },
      {
        id: "open-parallel",
        label: "Start Parallel Agent Task",
        category: "Actions",
        icon: "action",
        run: onOpenParallel,
      },
      {
        id: "toggle-preview",
        label: "Toggle Live Dev-Server Preview Pane",
        category: "Views",
        icon: "action",
        run: onTogglePreview,
      },
      {
        id: "toggle-split",
        label: "Toggle Split Pinned Terminals",
        category: "Layout",
        icon: "action",
        run: onToggleSplit,
      },
      {
        id: "toggle-inspector",
        label: "Toggle TODO / Notepad Inspector",
        category: "Layout",
        icon: "action",
        run: onToggleInspector,
      },
      {
        id: "open-settings",
        label: "Open Themes, Sounds & Settings",
        category: "Settings",
        icon: "action",
        run: onOpenSettings,
      },
      {
        id: "open-machines",
        label: "Connect or Manage Your Other Macs",
        category: "Settings",
        icon: "action",
        run: onOpenMachines,
      },
      {
        id: "sync-projects",
        label: "Sync Projects Across Your Macs",
        category: "Macs",
        icon: "action",
        run: () => onOpenMacs("projects"),
      },
      {
        id: "copy-files",
        label: "Copy Files Between Your Macs",
        category: "Macs",
        icon: "action",
        run: () => onOpenMacs("files"),
      },
    ];

    const selected = snapshot.workspaces.find((w) => w.id === snapshot.selected_workspace_id);
    if (selected && !selected.machine) {
      const wsId = selected.id;
      items.push({
        id: "open-canvas",
        label: "Open Repository Map Canvas",
        category: "Views",
        icon: "action",
        run: () => onOpenCanvas(wsId),
      });
    }

    for (const ws of snapshot.workspaces) {
      const name = ws.machine ? `${ws.name} @ ${ws.machine}` : ws.name;
      items.push({
        id: `ws-${ws.id}`,
        label: name,
        subtitle: ws.path,
        category: "Workspaces",
        icon: "workspace",
        run: () => onSelectWorkspace(ws.id),
      });
      for (const s of snapshot.sessions[ws.id] ?? []) {
        items.push({
          id: `sess-${s.id}`,
          label: `${s.label} (${s.short_id})`,
          subtitle: `${name}${s.model ? ` · ${s.model}` : ""} · ${s.activity}`,
          category: "Sessions",
          icon: s.is_terminal ? "terminal" : "agent",
          run: () => onSelectSession(s.id),
        });
      }
    }

    return items;
  }, [
    snapshot,
    onOpenDesk,
    onOpenJobs,
    onOpenSettings,
    onOpenMachines,
    onOpenMacs,
    onOpenParallel,
    onOpenCanvas,
    onTogglePreview,
    onToggleSplit,
    onToggleInspector,
    onSelectWorkspace,
    onSelectSession,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands.slice(0, 30);
    return commands
      .filter(
        (c) =>
          c.label.toLowerCase().includes(q) ||
          (c.subtitle?.toLowerCase().includes(q) ?? false) ||
          c.category.toLowerCase().includes(q),
      )
      .slice(0, 30);
  }, [commands, query]);

  if (!open) return null;

  const execute = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    onClose();
    cmd.run();
  };

  const renderIcon = (cmd: PaletteCommand) => {
    if (cmd.id === "open-desk") return <Inbox className="w-3.5 h-3.5" />;
    if (cmd.id === "open-jobs") return <Briefcase className="w-3.5 h-3.5" />;
    if (cmd.id === "open-canvas") return <MapIcon className="w-3.5 h-3.5" />;
    if (cmd.id === "open-settings") return <Settings className="w-3.5 h-3.5" />;
    if (cmd.id === "open-parallel") return <Layers className="w-3.5 h-3.5" />;
    if (cmd.icon === "workspace") return <Folder className="w-3.5 h-3.5" />;
    if (cmd.icon === "terminal") return <Terminal className="w-3.5 h-3.5" />;
    return <Bot className="w-3.5 h-3.5" />;
  };

  return (
    <div
      className="wb-backdrop fixed inset-0 z-50 flex items-start justify-center pt-20"
      onMouseDown={onClose}
    >
      <div
        className="wb-modal w-[560px] max-w-[92vw] rounded-xl border overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-2 px-3.5 py-2.5 border-b"
          style={{ borderColor: "var(--wb-border)" }}
        >
          <Search className="w-4 h-4" style={{ color: "var(--wb-accent)" }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                execute(filtered[selectedIdx]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder="Jump to workspace, agent, or run command..."
            className="flex-1 bg-transparent outline-none text-sm"
            style={{ color: "var(--wb-fg)" }}
          />
          <kbd
            className="px-1.5 py-0.5 text-[10px] rounded border"
            style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg-faint)" }}
          >
            ESC
          </kbd>
        </div>

        <div className="max-h-[360px] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: "var(--wb-fg-faint)" }}>
              No matching commands or sessions
            </div>
          ) : (
            filtered.map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => execute(cmd)}
                className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-left text-xs transition-colors"
                style={{
                  backgroundColor: idx === selectedIdx ? "var(--wb-selection)" : "transparent",
                  color: "var(--wb-fg)",
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span style={{ color: "var(--wb-accent)" }}>{renderIcon(cmd)}</span>
                  <div className="min-w-0">
                    <div className="font-medium truncate">{cmd.label}</div>
                    {cmd.subtitle && (
                      <div className="text-[11px] truncate" style={{ color: "var(--wb-fg-dim)" }}>
                        {cmd.subtitle}
                      </div>
                    )}
                  </div>
                </div>
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded shrink-0"
                  style={{ backgroundColor: "var(--wb-surface-2)", color: "var(--wb-fg-dim)" }}
                >
                  {cmd.category}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
