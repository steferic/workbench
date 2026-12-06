/**
 * DEC Mode 2026 Synchronized Output framer for xterm.js.
 *
 * Terminal apps (Claude Code, Codex, Neovim, and our own server-side VT
 * snapshot replay) bracket atomic screen redraws with:
 *   CSI ? 2026 h  (0x1b [ ? 2 0 2 6 h) — begin synchronized update
 *   CSI ? 2026 l  (0x1b [ ? 2 0 2 6 l) — end synchronized update
 *
 * Buffering everything between begin and end and flushing in a single
 * `term.write(...)` call prevents half-drawn TUI frames, cursor flicker, and
 * torn diffs in WKWebView. A 24ms safety timer guarantees we never stall if an
 * application opens a sync frame and never closes it.
 */

const BEGIN_SEQ = new Uint8Array([0x1b, 0x5b, 0x3f, 0x32, 0x30, 0x32, 0x36, 0x68]); // \x1b[?2026h
const END_SEQ = new Uint8Array([0x1b, 0x5b, 0x3f, 0x32, 0x30, 0x32, 0x36, 0x6c]);   // \x1b[?2026l
const SEQ_LEN = 8;
const SAFETY_FLUSH_MS = 24;

function findMarker(buf: Uint8Array, from: number, target: Uint8Array): number {
  const limit = buf.length - target.length;
  outer: for (let i = from; i <= limit; i++) {
    if (buf[i] !== 0x1b) continue;
    for (let j = 1; j < target.length; j++) {
      if (buf[i + j] !== target[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * If `buf` ends with a partial prefix of `BEGIN_SEQ` or `END_SEQ` (length 1..7),
 * return how many trailing bytes should be held back for the next chunk.
 */
function trailingPartialPrefixLen(buf: Uint8Array, target: Uint8Array): number {
  const maxCheck = Math.min(buf.length, SEQ_LEN - 1);
  for (let len = maxCheck; len >= 1; len--) {
    const start = buf.length - len;
    let match = true;
    for (let j = 0; j < len; j++) {
      if (buf[start + j] !== target[j]) {
        match = false;
        break;
      }
    }
    if (match) return len;
  }
  return 0;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export class SyncOutputFramer {
  private inSync = false;
  private syncChunks: Uint8Array[] = [];
  private carry: Uint8Array | null = null;
  private flushTimer: number | null = null;
  private readonly emit: (bytes: Uint8Array) => void;

  constructor(emit: (bytes: Uint8Array) => void) {
    this.emit = emit;
  }

  push(chunk: Uint8Array): void {
    if (chunk.length === 0) return;

    const data = this.carry ? concatBytes([this.carry, chunk]) : chunk;
    this.carry = null;

    let pos = 0;
    while (pos < data.length) {
      if (!this.inSync) {
        const beginIdx = findMarker(data, pos, BEGIN_SEQ);
        if (beginIdx !== -1) {
          if (beginIdx > pos) {
            this.emit(data.subarray(pos, beginIdx));
          }
          this.inSync = true;
          this.syncChunks = [];
          this.armSafetyTimer();
          pos = beginIdx + SEQ_LEN;
        } else {
          const rest = data.subarray(pos);
          const partial = trailingPartialPrefixLen(rest, BEGIN_SEQ);
          if (partial > 0) {
            const emitEnd = rest.length - partial;
            if (emitEnd > 0) {
              this.emit(rest.subarray(0, emitEnd));
            }
            this.carry = rest.slice(emitEnd);
          } else {
            this.emit(rest);
          }
          return;
        }
      } else {
        const endIdx = findMarker(data, pos, END_SEQ);
        if (endIdx !== -1) {
          if (endIdx > pos) {
            this.syncChunks.push(data.slice(pos, endIdx));
          }
          this.flushSync();
          pos = endIdx + SEQ_LEN;
        } else {
          const rest = data.subarray(pos);
          const partial = trailingPartialPrefixLen(rest, END_SEQ);
          if (partial > 0) {
            const takeEnd = rest.length - partial;
            if (takeEnd > 0) {
              this.syncChunks.push(rest.slice(0, takeEnd));
            }
            this.carry = rest.slice(takeEnd);
          } else {
            this.syncChunks.push(rest.slice());
          }
          return;
        }
      }
    }
  }

  reset(): void {
    this.clearSafetyTimer();
    this.inSync = false;
    this.syncChunks = [];
    this.carry = null;
  }

  dispose(): void {
    this.flushSync();
    this.carry = null;
  }

  private armSafetyTimer(): void {
    this.clearSafetyTimer();
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = null;
      if (this.inSync) {
        this.flushSync(true);
      }
    }, SAFETY_FLUSH_MS);
  }

  private clearSafetyTimer(): void {
    if (this.flushTimer !== null) {
      window.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }

  private flushSync(includeCarry = false): void {
    this.clearSafetyTimer();
    this.inSync = false;
    if (includeCarry && this.carry) {
      this.syncChunks.push(this.carry);
      this.carry = null;
    }
    if (this.syncChunks.length === 0) return;
    const merged = concatBytes(this.syncChunks);
    this.syncChunks = [];
    if (merged.length > 0) {
      this.emit(merged);
    }
  }
}
