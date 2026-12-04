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
  Globe,
} from "lucide-react";
import type { DesktopSnapshot } from "../types";

interface StatusBarProps {
  connected: boolean;
  error: string | null;
  snapshot: DesktopSnapshot | null;
  deskOpen: boolean;
  previewOpen: boolean;
  inspectorOpen: boolean;
  onToggleDesk: () => void;
  onTogglePreview: () => void;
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
  previewOpen,
  inspectorOpen,
  onToggleDesk,
  onTogglePreview,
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
      className="h-8 shrink-0 flex items-center justify-between px-3 border-t text-[11px] select-none"
      style={{
        backgroundColor: "var(--wb-surface)",
        borderColor: "var(--wb-border)",
        color: "var(--wb-fg-dim)",
      }}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="inline-flex items-center gap-1.5 pr-2">
          {connected ? (
            <Wifi className="w-3 h-3" style={{ color: "var(--wb-success)" }} />
          ) : (
            <WifiOff className="w-3 h-3" style={{ color: "var(--wb-error)" }} />
          )}
          <span className="truncate font-mono text-[10.5px]">
            {connected ? `v${snapshot?.version ?? ""}` : error || "Disconnected"}
          </span>
        </span>

        {deskCount > 0 ? (
          <button
            type="button"
            onClick={onToggleDesk}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold transition-opacity hover:opacity-90"
            style={{
              backgroundColor: "color-mix(in srgb, var(--wb-warning) 18%, transparent)",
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
            className="wb-hover inline-flex items-center gap-1 px-2 py-1 rounded-md"
            style={{
              backgroundColor: deskOpen ? "var(--wb-surface-2)" : "transparent",
              color: deskOpen ? "var(--wb-accent)" : "var(--wb-fg-dim)",
            }}
          >
            <Inbox className="w-3 h-3" />
            Desk
          </button>
        )}

        <button
          type="button"
          onClick={onOpenJobs}
          className="wb-hover inline-flex items-center gap-1 px-2 py-1 rounded-md"
        >
          <Briefcase className="w-3 h-3" />
          Jobs
        </button>

        <button
          type="button"
          onClick={onTogglePreview}
          className="wb-hover inline-flex items-center gap-1 px-2 py-1 rounded-md"
          style={{
            backgroundColor: previewOpen ? "var(--wb-surface-2)" : "transparent",
            color: previewOpen ? "var(--wb-accent)" : "var(--wb-fg-dim)",
          }}
          title="Toggle docked live dev-server preview pane"
        >
          <Globe className="w-3 h-3" />
          Preview
          {(snapshot?.servers.length ?? 0) > 0 && (
            <span className="opacity-75">({snapshot?.servers.length})</span>
          )}
        </button>

        {mediaCount > 0 && (
          <button
            type="button"
            onClick={onOpenLatestMedia}
            className="wb-hover inline-flex items-center gap-1 px-2 py-1 rounded-md"
            style={{ color: "var(--wb-info)" }}
          >
            <ImageIcon className="w-3 h-3" />
            Previews ({mediaCount})
          </button>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onOpenPalette}
          className="wb-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10.5px] font-mono mr-1"
          style={{
            backgroundColor: "var(--wb-bg)",
            borderColor: "var(--wb-border)",
            color: "var(--wb-fg-dim)",
          }}
        >
          <Command className="w-2.5 h-2.5" /> P
        </button>

        <button
          type="button"
          onClick={onToggleSplit}
          className="wb-hover p-1.5 rounded-md"
          style={{
            backgroundColor: snapshot?.split_view_enabled ? "var(--wb-surface-2)" : "transparent",
            color: snapshot?.split_view_enabled ? "var(--wb-accent)" : "var(--wb-fg-dim)",
          }}
          title="Toggle split pinned terminals"
        >
          <Columns2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleInspector}
          className="wb-hover p-1.5 rounded-md"
          style={{
            backgroundColor: inspectorOpen ? "var(--wb-surface-2)" : "transparent",
            color: inspectorOpen ? "var(--wb-accent)" : "var(--wb-fg-dim)",
          }}
          title="Toggle TODO / Notepad inspector"
        >
          <PanelRight className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="wb-hover p-1.5 rounded-md"
          title="Themes, Sounds, Phone QR & Settings"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>
      </div>
    </footer>
  );
}
