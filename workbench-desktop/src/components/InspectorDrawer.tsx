import { useEffect, useState } from "react";
import {
  ListTodo,
  StickyNote,
  Plus,
  Trash2,
  Pause,
  Play,
  CheckCircle2,
  Circle,
  Loader2,
} from "lucide-react";
import type { SessionDto, WorkspaceDto } from "../types";
import { daemon } from "../lib/daemon";

interface InspectorDrawerProps {
  workspace: WorkspaceDto | undefined;
  session: SessionDto | undefined;
}

export function InspectorDrawer({ workspace, session }: InspectorDrawerProps) {
  const [tab, setTab] = useState<"tasks" | "notepad">("tasks");
  const [newTodo, setNewTodo] = useState("");
  const [noteDraft, setNoteDraft] = useState(workspace?.notepad ?? "");

  useEffect(() => {
    setNoteDraft(workspace?.notepad ?? "");
  }, [workspace?.id, workspace?.notepad]);

  const handleAddTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || !newTodo.trim()) return;
    await daemon.cmd("todo.add", {
      session_id: session.id,
      text: newTodo.trim(),
    });
    setNewTodo("");
  };

  const handleSaveNotepad = (val: string) => {
    setNoteDraft(val);
    if (!workspace) return;
    void daemon.cmd("workspace.notepad", {
      workspace_id: workspace.id,
      content: val,
    });
  };

  return (
    <aside
      className="w-[288px] shrink-0 h-full flex flex-col border-l overflow-hidden"
      style={{
        backgroundColor: "var(--wb-sidebar)",
        borderColor: "var(--wb-border)",
      }}
    >
      <div
        className="flex items-center border-b px-2 pt-1.5 gap-1 shrink-0"
        style={{ borderColor: "var(--wb-border)" }}
      >
        <button
          type="button"
          onClick={() => setTab("tasks")}
          className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium border-b-2"
          style={{
            borderColor: tab === "tasks" ? "var(--wb-accent)" : "transparent",
            color: tab === "tasks" ? "var(--wb-fg)" : "var(--wb-fg-dim)",
          }}
        >
          <ListTodo className="w-3.5 h-3.5" />
          TODO & Steps
        </button>
        <button
          type="button"
          onClick={() => setTab("notepad")}
          className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium border-b-2"
          style={{
            borderColor: tab === "notepad" ? "var(--wb-accent)" : "transparent",
            color: tab === "notepad" ? "var(--wb-fg)" : "var(--wb-fg-dim)",
          }}
        >
          <StickyNote className="w-3.5 h-3.5" />
          Notepad
        </button>
      </div>

      {tab === "tasks" ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {!session ? (
            <div className="p-4 text-xs text-center" style={{ color: "var(--wb-fg-faint)" }}>
              Select an agent session to manage its TODO queue and inspect live steps.
            </div>
          ) : (
            <>
              {/* Queue header & add form */}
              <div className="p-2.5 border-b space-y-2 shrink-0" style={{ borderColor: "var(--wb-border)" }}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium truncate">Queue · {session.label}</span>
                  <button
                    type="button"
                    onClick={() =>
                      void daemon.cmd("todo.toggle_pause", { session_id: session.id })
                    }
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px]"
                    style={{
                      backgroundColor: "var(--wb-surface-2)",
                      color: session.todo_paused ? "var(--wb-warning)" : "var(--wb-fg-dim)",
                    }}
                  >
                    {session.todo_paused ? (
                      <>
                        <Play className="w-3 h-3" /> Resume
                      </>
                    ) : (
                      <>
                        <Pause className="w-3 h-3" /> Pause
                      </>
                    )}
                  </button>
                </div>
                {session.todo_holding && (
                  <div className="text-[11px]" style={{ color: "var(--wb-warning)" }}>
                    Holding: {session.todo_holding}
                  </div>
                )}
                <form onSubmit={(e) => void handleAddTodo(e)} className="flex gap-1">
                  <input
                    value={newTodo}
                    onChange={(e) => setNewTodo(e.target.value)}
                    placeholder="Queue next instruction..."
                    className="flex-1 px-2 py-1 text-xs rounded border outline-none"
                    style={{
                      backgroundColor: "var(--wb-bg)",
                      borderColor: "var(--wb-border)",
                      color: "var(--wb-fg)",
                    }}
                  />
                  <button
                    type="submit"
                    className="px-2 py-1 rounded text-xs"
                    style={{
                      backgroundColor: "var(--wb-accent)",
                      color: "var(--wb-on-accent)",
                    }}
                    title="Add queued task"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
                {/* Queued items */}
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--wb-fg-faint)" }}>
                    Queued Work ({session.todos.length})
                  </div>
                  {session.todos.length === 0 ? (
                    <div className="text-xs" style={{ color: "var(--wb-fg-faint)" }}>
                      No queued items.
                    </div>
                  ) : (
                    session.todos.map((item) => (
                      <div
                        key={item.id}
                        className="group flex items-start gap-2 p-2 rounded border text-xs selectable"
                        style={{
                          backgroundColor: "var(--wb-bg)",
                          borderColor: "var(--wb-border)",
                        }}
                      >
                        {item.state === "done" ? (
                          <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: "var(--wb-success)" }} />
                        ) : item.state === "running" ? (
                          <Loader2 className="w-3.5 h-3.5 mt-0.5 shrink-0 animate-spin" style={{ color: "var(--wb-accent)" }} />
                        ) : (
                          <Circle className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: "var(--wb-fg-faint)" }} />
                        )}
                        <span
                          className={`flex-1 break-words ${item.state === "done" ? "line-through opacity-60" : ""}`}
                        >
                          {item.text}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void daemon.cmd("todo.delete", {
                              session_id: session.id,
                              todo_id: item.id,
                            })
                          }
                          className="opacity-0 group-hover:opacity-100 p-0.5"
                          style={{ color: "var(--wb-error)" }}
                          title="Delete item"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {/* Agent's live steps */}
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--wb-fg-faint)" }}>
                    Agent Live Steps ({session.steps.length})
                  </div>
                  {session.steps.length === 0 ? (
                    <div className="text-xs" style={{ color: "var(--wb-fg-faint)" }}>
                      No reported agent steps yet.
                    </div>
                  ) : (
                    session.steps.map((step, i) => (
                      <div key={i} className="flex items-start gap-2 text-xs py-0.5">
                        {step.state === "done" ? (
                          <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: "var(--wb-success)" }} />
                        ) : step.state === "doing" ? (
                          <Loader2 className="w-3.5 h-3.5 mt-0.5 shrink-0 animate-spin" style={{ color: "var(--wb-accent)" }} />
                        ) : (
                          <Circle className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: "var(--wb-fg-faint)" }} />
                        )}
                        <span className={step.state === "done" ? "opacity-60" : ""}>
                          {step.text}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="flex-1 flex flex-col p-2.5">
          <div className="text-[11px] mb-1.5" style={{ color: "var(--wb-fg-dim)" }}>
            Workspace notes ({workspace?.name ?? "None"}) — autosaved
          </div>
          <textarea
            value={noteDraft}
            onChange={(e) => handleSaveNotepad(e.target.value)}
            placeholder="Scratchpad for this workspace..."
            className="flex-1 w-full resize-none rounded-md border p-2.5 text-xs font-mono outline-none leading-relaxed"
            style={{
              backgroundColor: "var(--wb-bg)",
              borderColor: "var(--wb-border)",
              color: "var(--wb-fg)",
            }}
          />
        </div>
      )}
    </aside>
  );
}
