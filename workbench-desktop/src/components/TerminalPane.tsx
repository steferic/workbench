import { useEffect, useRef, useState } from "react";
import { Terminal, type IBufferRange, type ILink } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import {
  Search,
  X,
  ChevronUp,
  ChevronDown,
  RotateCcw,
  Pin,
  PinOff,
  GitBranch,
  Laptop,
  Check,
  Terminal as TerminalIcon,
  MessageSquareText,
  FileDiff,
  Columns2,
  Rows2,
} from "lucide-react";
import type { SessionDto, ThemePaletteDto, MachineView } from "../types";
import { daemon, isTauriEnv } from "../lib/daemon";
import { buildXtermTheme } from "../lib/theme";
import { SyncOutputFramer } from "../lib/syncOutput";
import {
  basename,
  isPhysicalPointInElement,
  macAtPhysicalPoint,
  nativeCopyText,
  nativeReadClipboard,
  saveBlobAsTempImage,
  shellEscapePath,
  type NativeClipboardContent,
} from "../lib/files";
import { RichThreadView } from "./RichThreadView";
import { DiffReviewView } from "./DiffReviewView";
import { AgentStatusBadge, ProviderIcon } from "./Icons";

const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const isWindows =
  typeof navigator !== "undefined" && /Win/.test(navigator.platform);

const TERMINAL_LINK_RE =
  /(https?:\/\/[^\s"'<>)\]\u2500-\u257F]+|file:\/\/[^\s"'<>)\]\u2500-\u257F]+|\b(?:localhost|127\.0\.0\.1):\d{2,5}(?:\/[^\s"'<>)\]\u2500-\u257F]*)?|(?:~\/|\/(?:Users|home|tmp|var|opt|etc|Applications)\/|\.{1,2}\/|(?:[A-Za-z0-9_.-]+\/)+)[A-Za-z0-9_.@+\-/]+\.[A-Za-z0-9]{1,10}(?::\d+(?::\d+)?)?(?:#L\d+(?:-L\d+)?)?)/g;

function trimTrailingLinkPunct(raw: string): string {
  let s = raw;
  while (s.length > 0) {
    const last = s[s.length - 1];
    if (
      last === "." ||
      last === "," ||
      last === ";" ||
      last === ":" ||
      last === "'" ||
      last === '"' ||
      last === "`"
    ) {
      s = s.slice(0, -1);
      continue;
    }
    if (last === ")" && countChar(s, ")") > countChar(s, "(")) {
      s = s.slice(0, -1);
      continue;
    }
    if (last === "]" && countChar(s, "]") > countChar(s, "[")) {
      s = s.slice(0, -1);
      continue;
    }
    if (last === "}" && countChar(s, "}") > countChar(s, "{")) {
      s = s.slice(0, -1);
      continue;
    }
    break;
  }
  return s;
}

function countChar(s: string, ch: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === ch) n++;
  }
  return n;
}

/**
 * A link printed on another Mac, as it opens from this one: its dev servers
 * answer at its own address, and its files are not here. `null` for those.
 */
