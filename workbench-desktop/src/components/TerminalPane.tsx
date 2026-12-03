import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import {
  Search,
  X,
  ChevronUp,
  ChevronDown,
  History,
  RotateCcw,
  Square,
  Pin,
  PinOff,
  GitBranch,
  Copy,
  Check,
} from "lucide-react";
import type { SessionDto, ThemePaletteDto } from "../types";
import { daemon, isTauriEnv } from "../lib/daemon";

const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const isWindows =
  typeof navigator !== "undefined" && /Win/.test(navigator.platform);

function shellEscapePath(path: string): string {
  if (/^[a-zA-Z0-9._/@:+-]+$/.test(path)) return path;
  return `'${path.replace(/'/g, "'\\''")}'`;
}

function buildXtermTheme(t: ThemePaletteDto) {
  return {
    background: t.bg,
    foreground: t.fg,
    cursor: t.accent,
    cursorAccent: t.bg,
    selectionBackground: t.selection_bg,
    selectionInactiveBackground: t.selection_bg,
    black: t.is_dark ? "#1e222a" : "#24292e",
    red: t.error,
    green: t.success,
    yellow: t.warning,
    blue: t.info,
    magenta: t.special,
    cyan: t.active,
    white: t.fg,
    brightBlack: t.fg_faint,
    brightRed: t.danger,
    brightGreen: t.success,
    brightYellow: t.command,
    brightBlue: t.accent,
    brightMagenta: t.special,
    brightCyan: t.active,
    brightWhite: t.fg,
  };
}

