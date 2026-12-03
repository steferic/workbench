import { Check, X, ArrowRight, ShieldAlert, Inbox } from "lucide-react";
import type { DeskRowView, DesktopSnapshot } from "../types";
import { daemon } from "../lib/daemon";

interface DeskViewProps {
  snapshot: DesktopSnapshot;
  onOpenBlockedSession: (shortId: string) => void;
  onClose: () => void;
}

export function DeskView({ snapshot, onOpenBlockedSession, onClose }: DeskViewProps) {
  const rows: DeskRowView[] = snapshot.desk;

  return (
    <div
      className="flex flex-col h-full w-full rounded-lg border overflow-hidden"
      style={{
        backgroundColor: "var(--wb-bg)",
        borderColor: "var(--wb-border-focused)",
      }}
    >
      <div
        className="flex items-center justify-between px-4 py-2.5 border-b"
        style={{
          backgroundColor: "var(--wb-surface)",
          borderColor: "var(--wb-border)",
        }}
      >
        <div className="flex items-center gap-2">
          <Inbox className="w-4 h-4" style={{ color: "var(--wb-accent)" }} />
          <h2 className="text-sm font-semibold">Desk — Waiting on You ({rows.length})</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1 rounded text-xs border"
          style={{
            backgroundColor: "var(--wb-surface-2)",
            borderColor: "var(--wb-border)",
            color: "var(--wb-fg)",
          }}
        >
          Back to Terminal
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
        {rows.length === 0 ? (
          <div className="py-16 text-center text-sm" style={{ color: "var(--wb-fg-dim)" }}>
            Nothing waiting on you across any workspace.
          </div>
        ) : (
          rows.map((row) => (
            <div
              key={`${row.kind}-${row.id}`}
              className="p-3.5 rounded-lg border space-y-2 selectable"
              style={{
                backgroundColor: "var(--wb-surface)",
                borderColor:
                  row.kind === "blocked" ? "var(--wb-warning)" : "var(--wb-border)",
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className="px-1.5 py-0.5 rounded uppercase text-[10px] font-bold"
                      style={{
                        backgroundColor:
                          row.kind === "blocked"
                            ? "color-mix(in srgb, var(--wb-warning) 22%, transparent)"
                            : "var(--wb-surface-2)",
                        color:
                          row.kind === "blocked" ? "var(--wb-warning)" : "var(--wb-info)",
                      }}
                    >
                      {row.kind.replace("_", " ")}
                    </span>
                    <span className="font-medium" style={{ color: "var(--wb-fg-dim)" }}>
                      {row.project}
                    </span>
                    {row.agent && (
                      <span style={{ color: "var(--wb-fg-faint)" }}>· {row.agent}</span>
                    )}
                  </div>
                  <div className="text-sm font-medium">{row.title}</div>
                  {row.detail && (
                    <div
                      className="text-xs whitespace-pre-wrap leading-relaxed"
                      style={{ color: "var(--wb-fg-dim)" }}
                    >
                      {row.detail}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {row.kind === "blocked" ? (
                    <button
                      type="button"
                      onClick={() => onOpenBlockedSession(row.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-semibold"
                      style={{
                        backgroundColor: "var(--wb-warning)",
                        color: "var(--wb-on-accent)",
                      }}
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Jump to Agent
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          void daemon.cmd("desk.decide", {
                            kind: row.kind,
                            id: row.id,
                            approve: true,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium"
                        style={{
                          backgroundColor: "var(--wb-success)",
                          color: "var(--wb-on-accent)",
                        }}
                      >
                        <Check className="w-3.5 h-3.5" /> Approve
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void daemon.cmd("desk.decide", {
                            kind: row.kind,
                            id: row.id,
                            approve: false,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border"
                        style={{
                          borderColor: "var(--wb-border)",
                          color: "var(--wb-error)",
                        }}
                      >
                        <X className="w-3.5 h-3.5" /> Decline
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
