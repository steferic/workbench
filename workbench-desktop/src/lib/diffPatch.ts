import type { DiffFileDto, DiffLineDto } from "../types";

export type DiffSide = "additions" | "deletions";

/**
 * Rebuild a unified patch for one file from the daemon's parsed hunks, for
 * `@pierre/diffs` to render. Hunk headers are recounted from the lines we
 * actually hold: a truncated diff ends mid-hunk, and a header that promises
 * more lines than follow would not parse.
 */
export function filePatch(file: DiffFileDto): string {
  const p = file.path;
  const added = file.status === "added" || file.status === "untracked";
  const deleted = file.status === "deleted";
  const out = [`diff --git a/${p} b/${p}`];
  if (added) out.push("new file mode 100644");
  if (deleted) out.push("deleted file mode 100644");
  out.push(added ? "--- /dev/null" : `--- a/${p}`);
  out.push(deleted ? "+++ /dev/null" : `+++ b/${p}`);

  for (const hunk of file.hunks) {
    let oldCount = 0;
    let newCount = 0;
    for (const line of hunk.lines) {
      if (line.kind !== "add") oldCount++;
      if (line.kind !== "del") newCount++;
    }
    // Keep git's section heading (" fn foo()"), not our synthetic "(new file)".
    const heading = hunk.header.replace(/^@@[^@]*@@/, "").replace(/^ \(new file\)$/, "");
    out.push(`@@ -${hunk.old_start},${oldCount} +${hunk.new_start},${newCount} @@${heading}`);
    for (const line of hunk.lines) {
      out.push((line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ") + line.text);
    }
  }
  return out.join("\n") + "\n";
}

function lineOn(line: DiffLineDto, side: DiffSide): number | null {
  if (side === "additions") return line.kind === "del" ? null : line.new_line;
  return line.kind === "add" ? null : line.old_line;
}

/**
 * The text of the diff lines from (start, startSide) through (end, endSide),
 * in diff order: what a review comment on that range quotes.
 */
export function rangeSnippet(
  file: DiffFileDto,
  start: number,
  startSide: DiffSide,
  end: number,
  endSide: DiffSide,
): string {
  const lines = file.hunks.flatMap((h) => h.lines);
  const at = (n: number, side: DiffSide) => lines.findIndex((l) => lineOn(l, side) === n);
  let from = at(start, startSide);
  let to = at(end, endSide);
  if (from < 0 && to < 0) return "";
  if (from < 0) from = to;
  if (to < 0) to = from;
  if (from > to) [from, to] = [to, from];
  return lines
    .slice(from, to + 1)
    .map((l) => l.text)
    .join("\n");
}
