import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import {
  Search,
  X,
  ChevronUp,
  ChevronDown,
  RotateCcw,
  Square,
  Pin,
  PinOff,
  GitBranch,
  Copy,
  Check,
  Terminal as TerminalIcon,
  MessageSquareText,
  FileDiff,
  Columns2,
  Rows2,
} from "lucide-react";
import type { SessionDto, ThemePaletteDto } from "../types";
import { daemon, isTauriEnv } from "../lib/daemon";
import { buildXtermTheme } from "../lib/theme";
import { SyncOutputFramer } from "../lib/syncOutput";
import {
  basename,
  isPhysicalPointInElement,
  readClipboardImagePath,
  saveBlobAsTempImage,
  shellEscapePath,
} from "../lib/files";
import { RichThreadView } from "./RichThreadView";
import { DiffReviewView } from "./DiffReviewView";
import { AgentStatusBadge, ProviderIcon } from "./Icons";

const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const isWindows =
  typeof navigator !== "undefined" && /Win/.test(navigator.platform);

async function openTerminalLink(uri: string, cwd?: string | null) {
  const trimmed = uri.trim();
  if (!trimmed) return;
  const lower = trimmed.toLowerCase();
  const isSafeScheme =
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("file://") ||
    !trimmed.includes("://");
  if (!isSafeScheme) return;

  if (isTauriEnv()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("open_link", { uri: trimmed, cwd: cwd ?? null });
      return;
    } catch {
      // Fallback to plugin-opener for standard http(s) URLs if command fails
      if (lower.startsWith("http://") || lower.startsWith("https://")) {
        try {
          const { openUrl } = await import("@tauri-apps/plugin-opener");
          await openUrl(trimmed);
          return;
        } catch {
          // ignore
        }
      }
      return;
    }
  }
  if (lower.startsWith("http://") || lower.startsWith("https://")) {
    window.open(trimmed, "_blank", "noopener,noreferrer");
  }
}

