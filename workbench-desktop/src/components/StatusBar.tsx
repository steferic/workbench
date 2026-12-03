import {
  Inbox,
  Briefcase,
  Settings,
  Columns2,
  PanelRight,
  Command,
  Wifi,
  WifiOff,
  Image as ImageIcon,
} from "lucide-react";
import type { DesktopSnapshot } from "../types";

interface StatusBarProps {
  connected: boolean;
  error: string | null;
  snapshot: DesktopSnapshot | null;
  deskOpen: boolean;
  inspectorOpen: boolean;
  onToggleDesk: () => void;
  onOpenJobs: () => void;
  onOpenSettings: () => void;
  onOpenPalette: () => void;
  onToggleSplit: () => void;
  onToggleInspector: () => void;
  onOpenLatestMedia: () => void;
}

export function StatusBar({
  connected,
  error,
  snapshot,
  deskOpen,
  inspectorOpen,
  onToggleDesk,
  onOpenJobs,
  onOpenSettings,
  onOpenPalette,
  onToggleSplit,
  onToggleInspector,
  onOpenLatestMedia,
}: StatusBarProps) {
  const deskCount = snapshot?.desk.length ?? 0;
  const mediaCount = snapshot?.media.length ?? 0;

  return (
    <footer
      className="h-7 shrink-0 flex items-center justify-between px-3 border-t text-[11px] select-none"
      style={{
        backgroundColor: "var(--wb-surface)",
        borderColor: "var(--wb-border)",
        color: "var(--wb-fg-dim)",
      }}
    >
      <div className="flex items-center gap-3 min-w-0">
        <span className="inline-flex items-center gap-1.5">
          {connected ? (
            <Wifi className="w-3 h-3" style={{ color: "var(--wb-success)" }} />
          ) : (
            <WifiOff className="w-3 h-3" style={{ color: "var(--wb-error)" }} />
          )}
          <span className="truncate">
            {connected ? `Daemon v${snapshot?.version ?? ""}` : error || "Disconnected"}
          </span>
        </span>

        {deskCount > 0 ? (
          <button
            type="button"
            onClick={onToggleDesk}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold"
            style={{
              backgroundColor: "color-mix(in srgb, var(--wb-warning) 20%, transparent)",
              color: "var(--wb-warning)",
            }}
          >
            <Inbox className="w-3 h-3" />
            Desk ({deskCount})
          </button>
        ) : (
          <button
            type="button"
            onClick={onToggleDesk}
            className="inline-flex items-center gap-1 hover:opacity-80"
            style={{ color: deskOpen ? "var(--wb-accent)" : "var(--wb-fg-dim)" }}
          >
            <Inbox className="w-3 h-3" />
            Desk
          </button>
        )}

        <button
          type="button"
          onClick={onOpenJobs}
          className="inline-flex items-center gap-1 hover:opacity-80"
        >
          <Briefcase className="w-3 h-3" />
          Jobs
        </button>

        {mediaCount > 0 && (
          <button
            type="button"
            onClick={onOpenLatestMedia}
            className="inline-flex items-center gap-1 hover:opacity-80"
            style={{ color: "var(--wb-info)" }}
          >
            <ImageIcon className="w-3 h-3" />
            Previews ({mediaCount})
          </button>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenPalette}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border hover:opacity-80"
          style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg-dim)" }}
        >
          <Command className="w-3 h-3" /> P
        </button>

        <button
          type="button"
          onClick={onToggleSplit}
          className="p-1 rounded hover:opacity-80"
          style={{
            color: snapshot?.split_view_enabled ? "var(--wb-accent)" : "var(--wb-fg-dim)",
          }}
          title="Toggle split pinned terminals"
        >
          <Columns2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleInspector}
          className="p-1 rounded hover:opacity-80"
          style={{
            color: inspectorOpen ? "var(--wb-accent)" : "var(--wb-fg-dim)",
          }}
          title="Toggle TODO / Notepad inspector"
        >
          <PanelRight className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="p-1 rounded hover:opacity-80"
          title="Themes, Sounds, Phone QR & Settings"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>
      </div>
    </footer>
  );
}
