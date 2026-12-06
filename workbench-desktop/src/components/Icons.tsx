import type { DiffStatDto, SessionDto } from "../types";

const MONOGRAM_PALETTE = [
  { bg: "#5DA8A2", fg: "#0A1413" }, // teal
  { bg: "#D4876A", fg: "#190E0A" }, // terracotta
  { bg: "#7E96D8", fg: "#0B101D" }, // periwinkle
  { bg: "#7BB27C", fg: "#0C150C" }, // sage
  { bg: "#9A8FD4", fg: "#110E1C" }, // lavender
  { bg: "#CFA76B", fg: "#181209" }, // ochre
  { bg: "#C97E9A", fg: "#190C11" }, // dusty rose
];

function hashName(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/**
 * Herdr-style rounded square letter-monogram badge for a Space / Workspace.
 */
export function SpaceMonogram({
  name,
  global = false,
  size = 19,
}: {
  name: string;
  global?: boolean;
  size?: number;
}) {
  const letter = (name.trim()[0] || "W").toUpperCase();
  const swatch = global
    ? { bg: "#7E96D8", fg: "#0B101D" }
    : MONOGRAM_PALETTE[hashName(name) % MONOGRAM_PALETTE.length];

  return (
    <span
      className="inline-flex items-center justify-center shrink-0 font-bold select-none"
      style={{
        width: size,
        height: size,
        borderRadius: 5,
        backgroundColor: swatch.bg,
        color: swatch.fg,
        fontSize: Math.round(size * 0.56),
        lineHeight: 1,
      }}
    >
      {letter}
    </span>
  );
}

/**
 * Distinct, crisp inline SVG provider glyph (Claude terracotta bot, Codex badge,
 * Gemini sparkle, or Terminal shell).
 */
export function ProviderIcon({
  command,
  isTerminal = false,
  size = 14,
}: {
  command?: string;
  isTerminal?: boolean;
  size?: number;
}) {
  const cmd = (command || "").toLowerCase();

  if (isTerminal || cmd === "zsh" || cmd === "bash" || cmd === "sh" || cmd === "fish") {
    return (
      <span
        className="inline-flex items-center justify-center shrink-0 rounded-[4px]"
        style={{
          width: size,
          height: size,
          backgroundColor: "rgba(255, 255, 255, 0.08)",
          color: "var(--wb-fg-dim)",
        }}
      >
        <svg
          width={Math.round(size * 0.72)}
          height={Math.round(size * 0.72)}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="3 5 7 8 3 11" />
          <line x1="8.5" y1="11" x2="13" y2="11" />
        </svg>
      </span>
    );
  }

  // Claude Code — signature warm terracotta sprite
  if (cmd.includes("claude")) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        className="shrink-0"
      >
        <rect x="2.5" y="4" width="11" height="7" rx="1.6" fill="#D97757" />
        <rect x="1" y="6.2" width="1.8" height="2.6" rx="0.6" fill="#D97757" />
        <rect x="13.2" y="6.2" width="1.8" height="2.6" rx="0.6" fill="#D97757" />
        <rect x="4.5" y="11" width="1.8" height="2.4" rx="0.6" fill="#D97757" />
        <rect x="9.7" y="11" width="1.8" height="2.4" rx="0.6" fill="#D97757" />
        <rect x="5.2" y="6.4" width="1.5" height="1.9" rx="0.4" fill="#1A110E" />
        <rect x="9.3" y="6.4" width="1.5" height="1.9" rx="0.4" fill="#1A110E" />
      </svg>
    );
  }

  // Codex — crisp white-on-periwinkle badge
  if (cmd.includes("codex")) {
    return (
      <span
        className="inline-flex items-center justify-center shrink-0 rounded-[4px]"
        style={{
          width: size,
          height: size,
          backgroundColor: "#E8ECFA",
          color: "#1B2238",
        }}
      >
        <svg
          width={Math.round(size * 0.72)}
          height={Math.round(size * 0.72)}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 5.5 8 8l-3 2.5" />
          <circle cx="11" cy="8" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      </span>
    );
  }

  // Gemini — crisp 4-point star
  if (cmd.includes("gemini")) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        className="shrink-0"
      >
        <path
          d="M8 1.5C8.5 5.2 10.8 7.5 14.5 8C10.8 8.5 8.5 10.8 8 14.5C7.5 10.8 5.2 8.5 1.5 8C5.2 7.5 7.5 5.2 8 1.5Z"
          fill="#8EA8F8"
        />
      </svg>
    );
  }

  // Generic agent badge
  return (
    <span
      className="inline-flex items-center justify-center shrink-0 rounded-[4px] font-mono font-bold"
      style={{
        width: size,
        height: size,
        backgroundColor: "rgba(182, 146, 246, 0.2)",
        color: "var(--wb-special)",
        fontSize: Math.round(size * 0.6),
      }}
    >
      {(cmd[0] || "A").toUpperCase()}
    </span>
  );
}

/**
 * Herdr's warm amber "Needs you" pill.
 */
export function NeedsYouPill({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={`inline-flex items-center shrink-0 font-medium leading-none ${
        compact ? "px-1.5 py-[2.5px] text-[9.5px]" : "px-1.5 py-[3px] text-[10px]"
      }`}
      style={{
        borderRadius: 5,
        backgroundColor: "rgba(217, 155, 78, 0.16)",
        border: "1px solid rgba(217, 155, 78, 0.28)",
        color: "#E8B878",
      }}
    >
      Needs you
    </span>
  );
}

