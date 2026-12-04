import { useEffect, useMemo, useRef, useState } from "react";
import {
  Send,
  Copy,
  Check,
  ChevronRight,
  ChevronDown,
  Wrench,
  ShieldAlert,
  RefreshCw,
  Image as ImageIcon,
  Film,
  Paperclip,
  File as FileIcon,
  X,
} from "lucide-react";
import type { SessionDto, SessionThreadResponse, ThreadMessage } from "../types";
import { daemon, isTauriEnv } from "../lib/daemon";
import {
  basename,
  isImagePath,
  saveBlobAsTempImage,
  shellEscapePath,
} from "../lib/files";

async function openExternal(url: string) {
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
}

function CopyCodeButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(code).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        });
      }}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] hover:opacity-80"
      style={{ backgroundColor: "var(--wb-surface-2)", color: "var(--wb-fg-dim)" }}
    >
      {copied ? (
        <>
          <Check className="w-3 h-3" style={{ color: "var(--wb-success)" }} /> Copied
        </>
      ) : (
        <>
          <Copy className="w-3 h-3" /> Copy
        </>
      )}
    </button>
  );
}

function renderInline(text: string): React.ReactNode[] {
  // Parse inline code (`...`), bold (**...**), and links ([label](url) or raw https://...).
  const tokens: React.ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)]+\)|https?:\/\/[^\s)<>]+)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) {
      tokens.push(text.slice(last, match.index));
    }
    const raw = match[0];
    if (raw.startsWith("`") && raw.endsWith("`")) {
      tokens.push(
        <code
          key={key++}
          className="px-1 py-0.5 rounded font-mono text-[11px]"
          style={{ backgroundColor: "var(--wb-surface-2)", color: "var(--wb-active)" }}
        >
          {raw.slice(1, -1)}
        </code>,
      );
    } else if (raw.startsWith("**") && raw.endsWith("**")) {
      tokens.push(
        <strong key={key++} className="font-semibold">
          {raw.slice(2, -2)}
        </strong>,
      );
    } else if (raw.startsWith("[")) {
      const m = raw.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (m) {
        const [, label, href] = m;
        tokens.push(
          <button
            key={key++}
            type="button"
            onClick={() => void openExternal(href)}
            className="underline hover:opacity-80 inline text-left"
            style={{ color: "var(--wb-accent)" }}
          >
            {label}
          </button>,
        );
      } else {
        tokens.push(raw);
      }
    } else {
      tokens.push(
        <button
          key={key++}
          type="button"
          onClick={() => void openExternal(raw)}
          className="underline hover:opacity-80 inline break-all text-left"
          style={{ color: "var(--wb-accent)" }}
        >
          {raw}
        </button>,
      );
    }
    last = match.index + raw.length;
  }
  if (last < text.length) {
    tokens.push(text.slice(last));
  }
  return tokens;
}