function compactPath(p?: string | null): string {
  if (!p) return "";
  return p.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

interface TerminalPaneProps {
  session: SessionDto;
  workspacePath?: string;
  theme: ThemePaletteDto;
  focused: boolean;
  autoFocusTerminal?: boolean;
  pinned?: boolean;
  singlePane?: boolean;
  viewMode?: "terminal" | "thread" | "diff";
  onViewModeChange?: (mode: "terminal" | "thread" | "diff") => void;
  onFocus: () => void;
  onPinToggle?: () => void;
  onSplitRight?: () => void;
  onSplitDown?: () => void;
  onClosePane?: () => void;
}

export function TerminalPane({
  session,
  workspacePath,
  theme,
  focused,
  autoFocusTerminal = true,
  pinned = false,
  singlePane = false,
  viewMode: controlledViewMode,
  onViewModeChange,
  onFocus,
  onPinToggle,
  onSplitRight,
  onSplitDown,
  onClosePane,
}: TerminalPaneProps) {
  const paneRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const sessionIdRef = useRef(session.id);
  sessionIdRef.current = session.id;
  const baseDirRef = useRef<string | undefined>(session.worktree_path || workspacePath);
  baseDirRef.current = session.worktree_path || workspacePath;
  const onFocusRef = useRef(onFocus);
  onFocusRef.current = onFocus;
  const singlePaneRef = useRef(singlePane);
  singlePaneRef.current = singlePane;

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [copiedNotice, setCopiedNotice] = useState(false);
  const [internalViewMode, setInternalViewMode] = useState<"terminal" | "thread" | "diff">(
    "terminal",
  );
  const viewMode = controlledViewMode ?? internalViewMode;
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const setViewMode = (m: "terminal" | "thread" | "diff") => {
    if (onViewModeChange) onViewModeChange(m);
    else setInternalViewMode(m);
  };
  const [dragOver, setDragOver] = useState(false);
  const [dragPreviewNames, setDragPreviewNames] = useState<string[]>([]);
  const [droppedThreadPaths, setDroppedThreadPaths] = useState<string[]>([]);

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
        '"MesloLGS NF", "JetBrainsMono Nerd Font", "FiraCode Nerd Font", "Hack Nerd Font", "SF Mono", "JetBrains Mono", "IBM Plex Mono", "Fira Code", Menlo, Monaco, "Symbols Nerd Font Mono", monospace',
      fontSize: 13,
      lineHeight: 1.32,
      scrollback: 12000,
      cursorBlink: true,
      allowProposedApi: true,
      macOptionIsMeta: false,
      macOptionClickForcesSelection: true,
      smoothScrollDuration: 90,
      theme: buildXtermTheme(theme),
      linkHandler: {
        allowNonHttpProtocols: true,
        activate: (_event, uri) => {
          void openTerminalLink(uri, baseDirRef.current);
        },
      },
    });

    const fit = new FitAddon();
    const search = new SearchAddon();
    const unicode11 = new Unicode11Addon();
    const webLinks = new WebLinksAddon((_event, uri) => {
      void openTerminalLink(uri, baseDirRef.current);
    });

    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(unicode11);
    term.loadAddon(webLinks);
    term.unicode.activeVersion = "11";

    // Detect `file://` URLs and local/workspace file paths (e.g. `src/App.tsx:42`,
    // `/Users/.../file.rs`, `~/code/...`) in plain terminal text in addition to
    // OSC 8 hyperlinks and `http(s)://` web links.
    const fileLinkRe =
      /(file:\/\/[^\s"'<>)\]]+|(?:~\/|\/(?:Users|home|tmp|var|opt|etc|Applications)\/|\.{1,2}\/|(?:[A-Za-z0-9_.-]+\/)+)[A-Za-z0-9_.@+\-/]+\.[A-Za-z0-9]{1,10}(?::\d+(?::\d+)?)?(?:#L\d+(?:-L\d+)?)?)/g;
    const fileLinkDisp = term.registerLinkProvider({
      provideLinks(bufferLineNumber, callback) {
        const line = term.buffer.active.getLine(bufferLineNumber - 1);
        if (!line) {
          callback(undefined);
          return;
        }
        const text = line.translateToString(true);
        const links: Array<{
          range: { start: { x: number; y: number }; end: { x: number; y: number } };
          text: string;
          activate: (event: MouseEvent, uri: string) => void;
        }> = [];
        fileLinkRe.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = fileLinkRe.exec(text)) !== null) {
          const matched = m[1];
          // Skip URLs already handled by WebLinksAddon (e.g. https://example.com/a/b.html).
          const prefix = text.slice(Math.max(0, m.index - 8), m.index);
          if (/:\/\/$/.test(prefix) && !matched.startsWith("file://")) {
            continue;
          }
          const startX = m.index + 1;
          const endX = m.index + matched.length;
          links.push({
            range: {
              start: { x: startX, y: bufferLineNumber },
              end: { x: endX, y: bufferLineNumber },
            },
            text: matched,
            activate: (_ev, uri) => {
              void openTerminalLink(uri, baseDirRef.current);
            },
          });
        }
        callback(links.length > 0 ? links : undefined);
      },
    });

    // The daemon's PTY reader already replies synchronously to DSR (CSI 5/6 n)
    // and DA1/DA2 (CSI c / CSI > c). Swallow them here so xterm.js doesn't send
    // duplicate responses back into the shell via onData.
    const csiDisposables = [
      term.parser.registerCsiHandler({ final: "n" }, (params) => {
        const p = params[0];
        return p === 5 || p === 6;
      }),
      term.parser.registerCsiHandler({ final: "c" }, (params) => {
        return params.length === 0 || params[0] === 0;
      }),
      term.parser.registerCsiHandler({ prefix: ">", final: "c" }, (params) => {
        return params.length === 0 || params[0] === 0;
      }),
    ];

    term.open(el);

    termRef.current = term;
    fitRef.current = fit;
    searchRef.current = search;

    // Fit synchronously BEFORE subscribing to PTY replay so initial cols/rows
    // match the actual viewport width and never drift out of sync with the shell.
    try {
      fit.fit();
    } catch {
      // ignore if hidden
    }

    // Deduplicate pastes across native Edit->Paste (DOM paste event) and keydown fallback.
    let lastPasteMs = 0;
    let lastPasteText = "";
    const doBracketedPaste = (text: string) => {
      if (!text) return;
      const now = Date.now();
      if (text === lastPasteText && now - lastPasteMs < 250) return;
      lastPasteMs = now;
      lastPasteText = text;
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
      // Handle pasted images (e.g. macOS Cmd+Ctrl+Shift+4 screenshot to clipboard)
      const items = Array.from(ev.clipboardData?.items ?? []);
      const imgItem = items.find((item) => item.type.startsWith("image/"));
      if (imgItem) {
        const file = imgItem.getAsFile();
        if (file) {
          ev.preventDefault();
          ev.stopPropagation();
          void saveBlobAsTempImage(file).then((savedPath) => {
            if (savedPath) {
              doBracketedPaste(shellEscapePath(savedPath) + " ");
            }
          });
          return;
        }
      }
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
    // - macOS: Cmd+C copies, Cmd+V pastes (via native DOM paste event), Cmd+A selects all.
    // - Option+Backspace sends Ctrl+W (\x17) so word-delete works cleanly in zsh vi-mode,
    //   zsh emacs-mode, bash, Claude Code, Codex, and Gemini without triggering vi command mode.
    // - Shift+Enter sends ESC+CR for multi-line prompt input in Claude/Codex.
    // - Cmd/Ctrl+F opens in-terminal search; Cmd+K clears viewport; app chords bubble out.
    term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
      if (ev.type !== "keydown") return true;

      const meta = ev.metaKey;
      const ctrl = ev.ctrlKey;
      const alt = ev.altKey;
      const shift = ev.shiftKey;
      const key = ev.key.toLowerCase();

      // App-level global shortcuts — let window handler process them.
      if (
        (isMac ? meta : ctrl) &&
        (key === "p" ||
          key === "b" ||
          key === "\\" ||
          key === "|" ||
          key === "," ||
          (key === "w" && !shift) ||
          (key === "a" && shift))
      ) {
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

      // Paste: on macOS let the native Edit->Paste DOM event handle Cmd+V (avoids
      // double-paste and WKWebView clipboard prompts), with an async fallback if
      // DOM paste doesn't fire (e.g. non-Tauri browser or image-only clipboard).
      if (
        (isMac && meta && !ctrl && !shift && key === "v") ||
        (!isMac && ctrl && shift && key === "v") ||
        (isWindows && ctrl && !shift && !alt && key === "v")
      ) {
        if (!isMac) {
          ev.preventDefault();
        }
        const beforeMs = lastPasteMs;
        window.setTimeout(() => {
          if (lastPasteMs !== beforeMs) return; // already handled by onDomPaste
          void (async () => {
            try {
              const text = await navigator.clipboard.readText();
              if (text) {
                doBracketedPaste(text);
                return;
              }
            } catch {
              // fall through to image clipboard check
            }
            const imgPath = await readClipboardImagePath();
            if (imgPath) {
              doBracketedPaste(shellEscapePath(imgPath) + " ");
            }
          })();
        }, isMac ? 40 : 0);
        return false;
      }

      // In-terminal search
      if ((isMac ? meta : ctrl) && key === "f") {
        ev.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 0);
        return false;
      }

      // Clear scrollback (Cmd+K on macOS)
      if (isMac && meta && !shift && key === "k") {
        ev.preventDefault();
        term.clear();
        return false;
      }

      // Shift+Enter -> newline in Claude Code / Codex composers
      if (ev.key === "Enter" && shift && !ctrl && !meta) {
        ev.preventDefault();
        daemon.sendPtyInput(sessionIdRef.current, "\x1b\r");
        return false;
      }

      // macOS Option word-editing shortcuts
      if (isMac && alt && !ctrl && !meta) {
        if (ev.key === "Backspace") {
          ev.preventDefault();
          daemon.sendPtyInput(sessionIdRef.current, "\x17");
          return false;
        }
        if (ev.key === "Delete") {
          ev.preventDefault();
          daemon.sendPtyInput(sessionIdRef.current, "\x1bd");
          return false;
        }
        if (ev.key === "ArrowLeft") {
          ev.preventDefault();
          daemon.sendPtyInput(sessionIdRef.current, "\x1b[1;3D");
          return false;
        }
        if (ev.key === "ArrowRight") {
          ev.preventDefault();
          daemon.sendPtyInput(sessionIdRef.current, "\x1b[1;3C");
          return false;
        }
      }

      // macOS Cmd line-editing shortcuts
      if (isMac && meta && !ctrl) {
        if (ev.key === "Backspace") {
          ev.preventDefault();
          daemon.sendPtyInput(sessionIdRef.current, "\x15");
          return false;
        }
        if (ev.key === "ArrowLeft") {
          ev.preventDefault();
          daemon.sendPtyInput(sessionIdRef.current, "\x01");
          return false;
        }
        if (ev.key === "ArrowRight") {
          ev.preventDefault();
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

    // Subscribe to daemon binary PTY stream (authoritative VT snapshot + live).
    // Buffer DEC 2026 synchronized output frames so atomic TUI redraws and VT
    // snapshots flush to xterm.js in one tear-free write.
    const syncFramer = new SyncOutputFramer((frame) => {
      term.write(frame);
    });
    const unsubPty = daemon.subscribePty(session.id, (bytes, isReplay) => {
      if (isReplay) {
        syncFramer.reset();
        term.reset();
      }
      syncFramer.push(bytes);
    });

    // Fit & report exact PTY dimensions on mount, font load, and container resize.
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
    void document.fonts?.ready.then(() => {
      if (termRef.current === term) syncSize();
    });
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
      syncFramer.dispose();
      fileLinkDisp.dispose();
      for (const d of csiDisposables) d.dispose();
      dataDisp.dispose();
      binaryDisp.dispose();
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

  // Auto-focus xterm when this pane is focused and keyboard focus belongs to the pane area.
  useEffect(() => {
    if (focused && autoFocusTerminal && !searchOpen && viewMode === "terminal") {
      termRef.current?.focus();
      try {
        fitRef.current?.fit();
      } catch {
        // ignore if hidden
      }
    }
  }, [focused, autoFocusTerminal, searchOpen, viewMode]);

  // Native Tauri v2 OS file drag-and-drop (HTML5 onDrop does not fire in Tauri v2
  // webviews when `dragDropEnabled` is true, and DOM `File` lacks `.path`).
  // Registered once on mount using refs so periodic daemon snapshot re-renders
  // never tear down the listener mid-drag and miss `drop` / `leave` events.
  useEffect(() => {
    if (!isTauriEnv()) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    let activePaths: string[] = [];

    const clearDrag = () => {
      activePaths = [];
      setDragOver(false);
      setDragPreviewNames([]);
    };

    const onWindowBlur = () => clearDrag();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") clearDrag();
    };
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("keydown", onKeyDown);

    void import("@tauri-apps/api/webview").then(async ({ getCurrentWebview }) => {
      if (disposed) return;
      const fn = await getCurrentWebview().onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === "enter") {
          activePaths = payload.paths ?? [];
          const hit =
            singlePaneRef.current ||
            isPhysicalPointInElement(payload.position, paneRef.current);
          setDragOver(hit);
          setDragPreviewNames(hit ? activePaths.map(basename) : []);
        } else if (payload.type === "over") {
          const hit =
            singlePaneRef.current ||
            isPhysicalPointInElement(payload.position, paneRef.current);
          setDragOver(hit);
          if (hit && activePaths.length > 0) {
            setDragPreviewNames(activePaths.map(basename));
          }
        } else if (payload.type === "drop") {
          const dropped = payload.paths ?? [];
          const hit =
            singlePaneRef.current ||
            isPhysicalPointInElement(payload.position, paneRef.current);
          clearDrag();
          if (!hit || dropped.length === 0) return;

          onFocusRef.current();
          if (viewModeRef.current === "thread") {
            setDroppedThreadPaths((prev) => [...prev, ...dropped]);
          } else {
            const escaped = dropped.map(shellEscapePath).join(" ");
            if (escaped) {
              termRef.current?.focus();
              void daemon.pastePty(sessionIdRef.current, escaped + " ");
            }
          }
        } else {
          clearDrag();
        }
      });
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      disposed = true;
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("keydown", onKeyDown);
      unlisten?.();
    };
  }, []);

  // Browser dev-mode fallback drop handler (outside Tauri)
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    setDragPreviewNames([]);
    if (isTauriEnv()) return;
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      const rawPaths = files
        .map((f) => (f as File & { path?: string }).path || f.name)
        .filter(Boolean);
      if (viewModeRef.current === "thread") {
        setDroppedThreadPaths((prev) => [...prev, ...rawPaths]);
      } else {
        const escaped = rawPaths.map(shellEscapePath).join(" ");
        if (escaped) {
          void daemon.pastePty(session.id, escaped + " ");
        }
      }
      return;
    }
    const text = e.dataTransfer.getData("text/plain");
    if (text) {
      void daemon.pastePty(session.id, text);
    }
  };

  const displayPath = compactPath(session.worktree_path || workspacePath);

  return (
    <div
      ref={paneRef}
      className="group/pane flex flex-col h-full w-full overflow-hidden rounded-[10px] border transition-colors relative"
      style={{
        backgroundColor: "var(--wb-pane-bg)",
        borderColor: dragOver
          ? "var(--wb-accent)"
          : focused
            ? "var(--wb-border-focused)"
            : "var(--wb-border)",
      }}
      onMouseDown={onFocus}
      onDragOver={(e) => {
        if (isTauriEnv()) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => {
        if (isTauriEnv()) return;
        setDragOver(false);
      }}
      onDrop={handleDrop}
    >
      {/* Herdr-style slim 34px floating pane header (`Provider  ~/path  ●`) */}
      <div
        className="flex items-center justify-between px-3 h-[34px] border-b text-[12px] shrink-0 gap-2"
        style={{
          borderColor: "var(--wb-border)",
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <ProviderIcon
            command={session.command}
            isTerminal={session.is_terminal}
            size={14}
          />
          <span
            className="font-medium tracking-[-0.01em] truncate"
            style={{ color: "var(--wb-fg)" }}
          >
            {session.display_name || session.label}
          </span>
          {displayPath && (
            <span
              className="font-mono text-[11px] truncate"
              style={{ color: "var(--wb-fg-faint)" }}
              title={session.worktree_path || workspacePath}
            >
              {displayPath}
            </span>
          )}
          {session.worktree_branch && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded text-[10px] font-mono truncate max-w-[140px]"
              style={{
                backgroundColor: "color-mix(in srgb, var(--wb-special) 12%, transparent)",
                color: "var(--wb-special)",
              }}
            >
              <GitBranch className="w-2.5 h-2.5 shrink-0" />
              {session.worktree_branch}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {copiedNotice && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium"
              style={{
                backgroundColor: "color-mix(in srgb, var(--wb-success) 16%, transparent)",
                color: "var(--wb-success)",
              }}
            >
              <Check className="w-3 h-3" /> Copied
            </span>
          )}

          {/* Subtle hover-revealed pane utilities (keeps resting header whisper-clean!) */}
          <div className="flex items-center gap-0.5 opacity-0 group-hover/pane:opacity-100 transition-opacity">
            {!singlePane && (
              <div
                className="inline-flex items-center rounded-md p-0.5 border mr-1"
                style={{
                  backgroundColor: "rgba(0, 0, 0, 0.25)",
                  borderColor: "var(--wb-border)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setViewMode("terminal")}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium"
                  style={{
                    backgroundColor:
                      viewMode === "terminal" ? "var(--wb-selection)" : "transparent",
                    color: viewMode === "terminal" ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                  }}
                >
                  <TerminalIcon className="w-2.5 h-2.5" />
                </button>
                {session.is_agent && (
                  <button
                    type="button"
                    onClick={() => setViewMode("thread")}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium"
                    style={{
                      backgroundColor:
                        viewMode === "thread" ? "var(--wb-selection)" : "transparent",
                      color: viewMode === "thread" ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                    }}
                  >
                    <MessageSquareText className="w-2.5 h-2.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewMode("diff")}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium"
                  style={{
                    backgroundColor:
                      viewMode === "diff" ? "var(--wb-selection)" : "transparent",
                    color: viewMode === "diff" ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                  }}
                >
                  <FileDiff className="w-2.5 h-2.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                const sel = termRef.current?.getSelection();
                if (sel) {
                  void navigator.clipboard.writeText(sel).then(flashCopied);
                }
              }}
              className="wb-hover p-1 rounded"
              style={{ color: "var(--wb-fg-dim)" }}
              title={`Copy selection (${isMac ? "⌘C" : "Ctrl+Shift+C"})`}
            >
              <Copy className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={() => {
                setViewMode("terminal");
                setSearchOpen((v) => !v);
                window.setTimeout(() => searchInputRef.current?.focus(), 0);
              }}
              className="wb-hover p-1 rounded"
              style={{
                color: searchOpen ? "var(--wb-accent)" : "var(--wb-fg-dim)",
              }}
              title={`Search (${isMac ? "⌘F" : "Ctrl+F"})`}
            >
              <Search className="w-3 h-3" />
            </button>

            {onSplitRight && (
              <button
                type="button"
                onClick={onSplitRight}
                className="wb-hover p-1 rounded"
                style={{ color: "var(--wb-fg-dim)" }}
                title={`Split right (${isMac ? "⌘\\" : "Ctrl+\\"})`}
              >
                <Columns2 className="w-3 h-3" />
              </button>
            )}

            {onSplitDown && (
              <button
                type="button"
                onClick={onSplitDown}
                className="wb-hover p-1 rounded"
                style={{ color: "var(--wb-fg-dim)" }}
                title={`Split down (${isMac ? "⌘⇧\\" : "Ctrl+Shift+\\"})`}
              >
                <Rows2 className="w-3 h-3" />
              </button>
            )}

            {onPinToggle && (
              <button
                type="button"
                onClick={onPinToggle}
                className="wb-hover p-1 rounded"
                style={{ color: pinned ? "var(--wb-special)" : "var(--wb-fg-dim)" }}
                title={pinned ? "Unpin split pane" : "Pin to split view"}
              >
                {pinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
              </button>
            )}

            {session.status === "running" ? (
              <button
                type="button"
                onClick={() => void daemon.cmd("session.stop", { session_id: session.id })}
                className="wb-hover p-1 rounded"
                style={{ color: "var(--wb-fg-dim)" }}
                title="Interrupt (Ctrl+C)"
              >
                <Square className="w-3 h-3" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void daemon.cmd("session.restart", { session_id: session.id })}
                className="wb-hover p-1 rounded"
                style={{ color: "var(--wb-success)" }}
                title={
                  session.resume_command
                    ? `Restart & resume: ${session.resume_command}`
                    : "Restart / resume session"
                }
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}

            {onClosePane && (
              <button
                type="button"
                onClick={onClosePane}
                className="wb-hover p-1 rounded"
                style={{ color: "var(--wb-fg-dim)" }}
                title={`Close split pane (${isMac ? "⌘W" : "Ctrl+W"})`}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <AgentStatusBadge session={session} showPill />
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

      {/* Main viewport: keep xterm mounted so toggling Thread / Diff is instant.
          Padding lives on the outer wrapper (not on .xterm) so FitAddon measures exact rows/cols. */}
      <div className="relative flex-1 min-h-0 w-full overflow-hidden">
        <div
          className={`h-full w-full px-3.5 py-2.5 ${viewMode === "terminal" ? "" : "hidden"}`}
          onMouseDown={() => termRef.current?.focus()}
        >
          <div ref={containerRef} className="h-full w-full" />
        </div>

        {viewMode === "thread" && (
          <div className="h-full w-full">
            <RichThreadView
              session={session}
              droppedPaths={droppedThreadPaths}
              onConsumeDroppedPaths={() => setDroppedThreadPaths([])}
            />
          </div>
        )}

        {viewMode === "diff" && (
          <div className="h-full w-full">
            <DiffReviewView session={session} />
          </div>
        )}

        {dragOver && (
          <div
            className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none backdrop-blur-[2px]"
            style={{
              backgroundColor: "color-mix(in srgb, var(--wb-accent) 10%, rgba(0, 0, 0, 0.32))",
            }}
          >
            <div
              className="wb-popover px-5 py-3 rounded-xl text-center border space-y-1 max-w-sm"
              style={{
                borderColor: "var(--wb-accent)",
              }}
            >
              <div className="text-xs font-semibold" style={{ color: "var(--wb-accent)" }}>
                Drop to reference in {session.label}
              </div>
              {dragPreviewNames.length > 0 && (
                <div
                  className="text-[11px] font-mono truncate"
                  style={{ color: "var(--wb-fg-dim)" }}
                >
                  {dragPreviewNames.length === 1
                    ? dragPreviewNames[0]
                    : `${dragPreviewNames[0]} + ${dragPreviewNames.length - 1} more`}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
