import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  RefreshCw,
  FileCode2,
  MessageSquarePlus,
  Send,
  ListPlus,
  Trash2,
  GitBranch,
  Check,
  X,
  Search,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
} from "lucide-react";
import type {
  DiffFileDto,
  DiffLineDto,
  SessionDiffDto,
  SessionDto,
  StagedReviewComment,
} from "../types";
import { daemon } from "../lib/daemon";
import { WorkingSpinner } from "./Icons";

interface DiffReviewViewProps {
  session: SessionDto;
}

export function DiffReviewView({ session }: DiffReviewViewProps) {
  const [mode, setMode] = useState<"working" | "branch">(
    session.worktree_branch ? "branch" : "working",
  );
  const [diff, setDiff] = useState<SessionDiffDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fileQuery, setFileQuery] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  // Lazy per-file diff cache keyed by `${mode}:${path}`
  const fileCacheRef = useRef<Map<string, DiffFileDto>>(new Map());
  const [activeFile, setActiveFile] = useState<DiffFileDto | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const activeReqRef = useRef(0);

  // Inline comment composer state
  const [commentAnchor, setCommentAnchor] = useState<{
    path: string;
    lineStart: number;
    lineEnd?: number;
    snippet: string;
  } | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [staged, setStaged] = useState<StagedReviewComment[]>([]);
  const [sentNotice, setSentNotice] = useState<string | null>(null);

  const loadSingleFile = useCallback(
    async (
      fileMeta: DiffFileDto,
      targetMode: "working" | "branch",
      opts?: { forceFull?: boolean; bypassLargeGuard?: boolean },
    ) => {
      const cacheKey = `${targetMode}:${fileMeta.path}`;
      if (!opts?.forceFull) {
        const cached = fileCacheRef.current.get(cacheKey);
        if (cached) {
          setActiveFile(cached);
          setFileError(null);
          setFileLoading(false);
          return;
        }
      }

      // If the summary response already includes hunks (e.g. older daemon), use them.
      if (!opts?.forceFull && fileMeta.hunks.length > 0) {
        fileCacheRef.current.set(cacheKey, fileMeta);
        setActiveFile(fileMeta);
        setFileError(null);
        setFileLoading(false);
        return;
      }

      // Skip auto-loading binary or huge/lockfile diffs until user explicitly asks.
      if (fileMeta.binary || (fileMeta.large && !opts?.bypassLargeGuard && !opts?.forceFull)) {
        setActiveFile(fileMeta);
        setFileError(null);
        setFileLoading(false);
        return;
      }

      const reqId = ++activeReqRef.current;
      setFileLoading(true);
      setFileError(null);
      setActiveFile(fileMeta);
      try {
        const loaded = await daemon.cmd<DiffFileDto>("session.diff_file", {
          session_id: session.id,
          mode: targetMode,
          path: fileMeta.path,
          max_lines: opts?.forceFull ? 0 : 1200,
        });
        if (reqId !== activeReqRef.current) return;
        fileCacheRef.current.set(cacheKey, loaded);
        setActiveFile(loaded);
      } catch (err) {
        if (reqId !== activeReqRef.current) return;
        setFileError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === activeReqRef.current) {
          setFileLoading(false);
        }
      }
    },
    [session.id],
  );

  const loadDiff = useCallback(
    async (targetMode: "working" | "branch") => {
      setLoading(true);
      setError(null);
      fileCacheRef.current.clear();
      try {
        const res = await daemon.cmd<SessionDiffDto>("session.diff", {
          session_id: session.id,
          mode: targetMode,
        });
        setDiff(res);
        if (res.files.length === 0) {
          setSelectedPath(null);
          setActiveFile(null);
          return;
        }
        // Prefer keeping the previously selected path, otherwise pick the first
        // non-large, non-binary file so the user immediately sees real code.
        const preferred =
          (selectedPath && res.files.find((f) => f.path === selectedPath)) ||
          res.files.find((f) => !f.large && !f.binary) ||
          res.files[0];
        setSelectedPath(preferred.path);
        void loadSingleFile(preferred, targetMode);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [session.id, selectedPath, loadSingleFile],
  );

  useEffect(() => {
    const initialMode = session.worktree_branch ? "branch" : "working";
    setMode(initialMode);
    setSelectedPath(null);
    setActiveFile(null);
    setCommentAnchor(null);
    fileCacheRef.current.clear();
    void loadDiff(initialMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id]);

  const filteredFiles = useMemo(() => {
    if (!diff) return [];
    const q = fileQuery.trim().toLowerCase();
    if (!q) return diff.files;
    return diff.files.filter((f) => f.path.toLowerCase().includes(q));
  }, [diff, fileQuery]);

  const currentIdx = useMemo(
    () => filteredFiles.findIndex((f) => f.path === selectedPath),
    [filteredFiles, selectedPath],
  );

  const selectFile = useCallback(
    (file: DiffFileDto) => {
      setSelectedPath(file.path);
      setCommentAnchor(null);
      void loadSingleFile(file, mode);
    },
    [loadSingleFile, mode],
  );

  const openInlineComposer = (file: DiffFileDto, line: DiffLineDto, extendRange: boolean) => {
    const ln = line.new_line ?? line.old_line;
    if (!ln) return;
    if (extendRange && commentAnchor && commentAnchor.path === file.path) {
      const start = Math.min(commentAnchor.lineStart, ln);
      const end = Math.max(commentAnchor.lineStart, ln);
      setCommentAnchor({
        path: file.path,
        lineStart: start,
        lineEnd: end > start ? end : undefined,
        snippet: commentAnchor.snippet + "\n" + line.text,
      });
    } else {
      setCommentAnchor({
        path: file.path,
        lineStart: ln,
        snippet: line.text,
      });
      setCommentDraft("");
    }
  };

  const addStagedComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentAnchor || !commentDraft.trim()) return;
    setStaged((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        path: commentAnchor.path,
        line_start: commentAnchor.lineStart,
        line_end: commentAnchor.lineEnd,
        snippet: commentAnchor.snippet,
        comment: commentDraft.trim(),
      },
    ]);
    setCommentAnchor(null);
    setCommentDraft("");
  };

  const sendReview = async (delivery: "prompt" | "todo") => {
    if (staged.length === 0) return;
    await daemon.cmd("session.send_review", {
      session_id: session.id,
      delivery,
      comments: staged.map((c) => ({
        path: c.path,
        line_start: c.line_start,
        line_end: c.line_end,
        snippet: c.snippet,
        comment: c.comment,
      })),
    });
    const count = staged.length;
    setStaged([]);
    setSentNotice(
      delivery === "todo"
        ? `Queued ${count} review ${count === 1 ? "comment" : "comments"} in TODO`
        : `Sent ${count} review ${count === 1 ? "comment" : "comments"} to ${session.label}`,
    );
    window.setTimeout(() => setSentNotice(null), 2800);
  };

  const statusColor = (s: string) =>
    s === "added" || s === "untracked"
      ? "var(--wb-success)"
      : s === "deleted"
        ? "var(--wb-error)"
        : "var(--wb-warning)";

  const statusBadge = (s: string) =>
    s === "added"
      ? "A"
      : s === "deleted"
        ? "D"
        : s === "renamed"
          ? "R"
          : s === "untracked"
            ? "?"
            : "M";

  const selectedMeta = useMemo(
    () => diff?.files.find((f) => f.path === selectedPath) ?? null,
    [diff, selectedPath],
  );
  const displayFile = activeFile ?? selectedMeta;

  return (
    <div
      className="flex flex-col h-full w-full overflow-hidden"
      style={{ backgroundColor: "var(--wb-bg)" }}
    >
      {/* Top review toolbar */}
      <div
        className="flex items-center justify-between px-3 py-2 border-b text-xs shrink-0 gap-2 flex-wrap"
        style={{
          backgroundColor: "var(--wb-surface)",
          borderColor: "var(--wb-border)",
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div
            className="inline-flex rounded-md border overflow-hidden text-[11px]"
            style={{ borderColor: "var(--wb-border)" }}
          >
            <button
              type="button"
              onClick={() => {
                setMode("working");
                void loadDiff("working");
              }}
              className="px-2.5 py-1 font-medium"
              style={{
                backgroundColor: mode === "working" ? "var(--wb-selection)" : "transparent",
                color: mode === "working" ? "var(--wb-fg)" : "var(--wb-fg-dim)",
              }}
            >
              Working Tree
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("branch");
                void loadDiff("branch");
              }}
              className="px-2.5 py-1 font-medium border-l"
              style={{
                borderColor: "var(--wb-border)",
                backgroundColor: mode === "branch" ? "var(--wb-selection)" : "transparent",
                color: mode === "branch" ? "var(--wb-fg)" : "var(--wb-fg-dim)",
              }}
            >
              Branch vs {diff?.base_branch ?? "main"}
            </button>
          </div>

          {diff?.branch && (
            <span
              className="inline-flex items-center gap-1 font-mono text-[11px]"
              style={{ color: "var(--wb-special)" }}
            >
              <GitBranch className="w-3 h-3" /> {diff.branch}
            </span>
          )}

          {diff && (
            <span className="font-mono text-[11px] tabular-nums">
              <span style={{ color: "var(--wb-fg-dim)" }}>{diff.files.length} files</span>{" "}
              <span style={{ color: "var(--wb-success)" }}>+{diff.total_insertions}</span>{" "}
              <span style={{ color: "var(--wb-error)" }}>-{diff.total_deletions}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {sentNotice && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium"
              style={{
                backgroundColor: "color-mix(in srgb, var(--wb-success) 18%, transparent)",
                color: "var(--wb-success)",
              }}
            >
              <Check className="w-3 h-3" /> {sentNotice}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadDiff(mode)}
            className="wb-hover inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px]"
            style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg-dim)" }}
          >
            <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Staged review comments tray */}
      {staged.length > 0 && (
        <div
          className="px-3 py-2 border-b space-y-2 shrink-0"
          style={{
            backgroundColor: "color-mix(in srgb, var(--wb-accent) 10%, var(--wb-surface))",
            borderColor: "var(--wb-accent)",
          }}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold" style={{ color: "var(--wb-accent)" }}>
              {staged.length} staged review {staged.length === 1 ? "comment" : "comments"}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void sendReview("todo")}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium"
                style={{
                  backgroundColor: "var(--wb-surface)",
                  borderColor: "var(--wb-border)",
                  color: "var(--wb-fg)",
                }}
              >
                <ListPlus className="w-3.5 h-3.5" /> Queue in TODO
              </button>
              <button
                type="button"
                onClick={() => void sendReview("prompt")}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold"
                style={{
                  backgroundColor: "var(--wb-accent)",
                  color: "var(--wb-on-accent)",
                }}
              >
                <Send className="w-3.5 h-3.5" /> Send to {session.label}
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
            {staged.map((c) => (
              <div
                key={c.id}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px]"
                style={{
                  backgroundColor: "var(--wb-bg)",
                  borderColor: "var(--wb-border)",
                }}
              >
                <span className="font-mono" style={{ color: "var(--wb-info)" }}>
                  {c.path}:{c.line_start}
                  {c.line_end ? `-${c.line_end}` : ""}
                </span>
                <span className="truncate max-w-[200px]" style={{ color: "var(--wb-fg-dim)" }}>
                  {c.comment}
                </span>
                <button
                  type="button"
                  onClick={() => setStaged((prev) => prev.filter((x) => x.id !== c.id))}
                  style={{ color: "var(--wb-error)" }}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Body: searchable file list + lazy single-file unified diff */}
      {error ? (
        <div className="p-6 text-xs" style={{ color: "var(--wb-error)" }}>
          Failed to read git diff: {error}
        </div>
      ) : loading && !diff ? (
        <div className="p-8 flex items-center justify-center gap-2 text-xs" style={{ color: "var(--wb-fg-dim)" }}>
          <WorkingSpinner size={13} title="Scanning git changes..." />
          <span>Scanning changed files...</span>
        </div>
      ) : !diff || diff.files.length === 0 ? (
        <div className="p-12 text-center text-xs space-y-1" style={{ color: "var(--wb-fg-dim)" }}>
          <div>
            No changes in {mode === "branch" ? `branch vs ${diff?.base_branch ?? "main"}` : "working tree"}.
          </div>
          <div className="text-[11px]" style={{ color: "var(--wb-fg-faint)" }}>
            Tip: Click any line in a diff (or Shift-click a range) to attach an inline review comment straight to{" "}
            {session.label}.
          </div>
        </div>
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* File sidebar with fast search */}
          <div
            className="w-[238px] shrink-0 border-r flex flex-col min-h-0"
            style={{
              backgroundColor: "var(--wb-surface)",
              borderColor: "var(--wb-border)",
            }}
          >
            <div className="p-1.5 border-b shrink-0" style={{ borderColor: "var(--wb-border)" }}>
              <div
                className="flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px]"
                style={{
                  backgroundColor: "var(--wb-bg)",
                  borderColor: "var(--wb-border)",
                }}
              >
                <Search className="w-3 h-3 shrink-0" style={{ color: "var(--wb-fg-faint)" }} />
                <input
                  value={fileQuery}
                  onChange={(e) => setFileQuery(e.target.value)}
                  placeholder={`Filter ${diff.files.length} files...`}
                  className="flex-1 bg-transparent outline-none text-[11px] min-w-0"
                  style={{ color: "var(--wb-fg)" }}
                />
                {fileQuery && (
                  <button
                    type="button"
                    onClick={() => setFileQuery("")}
                    style={{ color: "var(--wb-fg-faint)" }}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {filteredFiles.map((f) => {
                const active = selectedPath === f.path;
                const commentCount = staged.filter((c) => c.path === f.path).length;
                const dirPart = f.path.includes("/")
                  ? f.path.slice(0, f.path.lastIndexOf("/"))
                  : "";
                const basePart = f.path.split("/").pop() ?? f.path;

                return (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => selectFile(f)}
                    className={`${active ? "" : "wb-hover"} w-full flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-md text-left text-[11px]`}
                    style={{
                      backgroundColor: active ? "var(--wb-selection)" : "transparent",
                      color: active ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                    }}
                    title={f.path}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="font-mono font-bold text-[10px] w-3 shrink-0"
                        style={{ color: statusColor(f.status) }}
                      >
                        {statusBadge(f.status)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-mono leading-tight">{basePart}</div>
                        {dirPart && (
                          <div
                            className="truncate font-mono text-[9.5px] leading-tight"
                            style={{ color: "var(--wb-fg-faint)" }}
                          >
                            {dirPart}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 font-mono text-[10px] tabular-nums">
                      {commentCount > 0 && (
                        <span
                          className="px-1 rounded"
                          style={{
                            backgroundColor: "var(--wb-accent)",
                            color: "var(--wb-on-accent)",
                          }}
                        >
                          {commentCount}
                        </span>
                      )}
                      {f.binary ? (
                        <span style={{ color: "var(--wb-fg-faint)" }}>bin</span>
                      ) : (
                        <>
                          {f.insertions > 0 && (
                            <span style={{ color: "var(--wb-success)" }}>+{f.insertions}</span>
                          )}
                          {f.deletions > 0 && (
                            <span style={{ color: "var(--wb-error)" }}>-{f.deletions}</span>
                          )}
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
              {filteredFiles.length === 0 && (
                <div className="px-2 py-6 text-center text-[11px]" style={{ color: "var(--wb-fg-faint)" }}>
                  No files match &ldquo;{fileQuery}&rdquo;
                </div>
              )}
            </div>
          </div>

          {/* Active single-file diff viewport */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
            {displayFile ? (
              <>
                <div
                  className="flex items-center justify-between px-3 py-1.5 text-xs border-b shrink-0 gap-2"
                  style={{
                    backgroundColor: "var(--wb-surface)",
                    borderColor: "var(--wb-border)",
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <FileCode2
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: statusColor(displayFile.status) }}
                    />
                    <span className="font-mono font-medium truncate selectable">
                      {displayFile.path}
                    </span>
                    <span className="font-mono text-[11px] shrink-0 tabular-nums">
                      <span style={{ color: "var(--wb-success)" }}>+{displayFile.insertions}</span>{" "}
                      <span style={{ color: "var(--wb-error)" }}>-{displayFile.deletions}</span>
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[10.5px] font-mono mr-1" style={{ color: "var(--wb-fg-faint)" }}>
                      {currentIdx >= 0 ? `${currentIdx + 1}/${filteredFiles.length}` : ""}
                    </span>
                    <button
                      type="button"
                      disabled={currentIdx <= 0}
                      onClick={() => {
                        if (currentIdx > 0) selectFile(filteredFiles[currentIdx - 1]);
                      }}
                      className="wb-hover p-1 rounded border disabled:opacity-35"
                      style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg-dim)" }}
                      title="Previous file"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={currentIdx < 0 || currentIdx >= filteredFiles.length - 1}
                      onClick={() => {
                        if (currentIdx >= 0 && currentIdx < filteredFiles.length - 1) {
                          selectFile(filteredFiles[currentIdx + 1]);
                        }
                      }}
                      className="wb-hover p-1 rounded border disabled:opacity-35"
                      style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg-dim)" }}
                      title="Next file"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-auto font-mono text-[11px] leading-5">
                  {fileError ? (
                    <div className="p-6 font-sans text-xs" style={{ color: "var(--wb-error)" }}>
                      Failed to load diff for {displayFile.path}: {fileError}
                    </div>
                  ) : fileLoading ? (
                    <div
                      className="p-8 flex items-center justify-center gap-2 font-sans text-xs"
                      style={{ color: "var(--wb-fg-dim)" }}
                    >
                      <WorkingSpinner size={13} title="Loading file diff..." />
                      <span>Loading diff...</span>
                    </div>
                  ) : displayFile.binary ? (
                    <div className="p-8 text-center font-sans text-xs" style={{ color: "var(--wb-fg-dim)" }}>
                      Binary file changed ({displayFile.status}).
                    </div>
                  ) : displayFile.large && displayFile.hunks.length === 0 ? (
                    <div className="p-10 text-center font-sans space-y-2.5">
                      <div
                        className="inline-flex items-center gap-1.5 text-xs font-medium"
                        style={{ color: "var(--wb-warning)" }}
                      >
                        <AlertTriangle className="w-4 h-4" />
                        Large or generated diff hidden by default (+{displayFile.insertions} / -
                        {displayFile.deletions})
                      </div>
                      <div className="text-[11px]" style={{ color: "var(--wb-fg-faint)" }}>
                        Skipping auto-render keeps the editor fast on lockfiles and big diffs.
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void loadSingleFile(displayFile, mode, { bypassLargeGuard: true })
                        }
                        className="wb-btn px-3 py-1.5 rounded-lg border text-xs font-medium"
                        style={{
                          backgroundColor: "var(--wb-surface)",
                          borderColor: "var(--wb-border-strong)",
                          color: "var(--wb-fg)",
                        }}
                      >
                        Load first 1,200 lines
                      </button>
                    </div>
                  ) : displayFile.hunks.length === 0 ? (
                    <div className="p-8 text-center font-sans text-xs" style={{ color: "var(--wb-fg-dim)" }}>
                      Empty file or mode-only change.
                    </div>
                  ) : (
                    <>
                      <div
                        className="px-3 py-1 font-sans text-[10.5px] border-b"
                        style={{
                          color: "var(--wb-fg-faint)",
                          borderColor: "var(--wb-border)",
                        }}
                      >
                        Click any line (or Shift-click a range) to attach an inline review comment for{" "}
                        {session.label}.
                      </div>

                      {displayFile.hunks.map((hunk, hi) => (
                        <div key={hi}>
                          <div
                            className="px-3 py-0.5 text-[10px] border-y"
                            style={{
                              backgroundColor: "var(--wb-surface-2)",
                              borderColor: "var(--wb-border)",
                              color: "var(--wb-info)",
                            }}
                          >
                            {hunk.header}
                          </div>
                          {hunk.lines.map((line, li) => {
                            const ln = line.new_line ?? line.old_line;
                            const isAnchored =
                              commentAnchor &&
                              commentAnchor.path === displayFile.path &&
                              ln != null &&
                              ln === (commentAnchor.lineEnd ?? commentAnchor.lineStart);
                            const bg =
                              line.kind === "add"
                                ? "color-mix(in srgb, var(--wb-success) 13%, transparent)"
                                : line.kind === "del"
                                  ? "color-mix(in srgb, var(--wb-error) 13%, transparent)"
                                  : "transparent";
                            const gutterColor =
                              line.kind === "add"
                                ? "var(--wb-success)"
                                : line.kind === "del"
                                  ? "var(--wb-error)"
                                  : "var(--wb-fg-faint)";

                            return (
                              <div key={li}>
                                <div
                                  onClick={(e) => openInlineComposer(displayFile, line, e.shiftKey)}
                                  className="group flex hover:brightness-110 cursor-pointer selectable"
                                  style={{ backgroundColor: bg }}
                                >
                                  <span
                                    className="w-10 text-right pr-2 select-none shrink-0 opacity-55"
                                    style={{ color: "var(--wb-fg-faint)" }}
                                  >
                                    {line.old_line ?? ""}
                                  </span>
                                  <span
                                    className="w-10 text-right pr-2 select-none shrink-0 opacity-75"
                                    style={{ color: "var(--wb-fg-faint)" }}
                                  >
                                    {line.new_line ?? ""}
                                  </span>
                                  <span
                                    className="w-5 text-center select-none shrink-0 font-bold"
                                    style={{ color: gutterColor }}
                                  >
                                    {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                                  </span>
                                  <span className="flex-1 whitespace-pre pr-6">{line.text}</span>
                                  <span
                                    className="opacity-0 group-hover:opacity-100 pr-2 select-none shrink-0"
                                    style={{ color: "var(--wb-accent)" }}
                                    title="Add inline review comment"
                                  >
                                    <MessageSquarePlus className="w-3.5 h-3.5 inline" />
                                  </span>
                                </div>

                                {isAnchored && commentAnchor && (
                                  <form
                                    onSubmit={addStagedComment}
                                    className="p-2.5 border-y space-y-2 font-sans"
                                    style={{
                                      backgroundColor: "var(--wb-surface)",
                                      borderColor: "var(--wb-accent)",
                                    }}
                                  >
                                    <div className="flex items-center justify-between text-[11px]">
                                      <span
                                        className="font-mono font-semibold"
                                        style={{ color: "var(--wb-accent)" }}
                                      >
                                        Comment on {commentAnchor.path}:{commentAnchor.lineStart}
                                        {commentAnchor.lineEnd ? `-${commentAnchor.lineEnd}` : ""}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setCommentAnchor(null)}
                                        style={{ color: "var(--wb-fg-dim)" }}
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                    <textarea
                                      value={commentDraft}
                                      onChange={(e) => setCommentDraft(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                                          addStagedComment(e);
                                        } else if (e.key === "Escape") {
                                          setCommentAnchor(null);
                                        }
                                      }}
                                      rows={2}
                                      placeholder="Describe what should change here... (⌘/Ctrl+Enter to stage)"
                                      className="w-full rounded border px-2.5 py-1.5 text-xs outline-none resize-none"
                                      style={{
                                        backgroundColor: "var(--wb-bg)",
                                        borderColor: "var(--wb-border)",
                                        color: "var(--wb-fg)",
                                      }}
                                      autoFocus
                                    />
                                    <div className="flex justify-end gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setCommentAnchor(null)}
                                        className="px-2.5 py-1 rounded border text-[11px]"
                                        style={{
                                          borderColor: "var(--wb-border)",
                                          color: "var(--wb-fg-dim)",
                                        }}
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="submit"
                                        disabled={!commentDraft.trim()}
                                        className="px-2.5 py-1 rounded text-[11px] font-semibold disabled:opacity-40"
                                        style={{
                                          backgroundColor: "var(--wb-accent)",
                                          color: "var(--wb-on-accent)",
                                        }}
                                      >
                                        Stage Comment
                                      </button>
                                    </div>
                                  </form>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ))}

                      {displayFile.truncated && (
                        <div
                          className="p-4 text-center font-sans border-t space-y-2"
                          style={{
                            backgroundColor: "var(--wb-surface)",
                            borderColor: "var(--wb-border)",
                          }}
                        >
                          <div className="text-xs" style={{ color: "var(--wb-fg-dim)" }}>
                            Showing first 1,200 diff lines
                            {displayFile.total_lines
                              ? ` of ${displayFile.total_lines.toLocaleString()}`
                              : ""}
                            .
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void loadSingleFile(displayFile, mode, { forceFull: true })
                            }
                            className="wb-btn px-3 py-1 rounded-lg border text-xs font-medium"
                            style={{
                              backgroundColor: "var(--wb-bg)",
                              borderColor: "var(--wb-border-strong)",
                              color: "var(--wb-fg)",
                            }}
                          >
                            Load full diff
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="p-8 text-center text-xs" style={{ color: "var(--wb-fg-faint)" }}>
                Select a file on the left to inspect its diff.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