async function openExternalUrl(url: string) {
  if (isTauriEnv()) {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
      return;
    } catch {
      // fallback below
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

interface TerminalPaneProps {
  session: SessionDto;
  theme: ThemePaletteDto;
  focused: boolean;
  pinned?: boolean;
  onFocus: () => void;
  onPinToggle?: () => void;
}

export function TerminalPane({
  session,
  theme,
  focused,
  pinned = false,
  onFocus,
  onPinToggle,
}: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const sessionIdRef = useRef(session.id);
  sessionIdRef.current = session.id;

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [copiedNotice, setCopiedNotice] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLines, setHistoryLines] = useState<string[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const flashCopied = () => {
    setCopiedNotice(true);
    window.setTimeout(() => setCopiedNotice(false), 1200);
  };

  // Mount xterm.js instance once per session ID.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      fontFamily:
        '"JetBrains Mono", "SF Mono", "Fira Code", Menlo, Monaco, "Cascadia Mono", Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.25,
      scrollback: 12000,
      cursorBlink: true,
      allowProposedApi: true,
      macOptionIsMeta: true,
      smoothScrollDuration: 90,
      theme: buildXtermTheme(theme),
    });

    const fit = new FitAddon();
    const search = new SearchAddon();
    const unicode11 = new Unicode11Addon();
    const webLinks = new WebLinksAddon((_event, uri) => {
      void openExternalUrl(uri);
    });

    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(unicode11);
    term.loadAddon(webLinks);
    term.unicode.activeVersion = "11";

    term.open(el);

    // Enable GPU-accelerated WebGL rendering with automatic DOM/canvas fallback.
    let webgl: WebglAddon | null = null;
    try {
      webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        webgl?.dispose();
        webgl = null;
      });
      term.loadAddon(webgl);
    } catch {
      webgl = null;
    }

    termRef.current = term;
    fitRef.current = fit;
    searchRef.current = search;

    // Timestamp guard prevents double-paste if both keydown and native Edit->Paste fire.
    let lastPasteMs = 0;
    const doBracketedPaste = (text: string) => {
      if (!text) return;
      const now = Date.now();
      if (now - lastPasteMs < 60) return;
      lastPasteMs = now;
      void daemon.pastePty(sessionIdRef.current, text);
    };

    const onDomCopy = (ev: ClipboardEvent) => {
      const sel = term.getSelection();
      if (sel && ev.clipboardData) {
        ev.preventDefault();
        ev.clipboardData.setData("text/plain", sel);
        flashCopied();
      }
    };

    const onDomPaste = (ev: ClipboardEvent) => {
      const text = ev.clipboardData?.getData("text/plain");
      if (text) {
        ev.preventDefault();
        ev.stopPropagation();
        doBracketedPaste(text);
      }
    };

    el.addEventListener("copy", onDomCopy, true);
    el.addEventListener("paste", onDomPaste, true);

    // Native cross-platform key handling:
    // - macOS: Cmd+C copies, Cmd+V pastes, Cmd+A selects all, Ctrl+C sends SIGINT.
    // - Windows/Linux: Ctrl+Shift+C (or Ctrl+C with selection) copies, Ctrl+Shift+V (and Ctrl+V on Win) pastes.
    // - Shift+Enter sends ESC+CR for multi-line prompt input in Claude/Codex.
    // - Cmd/Ctrl+F opens in-terminal search; Cmd+K clears viewport; app chords bubble out.
    term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
      if (ev.type !== "keydown") return true;

      const meta = ev.metaKey;
      const ctrl = ev.ctrlKey;
      const shift = ev.shiftKey;
      const key = ev.key.toLowerCase();

      // App-level global shortcuts — let window handler process them.
      if ((isMac ? meta : ctrl) && (key === "p" || key === "b" || key === "\\" || key === ",")) {
        return false;
      }
      if ((isMac ? meta : ctrl) && /^[1-9]$/.test(key)) {
        return false;
      }

      // Select all (Cmd+A on macOS)
      if (isMac && meta && !ctrl && !shift && key === "a") {
        ev.preventDefault();
        term.selectAll();
        return false;
      }

      // Copy
      if (
        (isMac && meta && !ctrl && !shift && key === "c") ||
        (!isMac && ctrl && shift && key === "c") ||
        (!isMac && ctrl && !shift && key === "c" && term.hasSelection())
      ) {
        const sel = term.getSelection();
        if (sel) {
          ev.preventDefault();
          void navigator.clipboard.writeText(sel).then(flashCopied).catch(() => {});
        }
        return false;
      }

      // Paste (bracketed paste through daemon)
      if (
        (isMac && meta && !ctrl && !shift && key === "v") ||
        (!isMac && ctrl && shift && key === "v") ||
        (isWindows && ctrl && !shift && !ev.altKey && key === "v")
      ) {
        ev.preventDefault();
        void navigator.clipboard
          .readText()
          .then(doBracketedPaste)
          .catch(() => {});
        return false;
      }

      // In-terminal search
      if ((isMac ? meta : ctrl) && key === "f") {
        setSearchOpen(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 0);
        return false;
      }

      // Clear scrollback (Cmd+K on macOS)
      if (isMac && meta && !shift && key === "k") {
        term.clear();
        return false;
      }

      // Shift+Enter -> newline in Claude Code / Codex composers
      if (ev.key === "Enter" && shift && !ctrl && !meta) {
        daemon.sendPtyInput(sessionIdRef.current, "\x1b\r");
        return false;
      }

      // macOS line editing shortcuts
      if (isMac && meta && !ctrl) {
        if (ev.key === "Backspace") {
          daemon.sendPtyInput(sessionIdRef.current, "\x15");
          return false;
        }
        if (ev.key === "ArrowLeft") {
          daemon.sendPtyInput(sessionIdRef.current, "\x01");
          return false;
        }
        if (ev.key === "ArrowRight") {
          daemon.sendPtyInput(sessionIdRef.current, "\x05");
          return false;
        }
      }

      return true;
    });

    const dataDisp = term.onData((data) => {
      daemon.sendPtyInput(sessionIdRef.current, data);
    });

    const binaryDisp = term.onBinary((data) => {
      const bytes = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) {
        bytes[i] = data.charCodeAt(i) & 0xff;
      }
      daemon.sendPtyInput(sessionIdRef.current, bytes);
    });

    // Subscribe to daemon binary PTY stream (replay + live).
    const unsubPty = daemon.subscribePty(session.id, (bytes, isReplay) => {
      if (isReplay) {
        term.reset();
      }
      term.write(bytes);
    });

    // Fit & report exact PTY dimensions on mount and container resize.
    let resizeTimer: number | null = null;
    const syncSize = () => {
      try {
        fit.fit();
        if (term.rows > 1 && term.cols > 5) {
          daemon.resizePty(sessionIdRef.current, term.rows, term.cols);
        }
      } catch {
        // container hidden / zero-sized
      }
    };

    const raf = window.requestAnimationFrame(syncSize);
    const ro = new ResizeObserver(() => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(syncSize, 40);
    });
    ro.observe(el);

    return () => {
      window.cancelAnimationFrame(raf);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      ro.disconnect();
      el.removeEventListener("copy", onDomCopy, true);
      el.removeEventListener("paste", onDomPaste, true);
      unsubPty();
      dataDisp.dispose();
      binaryDisp.dispose();
      webgl?.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
  }, [session.id]);

  // Live theme sync without tearing down the terminal.
  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = buildXtermTheme(theme);
    }
  }, [theme]);

  // Auto-focus xterm when this pane becomes focused.
  useEffect(() => {
    if (focused && !searchOpen && !historyOpen) {
      termRef.current?.focus();
    }
  }, [focused, searchOpen, historyOpen]);

  const loadHistory = async () => {
    if (historyOpen) {
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const res = await daemon.cmd<{ source: string; lines: string[] }>(
        "session.history",
        { session_id: session.id, cols: termRef.current?.cols ?? 100 },
      );
      setHistoryLines(res.lines);
    } catch {
      setHistoryLines([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      const paths = files
        .map((f) => (f as File & { path?: string }).path || f.name)
        .filter(Boolean)
        .map(shellEscapePath)
        .join(" ");
      if (paths) {
        void daemon.pastePty(session.id, paths + " ");
      }
      return;
    }
    const text = e.dataTransfer.getData("text/plain");
    if (text) {
      void daemon.pastePty(session.id, text);
    }
  };

  const statusColor =
    session.activity === "blocked"
      ? "var(--wb-warning)"
      : session.activity === "working"
        ? "var(--wb-success)"
        : session.status === "errored"
          ? "var(--wb-error)"
          : "var(--wb-fg-faint)";

  return (
    <div
      className="flex flex-col h-full w-full overflow-hidden rounded-lg border transition-colors relative"
      style={{
        backgroundColor: "var(--wb-bg)",
        borderColor: dragOver
          ? "var(--wb-accent)"
          : focused
            ? "var(--wb-border-focused)"
            : "var(--wb-border)",
      }}
      onMouseDown={onFocus}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      {/* Pane header */}
      <div
        className="flex items-center justify-between px-3 py-1.5 border-b text-xs shrink-0 gap-2"
        style={{
          backgroundColor: "var(--wb-surface)",
          borderColor: "var(--wb-border)",
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: statusColor }}
          />
          <span className="font-medium truncate" style={{ color: "var(--wb-fg)" }}>
            {session.label}
          </span>
          <span className="font-mono text-[11px]" style={{ color: "var(--wb-fg-faint)" }}>
            {session.short_id}
          </span>
          {session.model && (
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-medium"
              style={{
                backgroundColor: "var(--wb-surface-2)",
                color: "var(--wb-fg-dim)",
              }}
            >
              {session.model}
              {session.api_key ? " · API" : ""}
            </span>
          )}
          {session.skip_permissions && (
            <span
              className="text-[11px]"
              title="Skip permissions enabled"
              style={{ color: "var(--wb-danger)" }}
            >
              ⚡
            </span>
          )}
          {session.worktree_branch && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono truncate max-w-[160px]"
              style={{
                backgroundColor: "var(--wb-surface-2)",
                color: "var(--wb-special)",
              }}
              title={session.worktree_path ?? session.worktree_branch}
            >
              <GitBranch className="w-3 h-3 shrink-0" />
              {session.worktree_branch}
            </span>
          )}
          {session.activity === "blocked" && (
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-semibold truncate max-w-[240px]"
              style={{
                backgroundColor: "color-mix(in srgb, var(--wb-warning) 20%, transparent)",
                color: "var(--wb-warning)",
              }}
              title={session.blocked_reason ?? "Waiting for input"}
            >
              ! {session.blocked_reason || "Needs input"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {copiedNotice && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium"
              style={{
                backgroundColor: "color-mix(in srgb, var(--wb-success) 20%, transparent)",
                color: "var(--wb-success)",
              }}
            >
              <Check className="w-3 h-3" /> Copied
            </span>
          )}
          <span className="text-[11px] mr-1" style={{ color: "var(--wb-fg-faint)" }}>
            {session.duration}
            {session.memory_mb != null ? ` · ${session.memory_mb}MB` : ""}
          </span>

          <button
            type="button"
            onClick={() => {
              const sel = termRef.current?.getSelection();
              if (sel) {
                void navigator.clipboard.writeText(sel).then(flashCopied);
              }
            }}
            className="p-1 rounded hover:opacity-80"
            style={{ color: "var(--wb-fg-dim)" }}
            title={`Copy selection (${isMac ? "⌘C" : "Ctrl+Shift+C"})`}
          >
            <Copy className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              window.setTimeout(() => searchInputRef.current?.focus(), 0);
            }}
            className="p-1 rounded hover:opacity-80"
            style={{
              color: searchOpen ? "var(--wb-accent)" : "var(--wb-fg-dim)",
            }}
            title={`Search (${isMac ? "⌘F" : "Ctrl+F"})`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          {session.is_agent && (
            <button
              type="button"
              onClick={() => void loadHistory()}
              className="p-1 rounded hover:opacity-80"
              style={{
                color: historyOpen ? "var(--wb-accent)" : "var(--wb-fg-dim)",
              }}
              title="Structured conversation history"
            >
              <History className="w-3.5 h-3.5" />
            </button>
          )}

          {onPinToggle && (
            <button
              type="button"
              onClick={onPinToggle}
              className="p-1 rounded hover:opacity-80"
              style={{ color: pinned ? "var(--wb-special)" : "var(--wb-fg-dim)" }}
              title={pinned ? "Unpin split pane" : "Pin to split view"}
            >
              {pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
            </button>
          )}

          {session.status === "running" ? (
            <button
              type="button"
              onClick={() => void daemon.cmd("session.stop", { session_id: session.id })}
              className="p-1 rounded hover:opacity-80"
              style={{ color: "var(--wb-fg-dim)" }}
              title="Interrupt (Ctrl+C)"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void daemon.cmd("session.restart", { session_id: session.id })}
              className="p-1 rounded hover:opacity-80"
              style={{ color: "var(--wb-success)" }}
              title="Restart / resume session"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* In-terminal search bar */}
      {searchOpen && (
        <div
          className="flex items-center gap-1.5 px-2.5 py-1 border-b text-xs shrink-0"
          style={{
            backgroundColor: "var(--wb-surface-2)",
            borderColor: "var(--wb-border)",
          }}
        >
          <Search className="w-3.5 h-3.5" style={{ color: "var(--wb-fg-dim)" }} />
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => {
              const q = e.target.value;
              setSearchQuery(q);
              if (q) searchRef.current?.findNext(q);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                if (e.shiftKey) {
                  searchRef.current?.findPrevious(searchQuery);
                } else {
                  searchRef.current?.findNext(searchQuery);
                }
              } else if (e.key === "Escape") {
                setSearchOpen(false);
                termRef.current?.focus();
              }
            }}
            placeholder="Find in terminal..."
            className="flex-1 bg-transparent outline-none text-xs"
            style={{ color: "var(--wb-fg)" }}
          />
          <button
            type="button"
            onClick={() => searchRef.current?.findPrevious(searchQuery)}
            className="p-0.5 rounded hover:opacity-80"
            style={{ color: "var(--wb-fg-dim)" }}
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => searchRef.current?.findNext(searchQuery)}
            className="p-0.5 rounded hover:opacity-80"
            style={{ color: "var(--wb-fg-dim)" }}
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              termRef.current?.focus();
            }}
            className="p-0.5 rounded hover:opacity-80"
            style={{ color: "var(--wb-fg-dim)" }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main terminal viewport */}
      <div className="relative flex-1 min-h-0 w-full overflow-hidden">
        <div ref={containerRef} className="h-full w-full" />

        {/* Structured history overlay (for full-screen redraw agents like Claude/Codex) */}
        {historyOpen && (
          <div
            className="absolute inset-0 flex flex-col z-20"
            style={{ backgroundColor: "var(--wb-bg)" }}
          >
            <div
              className="flex items-center justify-between px-3 py-1.5 border-b text-xs"
              style={{
                backgroundColor: "var(--wb-surface-2)",
                borderColor: "var(--wb-border)",
              }}
            >
              <span className="font-medium" style={{ color: "var(--wb-accent)" }}>
                Conversation History ({session.label})
              </span>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs"
                style={{
                  backgroundColor: "var(--wb-surface)",
                  color: "var(--wb-fg)",
                }}
              >
                <X className="w-3 h-3" /> Back to live
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 font-mono text-xs whitespace-pre-wrap selectable leading-relaxed">
              {historyLoading ? (
                <div style={{ color: "var(--wb-fg-dim)" }}>Loading transcript...</div>
              ) : historyLines && historyLines.length > 0 ? (
                historyLines.join("\n")
              ) : (
                <div style={{ color: "var(--wb-fg-dim)" }}>
                  No structured history recorded yet.
                </div>
              )}
            </div>
          </div>
        )}

        {dragOver && (
          <div
            className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none"
            style={{
              backgroundColor: "color-mix(in srgb, var(--wb-accent) 12%, transparent)",
            }}
          >
            <div
              className="px-4 py-2 rounded-lg text-sm font-medium border"
              style={{
                backgroundColor: "var(--wb-surface)",
                borderColor: "var(--wb-accent)",
                color: "var(--wb-accent)",
              }}
            >
              Drop files to insert paths into {session.label}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
