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
  const lx = pos.x / dpr;
  const ly = pos.y / dpr;
  return lx >= rect.left && lx <= rect.right && ly >= rect.top && ly <= rect.bottom;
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
