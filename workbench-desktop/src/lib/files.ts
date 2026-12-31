import { isTauriEnv } from "./daemon";

export function shellEscapePath(path: string): string {
  if (/^[a-zA-Z0-9._/@:+-]+$/.test(path)) return path;
  return `'${path.replace(/'/g, "'\\''")}'`;
}

export function basename(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|tiff?|heic|avif|svg)$/i.test(path);
}

/**
 * Hit-test a Tauri v2 `PhysicalPosition` against a DOM element's logical
 * `DOMRect`. On macOS Retina / HiDPI displays, Tauri reports physical pixels
 * while `getBoundingClientRect()` returns CSS logical pixels.
 */
export function isPhysicalPointInElement(
  pos: { x: number; y: number },
  el: HTMLElement | null,
): boolean {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const dpr = window.devicePixelRatio || 1;
  const zoom = (window as Window & { __wbZoom?: number }).__wbZoom || 1;
  const lx = pos.x / (dpr * zoom);
  const ly = pos.y / (dpr * zoom);
  return lx >= rect.left && lx <= rect.right && ly >= rect.top && ly <= rect.bottom;
}

/** The Mac in the sidebar under a drag, which then is no drop on a terminal. */
export function macAtPhysicalPoint(pos: { x: number; y: number }): string | null {
  for (const el of document.querySelectorAll<HTMLElement>("[data-drop-mac]")) {
    if (isPhysicalPointInElement(pos, el)) return el.dataset.dropMac ?? null;
  }
  return null;
}

export async function saveBlobAsTempImage(blob: Blob): Promise<string | null> {
  if (!isTauriEnv()) return null;
  try {
    const mime = blob.type || "image/png";
    const ext = mime.includes("jpeg")
      ? "jpg"
      : mime.includes("webp")
        ? "webp"
        : mime.includes("gif")
          ? "gif"
          : "png";
    const buf = await blob.arrayBuffer();
    const bytes = Array.from(new Uint8Array(buf));
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<string>("save_temp_image", { bytes, ext });
  } catch {
    return null;
  }
}

export async function readClipboardImagePath(): Promise<string | null> {
  if (!isTauriEnv() || !navigator.clipboard?.read) return null;
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imgType = item.types.find((t) => t.startsWith("image/"));
      if (imgType) {
        const blob = await item.getType(imgType);
        return await saveBlobAsTempImage(blob);
      }
    }
  } catch {
    // clipboard permission denied or no image present
  }
  return null;
}

export interface NativeClipboardContent {
  text: string | null;
  imagePath: string | null;
}

/**
 * Write UTF-8 text to the OS clipboard. Inside Tauri desktop we invoke the
 * native Rust command (`pbcopy` on macOS) so WKWebView never rejects
 * `navigator.clipboard.writeText()` with `NotAllowedError`.
 */
export async function nativeCopyText(text: string): Promise<boolean> {
  if (!text) return false;
  if (isTauriEnv()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("clipboard_write_text", { text });
      return true;
    } catch {
      // Fall through to Web Clipboard API below
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Legacy DOM fallback for non-secure contexts
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

/**
 * Read text or a clipboard screenshot image path from the OS clipboard.
 * Uses the native Rust command (`pbpaste` + AppleScript PNG extraction on macOS)
 * under Tauri so WKWebView never blocks paste or shows Safari paste popups.
 */
export async function nativeReadClipboard(): Promise<NativeClipboardContent> {
  if (isTauriEnv()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<{ text?: string | null; image_path?: string | null }>(
        "clipboard_read",
      );
      return {
        text: res.text ?? null,
        imagePath: res.image_path ?? null,
      };
    } catch {
      // Fall through to browser API below
    }
  }
  try {
    const text = await navigator.clipboard.readText();
    if (text) return { text, imagePath: null };
  } catch {
    // ignore
  }
  const imagePath = await readClipboardImagePath();
  return { text: null, imagePath };
}
