import { X, Download, Film, Image as ImageIcon } from "lucide-react";
import type { MediaDto } from "../types";
import { daemon } from "../lib/daemon";

interface MediaOverlayProps {
  items: MediaDto[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onClose: () => void;
}

export function MediaOverlay({ items, activeId, onSelect, onClose }: MediaOverlayProps) {
  if (!activeId) return null;
  const active = items.find((m) => m.id === activeId) ?? items[items.length - 1];
  if (!active) return null;

  const src = daemon.mediaUrl(active.url);
  const poster = active.poster_url ? daemon.mediaUrl(active.poster_url) : undefined;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-6"
      onMouseDown={onClose}
    >
      <div
        className="w-[960px] max-w-[95vw] h-[720px] max-h-[92vh] rounded-xl border shadow-2xl flex flex-col overflow-hidden"
        style={{
          backgroundColor: "var(--wb-surface)",
          borderColor: "var(--wb-border-focused)",
        }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-4 py-2.5 border-b text-xs"
          style={{ borderColor: "var(--wb-border)" }}
        >
          <div className="flex items-center gap-2 min-w-0">
            {active.kind === "video" ? (
              <Film className="w-4 h-4" style={{ color: "var(--wb-info)" }} />
            ) : (
              <ImageIcon className="w-4 h-4" style={{ color: "var(--wb-accent)" }} />
            )}
            <span className="font-semibold truncate">{active.name}</span>
            <span style={{ color: "var(--wb-fg-dim)" }}>· agent {active.agent}</span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={src}
              download={active.name}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border hover:opacity-80"
              style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg)" }}
            >
              <Download className="w-3.5 h-3.5" /> Save
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded hover:opacity-80"
              style={{ color: "var(--wb-fg-dim)" }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div
          className="flex-1 flex items-center justify-center p-4 overflow-hidden min-h-0"
          style={{ backgroundColor: "var(--wb-bg)" }}
        >
          {active.kind === "video" ? (
            <video
              key={active.id}
              src={src}
              poster={poster}
              controls
              autoPlay
              className="max-h-full max-w-full rounded-lg shadow-lg"
            />
          ) : (
            <img
              key={active.id}
              src={src}
              alt={active.name}
              className="max-h-full max-w-full object-contain rounded-lg shadow-lg"
            />
          )}
        </div>

        {items.length > 1 && (
          <div
            className="flex items-center gap-2 px-3 py-2 border-t overflow-x-auto"
            style={{ borderColor: "var(--wb-border)" }}
          >
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className="px-2.5 py-1 rounded text-xs border shrink-0"
                style={{
                  backgroundColor:
                    item.id === active.id ? "var(--wb-selection)" : "var(--wb-bg)",
                  borderColor:
                    item.id === active.id ? "var(--wb-accent)" : "var(--wb-border)",
                  color: "var(--wb-fg)",
                }}
              >
                {item.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