function MarkdownBlock({ content }: { content: string }) {
  // Split into fenced code blocks and markdown prose segments.
  const segments = useMemo(() => {
    const out: Array<{ type: "code"; lang: string; code: string } | { type: "prose"; text: string }> =
      [];
    const lines = content.split("\n");
    let i = 0;
    let prose: string[] = [];

    const flushProse = () => {
      if (prose.length > 0) {
        out.push({ type: "prose", text: prose.join("\n") });
        prose = [];
      }
    };

    while (i < lines.length) {
      const line = lines[i];
      if (line.trimStart().startsWith("```")) {
        flushProse();
        const lang = line.trim().slice(3).trim();
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
          codeLines.push(lines[i]);
          i++;
        }
        out.push({ type: "code", lang, code: codeLines.join("\n") });
        i++; // skip closing fence
      } else {
        prose.push(line);
        i++;
      }
    }
    flushProse();
    return out;
  }, [content]);

  return (
    <div className="space-y-2 text-xs leading-relaxed selectable">
      {segments.map((seg, idx) => {
        if (seg.type === "code") {
          return (
            <div
              key={idx}
              className="rounded-lg border overflow-hidden my-1.5"
              style={{
                backgroundColor: "var(--wb-bg)",
                borderColor: "var(--wb-border)",
              }}
            >
              <div
                className="flex items-center justify-between px-2.5 py-1 border-b text-[10px]"
                style={{
                  backgroundColor: "var(--wb-surface)",
                  borderColor: "var(--wb-border)",
                  color: "var(--wb-fg-dim)",
                }}
              >
                <span className="font-mono uppercase">{seg.lang || "code"}</span>
                <CopyCodeButton code={seg.code} />
              </div>
              <pre className="p-2.5 overflow-x-auto font-mono text-[11px] leading-relaxed m-0">
                <code>{seg.code}</code>
              </pre>
            </div>
          );
        }

        return (
          <div key={idx} className="space-y-1">
            {seg.text.split("\n").map((line, li) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={li} className="h-1.5" />;
              if (trimmed.startsWith("### ")) {
                return (
                  <h4 key={li} className="text-xs font-bold pt-1" style={{ color: "var(--wb-info)" }}>
                    {renderInline(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith("## ")) {
                return (
                  <h3 key={li} className="text-[13px] font-bold pt-1.5" style={{ color: "var(--wb-info)" }}>
                    {renderInline(trimmed.slice(3))}
                  </h3>
                );
              }
              if (trimmed.startsWith("# ")) {
                return (
                  <h2 key={li} className="text-sm font-bold pt-1.5" style={{ color: "var(--wb-accent)" }}>
                    {renderInline(trimmed.slice(2))}
                  </h2>
                );
              }
              if (/^[-*]\s+/.test(trimmed)) {
                return (
                  <div key={li} className="flex gap-2 pl-2">
                    <span style={{ color: "var(--wb-accent)" }}>•</span>
                    <span className="flex-1">{renderInline(trimmed.replace(/^[-*]\s+/, ""))}</span>
                  </div>
                );
              }
              return (
                <p key={li} className="m-0 whitespace-pre-wrap break-words">
                  {renderInline(line)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function ToolGroup({ items }: { items: ThreadMessage[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div
      className="rounded-md border text-[11px] overflow-hidden"
      style={{
        backgroundColor: "var(--wb-surface)",
        borderColor: "var(--wb-border)",
      }}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left hover:opacity-90"
        style={{ color: "var(--wb-fg-dim)" }}
      >
        {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        <Wrench className="w-3 h-3" style={{ color: "var(--wb-special)" }} />
        <span className="font-medium">
          {items.length} tool {items.length === 1 ? "call" : "calls"}
        </span>
        {!expanded && (
          <span className="font-mono text-[10px] truncate opacity-70">
            · {items[items.length - 1]?.text}
          </span>
        )}
      </button>
      {expanded && (
        <div
          className="px-3 py-2 border-t space-y-1 font-mono text-[11px] selectable"
          style={{
            backgroundColor: "var(--wb-bg)",
            borderColor: "var(--wb-border)",
            color: "var(--wb-fg-dim)",
          }}
        >
          {items.map((t, i) => (
            <div key={i} className="whitespace-pre-wrap break-all">
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface RichThreadViewProps {
  session: SessionDto;
  droppedPaths?: string[];
  onConsumeDroppedPaths?: () => void;
}

export function RichThreadView({
  session,
  droppedPaths,
  onConsumeDroppedPaths,
}: RichThreadViewProps) {
  const [data, setData] = useState<SessionThreadResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const stickBottomRef = useRef(true);

  useEffect(() => {
    if (droppedPaths && droppedPaths.length > 0) {
      setAttachments((prev) => {
        const next = [...prev];
        for (const p of droppedPaths) {
          if (!next.includes(p)) next.push(p);
        }
        return next;
      });
      onConsumeDroppedPaths?.();
      composerRef.current?.focus();
    }
  }, [droppedPaths, onConsumeDroppedPaths]);

  const handlePickFiles = async () => {
    if (!isTauriEnv()) return;
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({
        multiple: true,
        directory: false,
        title: `Attach screenshots or files for ${session.label}`,
      });
      const paths = Array.isArray(picked)
        ? picked
        : typeof picked === "string"
          ? [picked]
          : [];
      if (paths.length > 0) {
        setAttachments((prev) => {
          const next = [...prev];
          for (const p of paths) {
            if (!next.includes(p)) next.push(p);
          }
          return next;
        });
        composerRef.current?.focus();
      }
    } catch {
      // ignore cancelled dialog
    }
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imgItem = items.find((item) => item.type.startsWith("image/"));
    if (!imgItem) return;
    const file = imgItem.getAsFile();
    if (!file) return;
    e.preventDefault();
    void saveBlobAsTempImage(file).then((savedPath) => {
      if (savedPath) {
        setAttachments((prev) => (prev.includes(savedPath) ? prev : [...prev, savedPath]));
      }
    });
  };

  const fetchThread = async () => {
    try {
      const res = await daemon.cmd<SessionThreadResponse>("session.thread", {
        session_id: session.id,
      });
      setData(res);
    } catch {
      // keep existing view on transient errors
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    setData(null);
    void fetchThread();
    const timer = window.setInterval(() => void fetchThread(), 1500);
    return () => window.clearInterval(timer);
  }, [session.id]);

  // Group consecutive tool messages into collapsible blocks.
  const grouped = useMemo(() => {
    const out: Array<
      { kind: "msg"; msg: ThreadMessage } | { kind: "tools"; items: ThreadMessage[] }
    > = [];
    for (const msg of data?.messages ?? []) {
      if (msg.role === "tool") {
        const last = out[out.length - 1];
        if (last && last.kind === "tools") {
          last.items.push(msg);
        } else {
          out.push({ kind: "tools", items: [msg] });
        }
      } else {
        out.push({ kind: "msg", msg });
      }
    }
    return out;
  }, [data?.messages]);

  useEffect(() => {
    if (stickBottomRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [grouped.length, data?.media.length, data?.prompt?.id]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if ((!text && attachments.length === 0) || sending) return;
    const attachedStr = attachments.map(shellEscapePath).join(" ");
    const payload = [attachedStr, text].filter(Boolean).join("\n");
    setSending(true);
    setDraft("");
    setAttachments([]);
    try {
      await daemon.cmd("session.submit_prompt", {
        session_id: session.id,
        text: payload,
      });
      stickBottomRef.current = true;
      window.setTimeout(() => void fetchThread(), 400);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-full w-full overflow-hidden" style={{ backgroundColor: "var(--wb-bg)" }}>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-5 py-4 space-y-3"
      >
        {loading && !data ? (
          <div className="py-12 text-center text-xs" style={{ color: "var(--wb-fg-dim)" }}>
            Loading rich conversation thread...
          </div>
        ) : data?.source === "terminal" && grouped.length === 0 ? (
          <div className="space-y-2">
            <div className="text-xs" style={{ color: "var(--wb-fg-dim)" }}>
              Structured journal unavailable for {session.display_name} — showing live terminal snapshot:
            </div>
            <pre
              className="p-3 rounded-lg border font-mono text-[11px] whitespace-pre-wrap selectable"
              style={{
                backgroundColor: "var(--wb-surface)",
                borderColor: "var(--wb-border)",
              }}
            >
              {data.tail.join("\n") || "(empty)"}
            </pre>
          </div>
        ) : grouped.length === 0 ? (
          <div className="py-16 text-center text-xs" style={{ color: "var(--wb-fg-dim)" }}>
            No turns journaled yet. Send a message below or switch to Terminal view.
          </div>
        ) : (
          grouped.map((entry, idx) => {
            if (entry.kind === "tools") {
              return <ToolGroup key={idx} items={entry.items} />;
            }
            const isUser = entry.msg.role === "you";
            return (
              <div
                key={idx}
                className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
              >
                <div
                  className="max-w-[92%] rounded-xl px-3.5 py-2.5 border space-y-1"
                  style={{
                    backgroundColor: isUser
                      ? "color-mix(in srgb, var(--wb-accent) 14%, var(--wb-surface))"
                      : "var(--wb-surface)",
                    borderColor: isUser ? "var(--wb-accent)" : "var(--wb-border)",
                  }}
                >
                  <div className="flex items-center justify-between gap-3 text-[10px]">
                    <span
                      className="font-semibold uppercase tracking-wide"
                      style={{ color: isUser ? "var(--wb-accent)" : "var(--wb-fg-dim)" }}
                    >
                      {isUser ? "You" : session.label}
                    </span>
                    {entry.msg.at && (
                      <span style={{ color: "var(--wb-fg-faint)" }}>
                        {new Date(entry.msg.at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    )}
                  </div>
                  <MarkdownBlock content={entry.msg.text} />
                </div>
              </div>
            );
          })
        )}

        {/* Inline media artifacts presented by this agent (`workbench preview`) */}
        {data && data.media.length > 0 && (
          <div className="space-y-2 pt-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--wb-fg-faint)" }}>
              Presented Media ({data.media.length})
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {data.media.map((m) => (
                <div
                  key={m.id}
                  className="rounded-lg border overflow-hidden"
                  style={{
                    backgroundColor: "var(--wb-surface)",
                    borderColor: "var(--wb-border)",
                  }}
                >
                  <div
                    className="flex items-center gap-1.5 px-2.5 py-1.5 border-b text-[11px]"
                    style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg-dim)" }}
                  >
                    {m.kind === "video" ? (
                      <Film className="w-3.5 h-3.5" style={{ color: "var(--wb-info)" }} />
                    ) : (
                      <ImageIcon className="w-3.5 h-3.5" style={{ color: "var(--wb-accent)" }} />
                    )}
                    <span className="truncate font-medium">{m.name}</span>
                  </div>
                  <div className="p-2 flex items-center justify-center bg-black/20">
                    {m.kind === "video" ? (
                      <video
                        src={daemon.mediaUrl(m.url)}
                        poster={m.poster_url ? daemon.mediaUrl(m.poster_url) : undefined}
                        controls
                        className="max-h-64 max-w-full rounded"
                      />
                    ) : (
                      <img
                        src={daemon.mediaUrl(m.url)}
                        alt={m.name}
                        className="max-h-64 max-w-full object-contain rounded"
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Blocked prompt quick-answer bar */}
      {data?.prompt && (
        <div
          className="px-4 py-2.5 border-t space-y-2 shrink-0"
          style={{
            backgroundColor: "color-mix(in srgb, var(--wb-warning) 14%, var(--wb-surface))",
            borderColor: "var(--wb-warning)",
          }}
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: "var(--wb-warning)" }}>
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>{data.prompt.question}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {data.prompt.options.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() =>
                  void daemon
                    .cmd("session.answer_prompt", { session_id: session.id, key: opt.key })
                    .then(() => window.setTimeout(() => void fetchThread(), 350))
                }
                className="px-2.5 py-1 rounded text-xs font-medium border hover:opacity-90"
                style={{
                  backgroundColor: "var(--wb-surface)",
                  borderColor: "var(--wb-warning)",
                  color: "var(--wb-fg)",
                }}
              >
                [{opt.key}] {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Composer bar */}
      <form
        onSubmit={(e) => void handleSend(e)}
        className="flex flex-col gap-2 px-4 py-2.5 border-t shrink-0"
        style={{
          backgroundColor: "var(--wb-surface)",
          borderColor: "var(--wb-border)",
        }}
      >
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {attachments.map((filePath) => (
              <div
                key={filePath}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] max-w-[260px]"
                style={{
                  backgroundColor: "var(--wb-bg)",
                  borderColor: "var(--wb-border-strong)",
                  color: "var(--wb-fg)",
                }}
                title={filePath}
              >
                {isImagePath(filePath) ? (
                  <ImageIcon className="w-3 h-3 shrink-0" style={{ color: "var(--wb-accent)" }} />
                ) : (
                  <FileIcon className="w-3 h-3 shrink-0" style={{ color: "var(--wb-fg-dim)" }} />
                )}
                <span className="truncate font-mono text-[10.5px]">{basename(filePath)}</span>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((p) => p !== filePath))
                  }
                  className="p-0.5 rounded hover:opacity-80 shrink-0"
                  style={{ color: "var(--wb-fg-dim)" }}
                  title="Remove attachment"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          {isTauriEnv() && (
            <button
              type="button"
              onClick={() => void handlePickFiles()}
              className="wb-btn p-2 rounded-lg border shrink-0"
              style={{
                backgroundColor: "var(--wb-bg)",
                borderColor: "var(--wb-border)",
                color: "var(--wb-fg-dim)",
              }}
              title="Attach screenshot or file (or drag & drop / paste image)"
            >
              <Paperclip className="w-3.5 h-3.5" />
            </button>
          )}
          <textarea
            ref={composerRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={handleComposerPaste}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            rows={2}
            placeholder={`Message ${session.label}... (drop or paste screenshots, Enter to send)`}
            className="wb-input flex-1 resize-none rounded-lg border px-3 py-2 text-xs outline-none leading-relaxed"
            style={{
              backgroundColor: "var(--wb-bg)",
              borderColor: "var(--wb-border)",
              color: "var(--wb-fg)",
            }}
          />
          <div className="flex flex-col gap-1 shrink-0">
            <button
              type="submit"
              disabled={(!draft.trim() && attachments.length === 0) || sending}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40"
              style={{
                backgroundColor: "var(--wb-accent)",
                color: "var(--wb-on-accent)",
              }}
            >
              <Send className="w-3.5 h-3.5" /> Send
            </button>
            <button
              type="button"
              onClick={() => void fetchThread()}
              className="wb-hover inline-flex items-center justify-center gap-1 px-2 py-1 rounded text-[10px]"
              style={{ color: "var(--wb-fg-dim)" }}
              title="Refresh thread now"
            >
              <RefreshCw className="w-3 h-3" /> Sync
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
