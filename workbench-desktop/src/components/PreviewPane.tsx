import { useEffect, useMemo, useState } from "react";
import {
  Globe,
  RefreshCw,
  ExternalLink,
  Monitor,
  Tablet,
  Smartphone,
  Maximize2,
  Columns2,
  Send,
  Paperclip,
  X,
  Check,
} from "lucide-react";
import type { ServerDto, SessionDto } from "../types";
import { daemon, isTauriEnv } from "../lib/daemon";

type ViewportPreset = "full" | "desktop" | "tablet" | "mobile";

const VIEWPORT_WIDTHS: Record<ViewportPreset, string> = {
  full: "100%",
  desktop: "1280px",
  tablet: "768px",
  mobile: "390px",
};

interface PreviewPaneProps {
  servers: ServerDto[];
  selectedWorkspaceId: string | null;
  activeSession: SessionDto | undefined;
  initialUrl?: string | null;
  onClose: () => void;
}

export function PreviewPane({
  servers,
  selectedWorkspaceId,
  activeSession,
  initialUrl,
  onClose,
}: PreviewPaneProps) {
  const workspaceServers = useMemo(
    () => servers.filter((s) => s.project_id === selectedWorkspaceId),
    [servers, selectedWorkspaceId],
  );
  const defaultUrl =
    initialUrl ||
    workspaceServers[0]?.url ||
    servers[0]?.url ||
    "http://localhost:3000";

  const [urlInput, setUrlInput] = useState(defaultUrl);
  const [activeUrl, setActiveUrl] = useState(defaultUrl);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareUrl, setCompareUrl] = useState(
    workspaceServers[1]?.url || servers[1]?.url || defaultUrl,
  );
  const [reloadTick, setReloadTick] = useState(0);
  const [viewport, setViewport] = useState<ViewportPreset>("full");

  const [feedback, setFeedback] = useState("");
  const [attachedFile, setAttachedFile] = useState<string | null>(null);
  const [sentNotice, setSentNotice] = useState(false);

  useEffect(() => {
    if (initialUrl) {
      setUrlInput(initialUrl);
      setActiveUrl(initialUrl);
    }
  }, [initialUrl]);

  const navigate = (e?: React.FormEvent) => {
    e?.preventDefault();
    let target = urlInput.trim();
    if (!target) return;
    if (!/^https?:\/\//i.test(target)) {
      target = `http://${target}`;
    }
    setUrlInput(target);
    setActiveUrl(target);
    setReloadTick((t) => t + 1);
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

  const attachScreenshot = async () => {
    if (!isTauriEnv()) return;
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({
      multiple: false,
      directory: false,
      title: "Attach screenshot or image for agent",
    });
    if (typeof picked === "string" && picked) {
      setAttachedFile(picked);
    }
  };

  const sendFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession || (!feedback.trim() && !attachedFile)) return;
    const lines = [
      `Preview feedback (${activeUrl}, viewport: ${viewport}):`,
      feedback.trim(),
    ].filter(Boolean);
    if (attachedFile) {
      lines.push(`Attached reference file: ${attachedFile}`);
    }
    await daemon.cmd("session.submit_prompt", {
      session_id: activeSession.id,
      text: lines.join("\n"),
    });
    setFeedback("");
    setAttachedFile(null);
    setSentNotice(true);
    window.setTimeout(() => setSentNotice(false), 2000);
  };

  return (
    <div
      className="flex flex-col h-full w-full overflow-hidden"
      style={{
        backgroundColor: "var(--wb-bg)",
      }}
    >
      {/* Preview browser toolbar */}
      <div
        className="flex items-center gap-1.5 px-3 py-1.5 border-b text-xs shrink-0 flex-wrap"
        style={{
          backgroundColor: "var(--wb-sidebar)",
          borderColor: "var(--wb-border)",
        }}
      >
        <Globe className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--wb-info)" }} />

        {servers.length > 0 && (
          <select
            value={servers.some((s) => s.url === activeUrl) ? activeUrl : ""}
            onChange={(e) => {
              if (!e.target.value) return;
              setUrlInput(e.target.value);
              setActiveUrl(e.target.value);
              setReloadTick((t) => t + 1);
            }}
            className="px-1.5 py-1 rounded border text-[11px] outline-none max-w-[160px]"
            style={{
              backgroundColor: "var(--wb-bg)",
              borderColor: "var(--wb-border)",
              color: "var(--wb-fg)",
            }}
            title="Switch detected local dev server"
          >
            <option value="">Servers ({servers.length})</option>
            {servers.map((s) => (
              <option key={`${s.pid}-${s.port}`} value={s.url}>
                {s.project_name} :{s.port} ({s.command})
              </option>
            ))}
          </select>
        )}

        <form onSubmit={navigate} className="flex-1 min-w-[140px] flex">
          <input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            className="w-full px-2 py-1 rounded border font-mono text-[11px] outline-none"
            style={{
              backgroundColor: "var(--wb-bg)",
              borderColor: "var(--wb-border)",
              color: "var(--wb-fg)",
            }}
            placeholder="http://localhost:5173"
          />
        </form>

        <button
          type="button"
          onClick={() => setReloadTick((t) => t + 1)}
          className="p-1 rounded hover:opacity-80"
          style={{ color: "var(--wb-fg-dim)" }}
          title="Reload preview"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>

        {/* Viewport preset switcher */}
        <div
          className="inline-flex items-center rounded border overflow-hidden"
          style={{ borderColor: "var(--wb-border)" }}
        >
          {(
            [
              ["full", Maximize2, "Full width"],
              ["desktop", Monitor, "Desktop (1280px)"],
              ["tablet", Tablet, "Tablet (768px)"],
              ["mobile", Smartphone, "Mobile (390px)"],
            ] as const
          ).map(([preset, Icon, title]) => (
            <button
              key={preset}
              type="button"
              onClick={() => setViewport(preset)}
              className="p-1"
              style={{
                backgroundColor: viewport === preset ? "var(--wb-selection)" : "transparent",
                color: viewport === preset ? "var(--wb-accent)" : "var(--wb-fg-dim)",
              }}
              title={title}
            >
              <Icon className="w-3 h-3" />
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setCompareOpen((v) => !v)}
          className="p-1 rounded hover:opacity-80"
          style={{ color: compareOpen ? "var(--wb-accent)" : "var(--wb-fg-dim)" }}
          title="Side-by-side compare two dev servers (e.g. parallel worktrees)"
        >
          <Columns2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => void openExternal(activeUrl)}
          className="p-1 rounded hover:opacity-80"
          style={{ color: "var(--wb-fg-dim)" }}
          title="Open in system browser"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:opacity-80"
          style={{ color: "var(--wb-fg-dim)" }}
          title="Close preview pane"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Live iframe surface(s) */}
      <div
        className="flex-1 min-h-0 flex gap-2 p-2 overflow-auto justify-center"
        style={{ backgroundColor: "var(--wb-surface-2)" }}
      >
        <div
          className="h-full flex flex-col rounded-md overflow-hidden border shadow-sm bg-white shrink-0"
          style={{
            width: compareOpen ? "50%" : VIEWPORT_WIDTHS[viewport],
            maxWidth: "100%",
            borderColor: "var(--wb-border)",
          }}
        >
          <iframe
            key={`primary-${activeUrl}-${reloadTick}`}
            src={activeUrl}
            title="Live App Preview"
            className="flex-1 w-full h-full border-0"
          />
        </div>

        {compareOpen && (
          <div
            className="h-full flex flex-col rounded-md overflow-hidden border shadow-sm bg-white flex-1 min-w-0"
            style={{ borderColor: "var(--wb-border)" }}
          >
            <div
              className="flex items-center gap-1.5 px-2 py-1 border-b text-[11px]"
              style={{
                backgroundColor: "var(--wb-surface)",
                borderColor: "var(--wb-border)",
              }}
            >
              <span style={{ color: "var(--wb-fg-dim)" }}>Compare:</span>
              <input
                value={compareUrl}
                onChange={(e) => setCompareUrl(e.target.value)}
                className="flex-1 px-1.5 py-0.5 rounded border font-mono text-[11px] outline-none"
                style={{
                  backgroundColor: "var(--wb-bg)",
                  borderColor: "var(--wb-border)",
                  color: "var(--wb-fg)",
                }}
              />
            </div>
            <iframe
              key={`compare-${compareUrl}-${reloadTick}`}
              src={compareUrl}
              title="Comparison App Preview"
              className="flex-1 w-full h-full border-0"
            />
          </div>
        )}
      </div>

      {/* Visual feedback bar straight to the active agent */}
      {activeSession && (
        <form
          onSubmit={(e) => void sendFeedback(e)}
          className="flex items-center gap-1.5 px-2.5 py-2 border-t text-xs shrink-0"
          style={{
            backgroundColor: "var(--wb-surface)",
            borderColor: "var(--wb-border)",
          }}
        >
          {isTauriEnv() && (
            <button
              type="button"
              onClick={() => void attachScreenshot()}
              className="p-1.5 rounded border hover:opacity-80 shrink-0"
              style={{
                borderColor: attachedFile ? "var(--wb-accent)" : "var(--wb-border)",
                color: attachedFile ? "var(--wb-accent)" : "var(--wb-fg-dim)",
              }}
              title={attachedFile ? `Attached: ${attachedFile}` : "Attach screenshot for agent"}
            >
              <Paperclip className="w-3.5 h-3.5" />
            </button>
          )}
          <input
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            placeholder={`Send visual feedback about ${activeUrl} to ${activeSession.label}...`}
            className="flex-1 px-2.5 py-1.5 rounded border text-xs outline-none"
            style={{
              backgroundColor: "var(--wb-bg)",
              borderColor: "var(--wb-border)",
              color: "var(--wb-fg)",
            }}
          />
          {sentNotice ? (
            <span
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium shrink-0"
              style={{ color: "var(--wb-success)" }}
            >
              <Check className="w-3.5 h-3.5" /> Sent
            </span>
          ) : (
            <button
              type="submit"
              disabled={!feedback.trim() && !attachedFile}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-semibold disabled:opacity-40 shrink-0"
              style={{
                backgroundColor: "var(--wb-accent)",
                color: "var(--wb-on-accent)",
              }}
            >
              <Send className="w-3.5 h-3.5" /> Send
            </button>
          )}
        </form>
      )}
    </div>
  );
}
