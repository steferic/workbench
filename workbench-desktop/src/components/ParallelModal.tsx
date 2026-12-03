import { useState } from "react";
import { X, Layers, Zap } from "lucide-react";
import type { DesktopSnapshot } from "../types";
import { daemon } from "../lib/daemon";

interface ParallelModalProps {
  open: boolean;
  snapshot: DesktopSnapshot;
  onClose: () => void;
}

export function ParallelModal({ open, snapshot, onClose }: ParallelModalProps) {
  const [prompt, setPrompt] = useState("");
  const [selectedAgents, setSelectedAgents] = useState<string[]>(["claude", "codex"]);
  const [dangerousMode, setDangerousMode] = useState(false);
  const [requestReport, setRequestReport] = useState(true);

  if (!open || !snapshot.selected_workspace_id) return null;

  const uniqueAgents = Array.from(
    new Map(
      snapshot.agents_config
        .filter((a) => a.enabled)
        .map((a) => [a.command, a]),
    ).values(),
  );

  const toggle = (cmd: string) => {
    setSelectedAgents((prev) =>
      prev.includes(cmd) ? prev.filter((x) => x !== cmd) : [...prev, cmd],
    );
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || selectedAgents.length === 0) return;
    await daemon.cmd("parallel.start", {
      workspace_id: snapshot.selected_workspace_id,
      prompt: prompt.trim(),
      agents: selectedAgents,
      dangerous_mode: dangerousMode,
      request_report: requestReport,
    });
    setPrompt("");
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onMouseDown={onClose}
    >
      <form
        onSubmit={(e) => void submit(e)}
        className="w-[540px] max-w-[94vw] rounded-xl border shadow-2xl overflow-hidden"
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
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4" style={{ color: "var(--wb-info)" }} />
            <h2 className="text-sm font-semibold">Launch Parallel Agent Race</h2>
          </div>
          <button type="button" onClick={onClose} style={{ color: "var(--wb-fg-dim)" }}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium" style={{ color: "var(--wb-fg-dim)" }}>
              Task Prompt
            </label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={4}
              placeholder="Describe the task each agent will attempt in its own isolated git worktree..."
              className="w-full rounded-lg border p-2.5 text-xs outline-none resize-none"
              style={{
                backgroundColor: "var(--wb-bg)",
                borderColor: "var(--wb-border)",
                color: "var(--wb-fg)",
              }}
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-medium" style={{ color: "var(--wb-fg-dim)" }}>
              Agents
            </div>
            <div className="flex flex-wrap gap-1.5">
              {uniqueAgents.map((a) => {
                const checked = selectedAgents.includes(a.command);
                return (
                  <button
                    key={a.command}
                    type="button"
                    onClick={() => toggle(a.command)}
                    className="px-2.5 py-1.5 rounded-md border text-xs font-medium"
                    style={{
                      backgroundColor: checked ? "var(--wb-selection)" : "var(--wb-bg)",
                      borderColor: checked ? "var(--wb-accent)" : "var(--wb-border)",
                      color: checked ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                    }}
                  >
                    {a.display_name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={dangerousMode}
                onChange={(e) => setDangerousMode(e.target.checked)}
              />
              <Zap className="w-3.5 h-3.5" style={{ color: "var(--wb-danger)" }} />
              Skip permission prompts
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={requestReport}
                onChange={(e) => setRequestReport(e.target.checked)}
              />
              Request summary report
            </label>
          </div>
        </div>

        <div
          className="flex items-center justify-end gap-2 px-4 py-3 border-t"
          style={{ borderColor: "var(--wb-border)" }}
        >
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded text-xs border"
            style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg-dim)" }}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!prompt.trim() || selectedAgents.length === 0}
            className="px-3.5 py-1.5 rounded text-xs font-semibold disabled:opacity-40"
            style={{
              backgroundColor: "var(--wb-accent)",
              color: "var(--wb-on-accent)",
            }}
          >
            Start Race ({selectedAgents.length})
          </button>
        </div>
      </form>
    </div>
  );
}