function linkFromMachine(uri: string, host: string): string | null {
  const local = /^(https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?=[:/?#]|$)/i;
  if (local.test(uri)) {
    return uri.replace(local, (_all, scheme?: string) => `${scheme ?? "http://"}${host}`);
  }
  return /^(https?:\/\/|mailto:)/i.test(uri) ? uri : null;
}

async function openTerminalLink(
  uri: string,
  cwd?: string | null,
  machine?: { name: string; host: string } | null,
): Promise<string | null> {
  let trimmed = trimTrailingLinkPunct(uri.trim());
  if (!trimmed) return null;
  if (machine) {
    const reachable = linkFromMachine(trimmed, machine.host);
    if (!reachable) return `That file is on ${machine.name}`;
    trimmed = reachable;
  }
  const lower = trimmed.toLowerCase();
  const isSafeScheme =
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("file://") ||
    lower.startsWith("localhost:") ||
    lower.startsWith("127.0.0.1:") ||
    !trimmed.includes("://");
  if (!isSafeScheme) return "Unsupported link scheme";

  if (isTauriEnv()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("open_link", { uri: trimmed, cwd: cwd ?? null });
      return null;
    } catch (err) {
      // Fallback to plugin-opener for standard http(s) URLs if command fails
      if (lower.startsWith("http://") || lower.startsWith("https://")) {
        try {
          const { openUrl } = await import("@tauri-apps/plugin-opener");
          await openUrl(trimmed);
          return null;
        } catch {
          // fall through to return error
        }
      }
      return typeof err === "string"
        ? err
        : err instanceof Error
          ? err.message
          : "Could not open link";
    }
  }
  if (lower.startsWith("http://") || lower.startsWith("https://")) {
    window.open(trimmed, "_blank", "noopener,noreferrer");
    return null;
  }
  if (lower.startsWith("localhost:") || lower.startsWith("127.0.0.1:")) {
    window.open(`http://${trimmed}`, "_blank", "noopener,noreferrer");
    return null;
  }
  return null;
}

function compactPath(p?: string | null): string {
  if (!p) return "";
  return p.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

interface TerminalPaneProps {
  session: SessionDto;
  workspacePath?: string;
  /** The session's Mac, when that is not this one. */
  machine?: MachineView;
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
  machine,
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
  const machineRef = useRef<{ name: string; host: string } | null>(null);
  machineRef.current = session.machine
    ? { name: session.machine, host: machine?.host ?? "" }
    : null;
  const shortIdRef = useRef(session.short_id);
  shortIdRef.current = session.short_id;
  const onFocusRef = useRef(onFocus);
  onFocusRef.current = onFocus;
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const singlePaneRef = useRef(singlePane);
  singlePaneRef.current = singlePane;

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [copiedNotice, setCopiedNotice] = useState(false);
  const [hoveredLink, setHoveredLink] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const hoveredLinkRef = useRef<string | null>(null);
  const linkErrorTimerRef = useRef<number | null>(null);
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

  const flashError = (message: string) => {
    setLinkError(message);
    if (linkErrorTimerRef.current !== null) {
      window.clearTimeout(linkErrorTimerRef.current);
    }
    linkErrorTimerRef.current = window.setTimeout(() => {
      setLinkError(null);
      linkErrorTimerRef.current = null;
    }, 3500);
  };

  const triggerOpenLink = (uri: string) => {
    void openTerminalLink(uri, baseDirRef.current, machineRef.current).then((err) => {
      if (err) flashError(err);
    });
  };

  /**
   * Paths of files on this Mac, as the session can read them: for a session
   * on another Mac they are copied there first. `null` when that failed.
   */
  const pathsForSession = async (paths: string[]): Promise<string[] | null> => {
    const machine = machineRef.current;
    if (!machine || paths.length === 0) return paths;
    try {
      const res = await daemon.cmd<{ paths: string[] }>("machines.upload", {
        machine: machine.name,
        agent: shortIdRef.current,
        paths,
      });
      return res.paths;
    } catch (err) {
      flashError(err instanceof Error ? err.message : `Could not reach ${machine.name}`);
      return null;
    }
  };

  // Mount xterm.js instance once per session ID.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    // Track link hover & click activation so live TUI redraws (spinners, cursor
    // blinks, status bars) between mousedown and mouseup cannot cause xterm's
    // strict `_mouseDownLink === _currentLink` check to silently drop a click.
    let downLinkUri: string | null = null;
    let downX = 0;
    let downY = 0;
    let linkActivated = false;

    const activateLink = (uri: string) => {
      linkActivated = true;
      triggerOpenLink(uri);
    };

    const setHovered = (uri: string | null) => {
      hoveredLinkRef.current = uri;
      setHoveredLink(uri);
    };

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
      smoothScrollDuration: 0,
      scrollSensitivity: 1,
      fastScrollSensitivity: 5,
      theme: buildXtermTheme(theme),
      linkHandler: {
        allowNonHttpProtocols: true,
        activate: (_event, uri) => {
          activateLink(uri);
        },
        hover: (_event, uri) => {
          setHovered(uri);
        },
        leave: (_event, uri) => {
          if (hoveredLinkRef.current === uri) setHovered(null);
        },
      },
    });

    const fit = new FitAddon();
    const search = new SearchAddon();
    const unicode11 = new Unicode11Addon();

    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(unicode11);
    term.unicode.activeVersion = "11";

    // Unified soft-wrap-aware link provider covering http(s)://, file://,
    // localhost:PORT, and local/workspace file paths (including long wrapped
    // OAuth URLs from Claude `/mcp` or build error file paths).
    const nullCell = term.buffer.active.getNullCell();
    const linkProviderDisp = term.registerLinkProvider({
      provideLinks(bufferLineNumber, callback) {
        const buf = term.buffer.active;
        const targetIdx = bufferLineNumber - 1;
        if (targetIdx < 0 || targetIdx >= buf.length) {
          callback(undefined);
          return;
        }

        // Walk to start and end of the logical wrapped line (capped for huge lines).
        let startIdx = targetIdx;
        while (startIdx > 0 && targetIdx - startIdx < 12) {
          const cur = buf.getLine(startIdx);
          if (!cur || !cur.isWrapped) break;
          startIdx--;
        }
        let endIdx = targetIdx;
        while (endIdx < buf.length - 1 && endIdx - startIdx < 16) {
          const next = buf.getLine(endIdx + 1);
          if (!next || !next.isWrapped) break;
          endIdx++;
        }

        let fullText = "";
        const charPositions: Array<{ x: number; y: number }> = [];

        for (let r = startIdx; r <= endIdx; r++) {
          const line = buf.getLine(r);
          if (!line) continue;
          let rowEnd = line.length;
          if (r === endIdx) {
            while (rowEnd > 0) {
              const c = line.getCell(rowEnd - 1, nullCell);
              if (!c) break;
              const ch = c.getChars();
              if (c.getWidth() !== 0 && ch !== "" && ch !== " ") break;
              rowEnd--;
            }
          }
          for (let col = 0; col < rowEnd; col++) {
            const c = line.getCell(col, nullCell);
            if (!c || c.getWidth() === 0) continue;
            const chars = c.getChars() || " ";
            fullText += chars;
            for (let k = 0; k < chars.length; k++) {
              charPositions.push({ x: col + 1, y: r + 1 });
            }
          }
        }

        if (!fullText) {
          callback(undefined);
          return;
        }

        const links: ILink[] = [];
        TERMINAL_LINK_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = TERMINAL_LINK_RE.exec(fullText)) !== null) {
          const raw = m[1];
          const clean = trimTrailingLinkPunct(raw);
          if (!clean) continue;
          const matchStart = m.index;
          const matchEnd = matchStart + clean.length;
          const startPos = charPositions[matchStart];
          const endPos = charPositions[matchEnd - 1];
          if (!startPos || !endPos) continue;
          // Only return links that intersect the requested row.
          if (bufferLineNumber < startPos.y || bufferLineNumber > endPos.y) {
            continue;
          }
          const range: IBufferRange = {
            start: { x: startPos.x, y: startPos.y },
            end: { x: endPos.x, y: endPos.y },
          };
          links.push({
            range,
            text: clean,
            decorations: { pointerCursor: true, underline: true },
            hover: () => setHovered(clean),
            leave: () => {
              if (hoveredLinkRef.current === clean) setHovered(null);
            },
            activate: (_ev, uri) => {
              activateLink(uri);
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

    // Deduplicate pastes across native Edit->Paste, DOM paste, and keydown fallback.
    // Use `term.paste(text)` so xterm automatically respects `bracketedPasteMode`
    // (wrapping in CSI 200~/201~ only when the active shell/TUI opted in) and
    // streams straight through the live binary WebSocket via `term.onData`.
    let lastPasteMs = 0;
    let lastPasteText = "";
    const pasteIntoTerminal = (text: string) => {
      if (!text) return;
      const now = Date.now();
      if (text === lastPasteText && now - lastPasteMs < 200) return;
      lastPasteMs = now;
      lastPasteText = text;
      term.paste(text);
    };

    const copySelection = () => {
      const sel = term.getSelection();
      if (!sel) return false;
      void nativeCopyText(sel).then((ok) => {
        if (ok) flashCopied();
      });
      return true;
    };

    const onDomCopy = (ev: ClipboardEvent) => {
      const sel = term.getSelection();
      if (sel) {
        ev.preventDefault();
        ev.clipboardData?.setData("text/plain", sel);
        void nativeCopyText(sel).then((ok) => {
          if (ok) flashCopied();
        });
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
          void saveBlobAsTempImage(file).then(async (savedPath) => {
            const paths = savedPath ? await pathsForSession([savedPath]) : null;
            if (paths) pasteIntoTerminal(shellEscapePath(paths[0]) + " ");
          });
          return;
        }
      }
      const text = ev.clipboardData?.getData("text/plain");
      if (text) {
        ev.preventDefault();
        ev.stopPropagation();
        pasteIntoTerminal(text);
      }
    };

    const onTermMenuCopy = () => {
      if (!focusedRef.current || viewModeRef.current !== "terminal") return;
      copySelection();
    };

    const onTermMenuPaste = (ev: Event) => {
      if (!focusedRef.current) return;
      const detail = (ev as CustomEvent<NativeClipboardContent>).detail;
      if (!detail) return;
      if (viewModeRef.current === "thread") {
        if (detail.imagePath) {
          void pathsForSession([detail.imagePath]).then((paths) => {
            if (paths) setDroppedThreadPaths((prev) => [...prev, ...paths]);
          });
        }
        return;
      }
      if (viewModeRef.current !== "terminal") return;
      if (detail.text) {
        pasteIntoTerminal(detail.text);
      } else if (detail.imagePath) {
        void pathsForSession([detail.imagePath]).then((paths) => {
          if (paths) pasteIntoTerminal(shellEscapePath(paths[0]) + " ");
        });
      }
    };

    const onTermMenuSelectAll = () => {
      if (!focusedRef.current || viewModeRef.current !== "terminal") return;
      term.selectAll();
    };

    const onMouseDownCapture = (ev: MouseEvent) => {
      if (ev.button === 0 && hoveredLinkRef.current) {
        downLinkUri = hoveredLinkRef.current;
        downX = ev.clientX;
        downY = ev.clientY;
        linkActivated = false;
      } else {
        downLinkUri = null;
      }
    };

    const onMouseUpBubble = (ev: MouseEvent) => {
      const uri = downLinkUri;
      const wasActivated = linkActivated;
      downLinkUri = null;
      linkActivated = false;
      if (!uri || wasActivated || ev.button !== 0) return;
      const moved = Math.hypot(ev.clientX - downX, ev.clientY - downY);
      if (moved < 6 && !term.hasSelection()) {
        activateLink(uri);
      }
    };

    const onMouseLeaveEl = () => {
      if (hoveredLinkRef.current) setHovered(null);
    };

    el.addEventListener("copy", onDomCopy, true);
    el.addEventListener("paste", onDomPaste, true);
    el.addEventListener("mousedown", onMouseDownCapture, true);
    el.addEventListener("mouseup", onMouseUpBubble, false);
    el.addEventListener("mouseleave", onMouseLeaveEl);
    window.addEventListener("workbench:term-copy", onTermMenuCopy);
    window.addEventListener("workbench:term-paste", onTermMenuPaste);
    window.addEventListener("workbench:term-select-all", onTermMenuSelectAll);

    // Smooth macOS trackpad pixel deltas in mouse-tracking TUIs (Claude, Codex,
    // Gemini) so tiny 1-4px swipe ticks don't spam 60 wheel-up/down events/sec
    // and rocket several pages at once. Normal scrollback passes through raw.
    let wheelAccumY = 0;
    let lastWheelMs = 0;
    const WHEEL_STEP_PX = 28;
    term.attachCustomWheelEventHandler((ev: WheelEvent) => {
      if (ev.metaKey || ev.ctrlKey) return false;
      if (term.modes.mouseTrackingMode === "none") return true;
      if (ev.deltaMode !== 0) return true; // line/page wheel mice
      if (ev.deltaY === 0) return false;

      const now = performance.now();
      if (now - lastWheelMs > 180 || Math.sign(ev.deltaY) !== Math.sign(wheelAccumY)) {
        wheelAccumY = 0;
      }
      lastWheelMs = now;
      wheelAccumY += ev.deltaY;
      if (Math.abs(wheelAccumY) < WHEEL_STEP_PX) {
        return false;
      }
      wheelAccumY -= Math.sign(wheelAccumY) * WHEEL_STEP_PX;
      return true;
    });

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
          key === "=" ||
          key === "+" ||
          key === "-" ||
          key === "_" ||
          key === "0" ||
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
        if (copySelection()) {
          ev.preventDefault();
        }
        return false;
      }

      // Paste fallback (for non-Tauri browser dev mode or Linux/Windows Ctrl+Shift+V).
      // In Tauri macOS, the native Edit -> Paste menu item handles Cmd+V directly via
      // `nativeReadClipboard()` + `workbench:term-paste`.
      if (
        (isMac && meta && !ctrl && !shift && key === "v") ||
        (!isMac && ctrl && shift && key === "v") ||
        (isWindows && ctrl && !shift && !alt && key === "v")
      ) {
        ev.preventDefault();
        void nativeReadClipboard().then((clip) => {
          if (clip.text) {
            pasteIntoTerminal(clip.text);
          } else if (clip.imagePath) {
            pasteIntoTerminal(shellEscapePath(clip.imagePath) + " ");
          }
        });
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
    // Another Mac's window can show this terminal too, at its own size. The
    // one you turn to sets the size, and redraws what was laid out for the
    // other. This must not `fit()`: see the note on focus below.
    const claimSize = () => {
      if (term.rows <= 1 || term.cols <= 5 || viewModeRef.current !== "terminal") return;
      const id = sessionIdRef.current;
      void daemon.resizePty(id, term.rows, term.cols).then((changed) => {
        if (changed && termRef.current === term) daemon.refreshPty(id);
      });
    };
    let claimed = !machineRef.current;
    const syncSize = () => {
      try {
        fit.fit();
        if (!claimed) {
          claimed = true;
          claimSize();
        } else if (term.rows > 1 && term.cols > 5) {
          void daemon.resizePty(sessionIdRef.current, term.rows, term.cols);
        }
      } catch {
        // container hidden / zero-sized
      }
    };
    const onWinFocus = () => claimSize();
    window.addEventListener("focus", onWinFocus);
    el.addEventListener("focusin", claimSize);

    const raf = window.requestAnimationFrame(syncSize);
    void document.fonts?.ready.then(() => {
      if (termRef.current === term) syncSize();
    });
    const ro = new ResizeObserver(() => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(syncSize, 40);
    });
    ro.observe(el);
    const onWinResize = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(syncSize, 40);
    };
    window.addEventListener("resize", onWinResize);

    return () => {
      window.cancelAnimationFrame(raf);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      window.removeEventListener("resize", onWinResize);
      window.removeEventListener("focus", onWinFocus);
      el.removeEventListener("focusin", claimSize);
      ro.disconnect();
      el.removeEventListener("copy", onDomCopy, true);
      el.removeEventListener("paste", onDomPaste, true);
      el.removeEventListener("mousedown", onMouseDownCapture, true);
      el.removeEventListener("mouseup", onMouseUpBubble, false);
      el.removeEventListener("mouseleave", onMouseLeaveEl);
      window.removeEventListener("workbench:term-copy", onTermMenuCopy);
      window.removeEventListener("workbench:term-paste", onTermMenuPaste);
      window.removeEventListener("workbench:term-select-all", onTermMenuSelectAll);
      unsubPty();
      syncFramer.dispose();
      linkProviderDisp.dispose();
      for (const d of csiDisposables) d.dispose();
      dataDisp.dispose();
      binaryDisp.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
      setHovered(null);
    };
  }, [session.id]);

  // Live theme sync without tearing down the terminal.
  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = buildXtermTheme(theme);
    }
  }, [theme]);

  // Auto-focus xterm when this pane is focused and keyboard focus belongs to the pane area.
  // IMPORTANT: Do NOT call `fitRef.current?.fit()` here — calling `fit()` on
  // focus triggers an xterm resize between mousedown and mouseup, canceling link clicks!
  useEffect(() => {
    if (focused && autoFocusTerminal && !searchOpen && viewMode === "terminal") {
      termRef.current?.focus();
    }
  }, [focused, autoFocusTerminal, searchOpen, viewMode]);

  // Re-fit only when returning to terminal view from Thread or Diff view.
  useEffect(() => {
    if (viewMode !== "terminal") return;
    const id = window.requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
      } catch {
        // ignore if hidden
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [viewMode]);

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
            !macAtPhysicalPoint(payload.position) &&
            (singlePaneRef.current ||
              isPhysicalPointInElement(payload.position, paneRef.current));
          setDragOver(hit);
          setDragPreviewNames(hit ? activePaths.map(basename) : []);
        } else if (payload.type === "over") {
          const hit =
            !macAtPhysicalPoint(payload.position) &&
            (singlePaneRef.current ||
              isPhysicalPointInElement(payload.position, paneRef.current));
          setDragOver(hit);
          if (hit && activePaths.length > 0) {
            setDragPreviewNames(activePaths.map(basename));
          }
        } else if (payload.type === "drop") {
          const dropped = payload.paths ?? [];
          const hit =
            !macAtPhysicalPoint(payload.position) &&
            (singlePaneRef.current ||
              isPhysicalPointInElement(payload.position, paneRef.current));
          clearDrag();
          if (!hit || dropped.length === 0) return;

          onFocusRef.current();
          void pathsForSession(dropped).then((paths) => {
            if (!paths) return;
            if (viewModeRef.current === "thread") {
              setDroppedThreadPaths((prev) => [...prev, ...paths]);
              return;
            }
            const escaped = paths.map(shellEscapePath).join(" ");
            if (!escaped) return;
            if (termRef.current) {
              termRef.current.focus();
              termRef.current.paste(escaped + " ");
            } else {
              void daemon.pastePty(sessionIdRef.current, escaped + " ");
            }
          });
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
          if (termRef.current) {
            termRef.current.paste(escaped + " ");
          } else {
            void daemon.pastePty(session.id, escaped + " ");
          }
        }
      }
      return;
    }
    const text = e.dataTransfer.getData("text/plain");
    if (text) {
      if (termRef.current) {
        termRef.current.paste(text);
      } else {
        void daemon.pastePty(session.id, text);
      }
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
          {session.machine && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded text-[10px] shrink-0"
              style={{
                backgroundColor: "color-mix(in srgb, var(--wb-accent) 14%, transparent)",
                color: "var(--wb-accent)",
              }}
              title={`Running on ${session.machine}`}
            >
              <Laptop className="w-2.5 h-2.5 shrink-0" />
              {session.machine}
            </span>
          )}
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
          {linkError && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium max-w-[220px] truncate"
              style={{
                backgroundColor: "color-mix(in srgb, var(--wb-error) 16%, transparent)",
                color: "var(--wb-error)",
              }}
              title={linkError}
            >
              {linkError}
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

            {session.status !== "running" && (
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

        {session.machine && !machine?.live && (
          <div
            className="absolute inset-x-0 bottom-0 z-20 px-3 py-1.5 text-xs text-center"
            style={{ backgroundColor: "var(--wb-surface-2)", color: "var(--wb-warning)" }}
          >
            Can’t reach {session.machine}. Reconnecting…
          </div>
        )}

        {/* Looking at an agent on another Mac must not start it there. */}
        {session.machine && viewMode === "terminal" && session.status !== "running" && (
          <div
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 text-xs"
            style={{
              backgroundColor: "color-mix(in srgb, var(--wb-pane-bg) 80%, transparent)",
              color: "var(--wb-fg-dim)",
            }}
          >
            <span>Stopped on {session.machine}</span>
            <button
              type="button"
              onClick={() => void daemon.cmd("session.restart", { session_id: session.id })}
              className="px-3 py-1 rounded-md font-semibold"
              style={{ backgroundColor: "var(--wb-fg)", color: "var(--wb-on-accent)" }}
            >
              Start
            </button>
          </div>
        )}

        {viewMode === "terminal" && hoveredLink && (
          <div
            className="pointer-events-none absolute left-2.5 bottom-2 z-20 max-w-[85%] truncate rounded-md border px-2 py-0.5 font-mono text-[11px] shadow-md backdrop-blur-sm"
            style={{
              backgroundColor: "color-mix(in srgb, var(--wb-surface-2) 92%, transparent)",
              borderColor: "var(--wb-border)",
              color: "var(--wb-fg)",
            }}
          >
            {hoveredLink}
          </div>
        )}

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
