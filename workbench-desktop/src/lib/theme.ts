import type { ITheme } from "@xterm/xterm";
import type { ThemePaletteDto } from "../types";
import { isTauriEnv } from "./daemon";

export const DEFAULT_DARK_THEME: ThemePaletteDto = {
  name: "Dark",
  is_dark: true,
  bg: "#13141a",
  fg: "#eceff6",
  fg_dim: "#9599ab",
  fg_faint: "#636779",
  inactive: "#434656",
  border: "#232530",
  border_focused: "#8ea8f8",
  accent: "#8ea8f8",
  active: "#74c7ec",
  success: "#4ade80",
  warning: "#e8b878",
  error: "#f47885",
  info: "#7ea2f8",
  special: "#b692f6",
  command: "#e8a574",
  danger: "#f46b7a",
  on_accent: "#0d0e13",
  selection_bg: "#232530",
};

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  return [
    parseInt(clean.slice(0, 2), 16) || 0,
    parseInt(clean.slice(2, 4), 16) || 0,
    parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

function hexLuma(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return (r * 299 + g * 587 + b * 114) / 1000;
}

export function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = parseHex(hexA);
  const [r2, g2, b2] = parseHex(hexB);
  const r = Math.round(r1 * (1 - weightB) + r2 * weightB);
  const g = Math.round(g1 * (1 - weightB) + g2 * weightB);
  const b = Math.round(b1 * (1 - weightB) + b2 * weightB);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

export function hexAlpha(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Guard against older daemon binaries that serialized `Theme::DARK`'s
 * `Color::Reset` background as `#cccccc` (light grey) or older palettes.
 */
export function normalizeTheme(t: ThemePaletteDto): ThemePaletteDto {
  if (t.is_dark && hexLuma(t.bg) > 85) {
    return { ...DEFAULT_DARK_THEME, name: t.name };
  }
  if (
    t.name === "Dark" &&
    (t.border.toLowerCase() === "#5c6370" ||
      t.bg.toLowerCase() === "#0c0e13" ||
      t.bg.toLowerCase() === "#0d0e14")
  ) {
    return { ...DEFAULT_DARK_THEME, name: t.name };
  }
  return t;
}

let lastWindowTheme: "dark" | "light" | null = null;

function syncNativeWindowTheme(isDark: boolean) {
  if (!isTauriEnv()) return;
  const targetTheme: "dark" | "light" = isDark ? "dark" : "light";
  if (targetTheme === lastWindowTheme) return;
  lastWindowTheme = targetTheme;
  void import("@tauri-apps/api/window")
    .then(async ({ getCurrentWindow }) => {
      const win = getCurrentWindow();
      // Keep window background transparent so macOS NSVisualEffectView vibrancy shines through!
      await win.setTheme(targetTheme).catch(() => {});
    })
    .catch(() => {});
}

export function applyThemeCss(raw: ThemePaletteDto): ThemePaletteDto {
  const t = normalizeTheme(raw);
  const rootEl = document.documentElement;
  const root = rootEl.style;
  const inTauri = isTauriEnv();

  // Translucent glass layers when running inside native Tauri vibrancy window;
  // rich dark charcoal fallback when opened in a regular browser.
  const glassSidebar = t.is_dark
    ? inTauri
      ? hexAlpha(t.bg, 0.56)
      : mixHex(t.bg, "#000000", 0.22)
    : inTauri
      ? hexAlpha(t.bg, 0.72)
      : mixHex(t.bg, t.fg, 0.03);

  const glassShell = t.is_dark
    ? inTauri
      ? hexAlpha(t.bg, 0.44)
      : mixHex(t.bg, "#000000", 0.3)
    : inTauri
      ? hexAlpha(t.bg, 0.65)
      : mixHex(t.bg, t.fg, 0.05);

  const paneBg = t.is_dark
    ? inTauri
      ? hexAlpha(t.bg, 0.94)
      : t.bg
    : t.bg;

  const surface = t.is_dark
    ? mixHex(t.bg, t.fg, 0.04)
    : mixHex(t.bg, t.fg, 0.025);
  const surface2 = t.is_dark
    ? mixHex(t.bg, t.fg, 0.075)
    : mixHex(t.bg, t.fg, 0.06);
  const surfaceHover = t.is_dark
    ? "rgba(255, 255, 255, 0.055)"
    : "rgba(0, 0, 0, 0.045)";
  const border = t.is_dark
    ? "rgba(255, 255, 255, 0.072)"
    : "rgba(0, 0, 0, 0.085)";
  const borderStrong = t.is_dark
    ? "rgba(255, 255, 255, 0.125)"
    : "rgba(0, 0, 0, 0.15)";
  const borderFocused = hexAlpha(t.border_focused, t.is_dark ? 0.5 : 0.62);
  const selection = t.is_dark
    ? "rgba(255, 255, 255, 0.085)"
    : "rgba(0, 0, 0, 0.07)";

  root.colorScheme = t.is_dark ? "dark" : "light";
  rootEl.classList.toggle("dark", t.is_dark);

  root.setProperty("--wb-bg", t.bg);
  root.setProperty("--wb-pane-bg", paneBg);
  root.setProperty("--wb-sidebar", glassSidebar);
  root.setProperty("--wb-shell", glassShell);
  root.setProperty("--wb-surface", surface);
  root.setProperty("--wb-surface-2", surface2);
  root.setProperty("--wb-surface-hover", surfaceHover);
  root.setProperty("--wb-fg", t.fg);
  root.setProperty("--wb-fg-dim", t.fg_dim);
  root.setProperty("--wb-fg-faint", t.fg_faint);
  root.setProperty("--wb-inactive", t.inactive);
  root.setProperty("--wb-border", border);
  root.setProperty("--wb-border-strong", borderStrong);
  root.setProperty("--wb-border-focused", borderFocused);
  root.setProperty("--wb-accent", t.accent);
  root.setProperty("--wb-active", t.active);
  root.setProperty("--wb-success", t.success);
  root.setProperty("--wb-warning", t.warning);
  root.setProperty("--wb-error", t.error);
  root.setProperty("--wb-info", t.info);
  root.setProperty("--wb-special", t.special);
  root.setProperty("--wb-command", t.command);
  root.setProperty("--wb-danger", t.danger);
  root.setProperty("--wb-on-accent", t.on_accent);
  root.setProperty("--wb-selection", selection);

  syncNativeWindowTheme(t.is_dark);
  return t;
}

export function buildXtermTheme(raw: ThemePaletteDto): ITheme {
  const t = normalizeTheme(raw);
  if (t.is_dark) {
    return {
      background: t.bg,
      foreground: t.fg,
      cursor: t.fg,
      cursorAccent: t.bg,
      selectionBackground: hexAlpha(t.accent, 0.28),
      selectionInactiveBackground: hexAlpha(t.accent, 0.16),
      black: "#181920",
      red: t.error,
      green: t.success,
      yellow: t.warning,
      blue: t.accent,
      magenta: t.special,
      cyan: "#7cc6d6",
      white: t.fg,
      brightBlack: t.fg_faint,
      brightRed: "#f48794",
      brightGreen: "#7ee8a8",
      brightYellow: t.command,
      brightBlue: "#a6befc",
      brightMagenta: "#d2b8fa",
      brightCyan: "#9adce8",
      brightWhite: "#ffffff",
    };
  }
  return {
    background: t.bg,
    foreground: t.fg,
    cursor: t.accent,
    cursorAccent: t.bg,
    selectionBackground: hexAlpha(t.accent, 0.22),
    selectionInactiveBackground: hexAlpha(t.accent, 0.12),
    black: "#24292e",
    red: t.error,
    green: t.success,
    yellow: t.warning,
    blue: t.info,
    magenta: t.special,
    cyan: t.accent,
    white: "#d0d7de",
    brightBlack: t.fg_faint,
    brightRed: t.danger,
    brightGreen: t.success,
    brightYellow: t.command,
    brightBlue: t.info,
    brightMagenta: t.special,
    brightCyan: t.accent,
    brightWhite: "#ffffff",
  };
}