/**
 * Smoothly rotating arc spinner for actively working agents / workspaces.
 */
export function WorkingSpinner({
  size = 12,
  color = "var(--wb-accent)",
  title = "Working...",
}: {
  size?: number;
  color?: string;
  title?: string;
}) {
  return (
    <span
      className="inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size, color }}
      title={title}
      aria-label={title}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        className="wb-spinner"
      >
        <circle
          cx="8"
          cy="8"
          r="5.5"
          stroke="currentColor"
          strokeOpacity="0.22"
          strokeWidth="2"
        />
        <path
          d="M8 2.5A5.5 5.5 0 0 1 13.5 8"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

/**
 * Crisp live status indicator across tabs, sidebar rows, and pane headers:
 * - blocked  -> warm amber "Needs you" pill (or pulsing amber dot in compact tabs)
 * - working  -> smoothly animating arc spinner (never a static icon or green dot)
 * - errored  -> rose-red error dot
 * - stopped  -> subtle hollow ring (exited / inactive)
 * - idle     -> quiet steady dot (alive & ready for input)
 */
export function AgentStatusBadge({
  session,
  showPill = true,
  preferDot = false,
}: {
  session: SessionDto;
  showPill?: boolean;
  preferDot?: boolean;
}) {
  if (session.activity === "blocked") {
    if (showPill && !preferDot) {
      return <NeedsYouPill />;
    }
    return (
      <span
        className="relative inline-flex items-center justify-center w-2 h-2 shrink-0"
        title={session.blocked_reason || "Needs your input"}
      >
        <span
          className="absolute inset-0 rounded-full wb-dot-blocked-ring"
          style={{ backgroundColor: "rgba(232, 184, 120, 0.55)" }}
        />
        <span
          className="relative w-1.5 h-1.5 rounded-full"
          style={{
            backgroundColor: "#E8B878",
            boxShadow: "0 0 6px rgba(232, 184, 120, 0.65)",
          }}
        />
      </span>
    );
  }

  if (session.activity === "working") {
    return <WorkingSpinner size={preferDot ? 11 : 12} title="Working..." />;
  }

  if (session.status === "errored") {
    return (
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{
          backgroundColor: "var(--wb-error)",
          boxShadow: "0 0 5px color-mix(in srgb, var(--wb-error) 55%, transparent)",
        }}
        title="Exited with error"
      />
    );
  }

  if (session.status === "stopped" || session.activity === "stopped") {
    return (
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0 border"
        style={{
          borderColor: "var(--wb-fg-faint)",
          opacity: 0.55,
        }}
        title="Stopped"
      />
    );
  }

  // Alive & idle (ready for input) — quiet steady dot, never a frozen spinner.
  return (
    <span
      className="w-1.5 h-1.5 rounded-full shrink-0"
      style={{
        backgroundColor: session.is_terminal
          ? "rgba(149, 153, 171, 0.42)"
          : "rgba(74, 222, 128, 0.62)",
      }}
      title="Ready (idle)"
    />
  );
}

function formatDiffCount(n: number): string {
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/**
 * High-contrast `+insertions` / `-deletions` pill with a subtle proportional
 * green/red bottom bar so repo change magnitude is legible at a glance on dark
 * translucent glass surfaces.
 */
export function DiffStatBadge({
  stat,
  className = "",
  showBar = true,
}: {
  stat?: DiffStatDto | null;
  className?: string;
  showBar?: boolean;
}) {
  if (!stat) return null;
  const ins = stat.insertions ?? 0;
  const del = stat.deletions ?? 0;
  if (ins === 0 && del === 0) return null;

  const total = ins + del;
  const insPct = total > 0 ? Math.round((ins / total) * 100) : 0;
  const files = stat.files_changed ?? 0;
  const tooltip = [
    files > 0 ? `${files} ${files === 1 ? "file" : "files"} changed` : "Uncommitted changes",
    `+${ins.toLocaleString()} / -${del.toLocaleString()}`,
  ].join(" · ");

  return (
    <span
      className={`relative inline-flex items-center gap-1.5 px-1.5 py-[2px] rounded-[5px] border font-mono text-[10.5px] font-semibold tabular-nums leading-none tracking-[-0.02em] overflow-hidden shrink-0 ${className}`}
      style={{
        backgroundColor: "rgba(0, 0, 0, 0.34)",
        borderColor: "rgba(255, 255, 255, 0.09)",
      }}
      title={tooltip}
    >
      {ins > 0 && (
        <span style={{ color: "var(--wb-success)" }}>+{formatDiffCount(ins)}</span>
      )}
      {del > 0 && (
        <span style={{ color: "var(--wb-error)" }}>-{formatDiffCount(del)}</span>
      )}
      {showBar && (
        <span
          className="pointer-events-none absolute left-0 right-0 bottom-0 h-[1.5px] flex"
          aria-hidden="true"
        >
          {ins > 0 && (
            <span
              style={{
                width: `${insPct}%`,
                backgroundColor: "var(--wb-success)",
                opacity: 0.7,
              }}
            />
          )}
          {del > 0 && (
            <span
              style={{
                width: `${100 - insPct}%`,
                backgroundColor: "var(--wb-error)",
                opacity: 0.75,
              }}
            />
          )}
        </span>
      )}
    </span>
  );
}
