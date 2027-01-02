import { useState } from "react";
import { X, Play, Sparkles, RefreshCw, Briefcase, Plus, RotateCw } from "lucide-react";
import type { DesktopSnapshot, JobDto } from "../types";
import { daemon } from "../lib/daemon";
import { HubJobs } from "./HubJobs";

interface JobsModalProps {
  open: boolean;
  snapshot: DesktopSnapshot;
  onClose: () => void;
  onJumpSession: (sessionId: string) => void;
  /** Go to a session made a moment ago, once it is there. */
  onAwaitSession: (sessionId: string) => void;
}

export function JobsModal({
  open,
  snapshot,
  onClose,
  onJumpSession,
  onAwaitSession,
}: JobsModalProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<"overview" | "runs" | "lessons" | "prompt">(
    "overview",
  );

  const [kind, setKind] = useState<"project" | "scheduled">("project");

  if (!open) return null;

  const jobs = snapshot.jobs;
  const selected: JobDto | undefined =
    jobs.find((j) => `${j.workspace_id}:${j.id}` === selectedKey) ?? jobs[0];

  const runJob = async (job: JobDto, force: boolean) => {
    if (!force && job.open_session) {
      onClose();
      onJumpSession(job.open_session);
      return;
    }
    await daemon.cmd("job.run", {
      workspace_id: job.workspace_id,
      job_id: job.id,
      force,
    });
    onClose();
  };

  return (
    <div
      className="wb-backdrop fixed inset-0 z-50 flex items-center justify-center p-6"
      onMouseDown={onClose}
    >
      <div
        className={`wb-modal ${kind === "scheduled" ? "w-[1160px] h-[720px]" : "w-[900px] h-[640px]"} max-w-[95vw] max-h-[90vh] rounded-xl border flex flex-col overflow-hidden`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-4 py-3 border-b"
          style={{ borderColor: "var(--wb-border)" }}
        >
          <div className="flex items-center gap-2">
            <Briefcase className="w-4 h-4" style={{ color: "var(--wb-accent)" }} />
            <h2 className="sr-only">Jobs</h2>
            {(
              [
                ["project", `Project Jobs (${jobs.length})`],
                ["scheduled", "Scheduled"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={kind === id}
                onClick={() => setKind(id)}
                className="px-2 py-1 rounded text-sm font-semibold"
                style={{
                  backgroundColor: kind === id ? "var(--wb-selection)" : "transparent",
                  color: kind === id ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {kind === "project" && snapshot.selected_workspace_id && (
              <button
                type="button"
                onClick={() => {
                  void daemon.cmd("job.new", {
                    workspace_id: snapshot.selected_workspace_id,
                  });
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border hover:opacity-90"
                style={{
                  backgroundColor: "var(--wb-surface-2)",
                  borderColor: "var(--wb-border)",
                  color: "var(--wb-accent)",
                }}
                title="Scaffold or add a job in the selected workspace with an agent"
              >
                <Plus className="w-3.5 h-3.5" /> New Job
              </button>
            )}
            {kind === "project" && (
              <button
                type="button"
                onClick={() => void daemon.cmd("job.refresh")}
                className="p-1.5 rounded hover:opacity-80"
                style={{ color: "var(--wb-fg-dim)" }}
                title="Rescan manifests"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded hover:opacity-80"
              style={{ color: "var(--wb-fg-dim)" }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {kind === "scheduled" && (
          <HubJobs
            workspace={snapshot.workspaces.find((w) => w.id === snapshot.selected_workspace_id)}
            onAgent={(mac, sessionId) => {
              if (mac && !snapshot.machines.some((m) => m.name === mac && m.open)) return false;
              onClose();
              onAwaitSession(sessionId);
              return true;
            }}
          />
        )}
        <div className={`flex-1 min-h-0 ${kind === "project" ? "flex" : "hidden"}`}>
          {/* Job list */}
          <div
            className="w-[260px] border-r overflow-y-auto p-2 space-y-1 shrink-0"
            style={{ borderColor: "var(--wb-border)" }}
          >
            {jobs.length === 0 ? (
              <div className="p-4 text-xs" style={{ color: "var(--wb-fg-dim)" }}>
                No `.workbench/jobs.toml` manifests found in open workspaces.
              </div>
            ) : (
              jobs.map((job) => {
                const key = `${job.workspace_id}:${job.id}`;
                const active = selected && `${selected.workspace_id}:${selected.id}` === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedKey(key)}
                    className="w-full text-left p-2.5 rounded-lg border transition-colors"
                    style={{
                      backgroundColor: active ? "var(--wb-selection)" : "transparent",
                      borderColor: active ? "var(--wb-border-focused)" : "transparent",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-medium">
                      <span className="truncate">{job.title}</span>
                      {job.due && (
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px] font-bold"
                          style={{
                            backgroundColor: "var(--wb-warning)",
                            color: "var(--wb-on-accent)",
                          }}
                        >
                          DUE
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] mt-0.5 truncate" style={{ color: "var(--wb-fg-dim)" }}>
                      {job.project_name} · {job.completed_runs}/{job.total_runs} ok
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Job details */}
          <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
            {!selected ? (
              <div className="flex-1 flex items-center justify-center text-xs" style={{ color: "var(--wb-fg-faint)" }}>
                Select a job to inspect its ledger, lessons, and prompt.
              </div>
            ) : (
              <>
                <div
                  className="flex items-center justify-between px-4 py-2.5 border-b"
                  style={{ borderColor: "var(--wb-border)" }}
                >
                  <div>
                    <div className="text-sm font-semibold">{selected.title}</div>
                    <div className="text-xs" style={{ color: "var(--wb-fg-dim)" }}>
                      {selected.project_name} · {selected.id}
                      {selected.agent ? ` · ${selected.agent}` : ""}
                      {selected.every ? ` · every ${selected.every}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void runJob(selected, false)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-semibold"
                      style={{
                        backgroundColor: "var(--wb-accent)",
                        color: "var(--wb-on-accent)",
                      }}
                    >
                      <Play className="w-3.5 h-3.5" />
                      {selected.open_session ? "Open Active Run" : "Run Job"}
                    </button>
                    {selected.open_session && (
                      <button
                        type="button"
                        onClick={() => void runJob(selected, true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs border"
                        style={{
                          borderColor: "var(--wb-border)",
                          color: "var(--wb-fg)",
                        }}
                        title="Start another fresh run even though one is already open"
                      >
                        <RotateCw className="w-3.5 h-3.5" /> Force Run
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        void daemon.cmd("job.improve", {
                          workspace_id: selected.workspace_id,
                          job_id: selected.id,
                        });
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs border"
                      style={{
                        borderColor: "var(--wb-border)",
                        color: "var(--wb-fg)",
                      }}
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Improve
                    </button>
                  </div>
                </div>

                <div
                  className="flex items-center gap-1 px-4 pt-2 border-b text-xs"
                  style={{ borderColor: "var(--wb-border)" }}
                >
                  {(["overview", "runs", "lessons", "prompt"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setDetailTab(t)}
                      className="px-3 py-1.5 border-b-2 capitalize font-medium"
                      style={{
                        borderColor: detailTab === t ? "var(--wb-accent)" : "transparent",
                        color: detailTab === t ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                      }}
                    >
                      {t}
                    </button>
                  ))}
                </div>

                <div className="flex-1 overflow-y-auto p-4 text-xs selectable">
                  {detailTab === "overview" && (
                    <div className="space-y-3">
                      {selected.error && (
                        <div
                          className="p-3 rounded border"
                          style={{ borderColor: "var(--wb-error)", color: "var(--wb-error)" }}
                        >
                          {selected.error}
                        </div>
                      )}
                      {selected.description && (
                        <p className="leading-relaxed">{selected.description}</p>
                      )}
                      <div className="grid grid-cols-3 gap-2">
                        <div
                          className="p-3 rounded-lg border"
                          style={{
                            backgroundColor: "var(--wb-bg)",
                            borderColor: "var(--wb-border)",
                          }}
                        >
                          <div className="text-[11px]" style={{ color: "var(--wb-fg-dim)" }}>
                            Total Runs
                          </div>
                          <div className="text-lg font-semibold mt-0.5">{selected.total_runs}</div>
                        </div>
                        <div
                          className="p-3 rounded-lg border"
                          style={{
                            backgroundColor: "var(--wb-bg)",
                            borderColor: "var(--wb-border)",
                          }}
                        >
                          <div className="text-[11px]" style={{ color: "var(--wb-fg-dim)" }}>
                            Completed
                          </div>
                          <div
                            className="text-lg font-semibold mt-0.5"
                            style={{ color: "var(--wb-success)" }}
                          >
                            {selected.completed_runs}
                          </div>
                        </div>
                        <div
                          className="p-3 rounded-lg border"
                          style={{
                            backgroundColor: "var(--wb-bg)",
                            borderColor: "var(--wb-border)",
                          }}
                        >
                          <div className="text-[11px]" style={{ color: "var(--wb-fg-dim)" }}>
                            Success Rate
                          </div>
                          <div className="text-lg font-semibold mt-0.5">
                            {selected.total_runs > 0
                              ? `${Math.round((selected.completed_runs / selected.total_runs) * 100)}%`
                              : "—"}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {detailTab === "runs" && (
                    <div className="space-y-2">
                      {selected.recent_runs.length === 0 ? (
                        <div style={{ color: "var(--wb-fg-dim)" }}>No recorded runs yet.</div>
                      ) : (
                        selected.recent_runs.map((run) => (
                          <div
                            key={run.run_id}
                            className="p-3 rounded-lg border space-y-1"
                            style={{
                              backgroundColor: "var(--wb-bg)",
                              borderColor: "var(--wb-border)",
                            }}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-mono font-semibold">{run.run_id}</span>
                              <span
                                className="px-1.5 py-0.5 rounded text-[10px] uppercase font-bold"
                                style={{
                                  backgroundColor: "var(--wb-surface-2)",
                                  color:
                                    run.status === "completed"
                                      ? "var(--wb-success)"
                                      : run.status === "failed" || run.status === "aborted"
                                        ? "var(--wb-error)"
                                        : "var(--wb-warning)",
                                }}
                              >
                                {run.status}
                              </span>
                            </div>
                            <div style={{ color: "var(--wb-fg-dim)" }}>
                              {run.agent} · {run.started_at}
                              {run.duration_secs != null ? ` · ${run.duration_secs}s` : ""}
                            </div>
                            {run.summary && <div className="pt-1">{run.summary}</div>}
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {detailTab === "lessons" && (
                    <pre className="whitespace-pre-wrap font-mono leading-relaxed">
                      {selected.lessons || "No lessons recorded yet."}
                    </pre>
                  )}

                  {detailTab === "prompt" && (
                    <pre className="whitespace-pre-wrap font-mono leading-relaxed">
                      {selected.prompt_preview || "Prompt preview unavailable."}
                    </pre>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
