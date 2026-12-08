import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { PatchDiff } from "@pierre/diffs/react";
import type { DiffLineAnnotation, FileDiffOptions, SelectedLineRange } from "@pierre/diffs/react";
import { MessageSquare } from "lucide-react";
import type { DiffFileDto, StagedReviewComment } from "../types";
import { filePatch, type DiffSide } from "../lib/diffPatch";

export type DiffStyle = "unified" | "split";

/** Where an open comment composer sits: a line range on one or two sides. */
export interface CommentRange {
  start: number;
  side: DiffSide;
  end: number;
  endSide: DiffSide;
}

type ReviewAnnotation = { kind: "composer" } | { kind: "staged"; comment: StagedReviewComment };

interface ReviewFileDiffProps {
  file: DiffFileDto;
  diffStyle: DiffStyle;
  wrap: boolean;
  /** Comments already staged on this file, shown under their lines. */
  staged: StagedReviewComment[];
  /** The range the composer is open on, if it is open on this file. */
  composer: CommentRange | null;
  /** Renders the composer form; placed under the range's last line. */
  renderComposer: () => ReactNode;
  /** The gutter "+" was clicked on a line, or on the selected lines. */
  onComment: (range: CommentRange) => void;
}

const MONO =
  '"SF Mono", "JetBrains Mono", "MesloLGS NF", "IBM Plex Mono", "Fira Code", Menlo, Monaco, monospace';

/** Follows the app theme, which toggles `dark` on <html>. */
function useIsDark(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const el = document.documentElement;
    const obs = new MutationObserver(() => setDark(el.classList.contains("dark")));
    obs.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

function toRange(r: SelectedLineRange): CommentRange {
  const side = r.side ?? "additions";
  return { start: r.start, side, end: r.end, endSide: r.endSide ?? side };
}

export function ReviewFileDiff({
  file,
  diffStyle,
  wrap,
  staged,
  composer,
  renderComposer,
  onComment,
}: ReviewFileDiffProps) {
  const isDark = useIsDark();
  const patch = useMemo(() => filePatch(file), [file]);
  const [selection, setSelection] = useState<SelectedLineRange | null>(null);
  // Options are compared by identity; a fresh callback each render would
  // re-render the whole diff on every keystroke in the comment box.
  const onCommentRef = useRef(onComment);
  onCommentRef.current = onComment;

  useEffect(() => setSelection(null), [file.path]);

  const options = useMemo<FileDiffOptions<ReviewAnnotation, undefined>>(
    () => ({
      theme: { dark: "pierre-dark", light: "pierre-light" },
      themeType: isDark ? "dark" : "light",
      diffStyle,
      overflow: wrap ? "wrap" : "scroll",
      lineDiffType: "word",
      disableFileHeader: true,
      enableLineSelection: true,
      enableGutterUtility: true,
      lineHoverHighlight: "both",
      onLineSelected: setSelection,
      onGutterUtilityClick: (range) => onCommentRef.current(toRange(range)),
    }),
    [isDark, diffStyle, wrap],
  );

  const annotations = useMemo(() => {
    const list: DiffLineAnnotation<ReviewAnnotation>[] = staged.map((c) => ({
      side: c.side ?? "additions",
      lineNumber: c.line_end ?? c.line_start,
      metadata: { kind: "staged", comment: c },
    }));
    if (composer) {
      list.push({
        side: composer.endSide,
        lineNumber: composer.end,
        metadata: { kind: "composer" },
      });
    }
    return list;
  }, [staged, composer]);

  // While composing, keep the commented lines highlighted.
  const selectedLines: SelectedLineRange | null = composer
    ? { start: composer.start, side: composer.side, end: composer.end, endSide: composer.endSide }
    : selection;

  return (
    <PatchDiff<ReviewAnnotation, undefined>
      patch={patch}
      options={options}
      lineAnnotations={annotations}
      selectedLines={selectedLines}
      renderAnnotation={(a) =>
        a.metadata.kind === "composer" ? (
          renderComposer()
        ) : (
          <StagedNote comment={a.metadata.comment} />
        )
      }
      style={
        {
          "--diffs-font-family": MONO,
          "--diffs-header-font-family": MONO,
          "--diffs-font-size": "11.5px",
          "--diffs-line-height": "19px",
        } as CSSProperties
      }
    />
  );
}

function StagedNote({ comment }: { comment: StagedReviewComment }) {
  return (
    <div
      className="mx-2 my-1.5 px-2.5 py-1.5 rounded border font-sans text-[11px] flex gap-1.5 items-start"
      style={{
        backgroundColor: "color-mix(in srgb, var(--wb-accent) 10%, var(--wb-surface))",
        borderColor: "color-mix(in srgb, var(--wb-accent) 45%, transparent)",
        color: "var(--wb-fg)",
      }}
    >
      <MessageSquare className="w-3.5 h-3.5 shrink-0 mt-px" style={{ color: "var(--wb-accent)" }} />
      <span className="whitespace-pre-wrap">{comment.comment}</span>
    </div>
  );
}
