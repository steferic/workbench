export type SplitDirection = "horizontal" | "vertical";

export interface PaneNode {
  type: "pane";
  id: string;
  sessionId: string;
  /** The other Mac its session is on, so the pane waits for that Mac. */
  machine?: string;
}

export interface SplitNode {
  type: "split";
  id: string;
  direction: SplitDirection;
  ratio: number;
  first: LayoutNode;
  second: LayoutNode;
}

export type LayoutNode = PaneNode | SplitNode;

const STORAGE_KEY = "workbench.desktop.layouts.v1";

let idCounter = 1;
export function nextLayoutId(prefix: "pane" | "split"): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function createSinglePane(sessionId: string): PaneNode {
  return {
    type: "pane",
    id: nextLayoutId("pane"),
    sessionId,
  };
}

/**
 * Build an initial binary split tree from a main session + legacy pinned
 * terminals (main on left, pinned terminals stacked vertically on the right).
 */
export function buildDefaultLayout(
  mainSessionId: string,
  pinnedSessionIds: string[],
): LayoutNode {
  const uniquePinned = pinnedSessionIds.filter((id) => id !== mainSessionId);
  if (uniquePinned.length === 0) {
    return createSinglePane(mainSessionId);
  }
  let right: LayoutNode = createSinglePane(uniquePinned[uniquePinned.length - 1]);
  for (let i = uniquePinned.length - 2; i >= 0; i--) {
    const remaining = uniquePinned.length - i;
    right = {
      type: "split",
      id: nextLayoutId("split"),
      direction: "vertical",
      ratio: 1 / remaining,
      first: createSinglePane(uniquePinned[i]),
      second: right,
    };
  }
  return {
    type: "split",
    id: nextLayoutId("split"),
    direction: "horizontal",
    ratio: 0.56,
    first: createSinglePane(mainSessionId),
    second: right,
  };
}

export function splitPane(
  tree: LayoutNode,
  targetPaneId: string,
  direction: SplitDirection,
  newSessionId: string,
  ratio = 0.5,
  machine?: string,
): { tree: LayoutNode; newPaneId: string } {
  const newPane: PaneNode = { ...createSinglePane(newSessionId), ...(machine && { machine }) };
  let inserted = false;

  const visit = (node: LayoutNode): LayoutNode => {
    if (node.type === "pane") {
      if (node.id === targetPaneId) {
        inserted = true;
        return {
          type: "split",
          id: nextLayoutId("split"),
          direction,
          ratio: clampRatio(ratio),
          first: node,
          second: newPane,
        };
      }
      return node;
    }
    const nextFirst = visit(node.first);
    const nextSecond = visit(node.second);
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return { ...node, first: nextFirst, second: nextSecond };
  };

  let nextTree = visit(tree);
  if (!inserted) {
    // Fallback: split root if target pane wasn't found.
    nextTree = {
      type: "split",
      id: nextLayoutId("split"),
      direction,
      ratio: clampRatio(ratio),
      first: tree,
      second: newPane,
    };
  }
  return { tree: nextTree, newPaneId: newPane.id };
}

export function closePane(tree: LayoutNode, targetPaneId: string): LayoutNode | null {
  if (tree.type === "pane") {
    return tree.id === targetPaneId ? null : tree;
  }
  const nextFirst = closePane(tree.first, targetPaneId);
  const nextSecond = closePane(tree.second, targetPaneId);
  if (nextFirst === null) return nextSecond;
  if (nextSecond === null) return nextFirst;
  if (nextFirst === tree.first && nextSecond === tree.second) return tree;
  return { ...tree, first: nextFirst, second: nextSecond };
}

export function updateRatio(
  tree: LayoutNode,
  splitId: string,
  ratio: number,
): LayoutNode {
  if (tree.type === "pane") return tree;
  if (tree.id === splitId) {
    return { ...tree, ratio: clampRatio(ratio) };
  }
  const nextFirst = updateRatio(tree.first, splitId, ratio);
  const nextSecond = updateRatio(tree.second, splitId, ratio);
  if (nextFirst === tree.first && nextSecond === tree.second) return tree;
  return { ...tree, first: nextFirst, second: nextSecond };
}

export function setPaneSession(
  tree: LayoutNode,
  paneId: string,
  sessionId: string,
): LayoutNode {
  if (tree.type === "pane") {
    return tree.id === paneId ? { type: "pane", id: tree.id, sessionId } : tree;
  }
  const nextFirst = setPaneSession(tree.first, paneId, sessionId);
  const nextSecond = setPaneSession(tree.second, paneId, sessionId);
  if (nextFirst === tree.first && nextSecond === tree.second) return tree;
  return { ...tree, first: nextFirst, second: nextSecond };
}

export function findPaneById(tree: LayoutNode, paneId: string): PaneNode | null {
  if (tree.type === "pane") {
    return tree.id === paneId ? tree : null;
  }
  return findPaneById(tree.first, paneId) ?? findPaneById(tree.second, paneId);
}

export function findPaneBySession(tree: LayoutNode, sessionId: string): PaneNode | null {
  if (tree.type === "pane") {
    return tree.sessionId === sessionId ? tree : null;
  }
  return (
    findPaneBySession(tree.first, sessionId) ?? findPaneBySession(tree.second, sessionId)
  );
}

export function findFirstPane(tree: LayoutNode): PaneNode {
  if (tree.type === "pane") return tree;
  return findFirstPane(tree.first);
}

export function collectPanes(tree: LayoutNode): PaneNode[] {
  if (tree.type === "pane") return [tree];
  return [...collectPanes(tree.first), ...collectPanes(tree.second)];
}

export function countPanes(tree: LayoutNode | null): number {
  if (!tree) return 0;
  if (tree.type === "pane") return 1;
  return countPanes(tree.first) + countPanes(tree.second);
}

/**
 * Remove panes pointing to deleted sessions and collapse empty splits.
 * Falls back to a single pane if all referenced sessions disappeared.
 */
export function reconcileLayout(
  tree: LayoutNode | null,
  validSessionIds: Set<string>,
  fallbackSessionId: string | null,
  /** Macs whose sessions are not known yet; their panes stay. */
  awaited: Set<string> = new Set(),
): LayoutNode | null {
  const prune = (node: LayoutNode): LayoutNode | null => {
    if (node.type === "pane") {
      return validSessionIds.has(node.sessionId) || (node.machine && awaited.has(node.machine))
        ? node
        : null;
    }
    const nextFirst = prune(node.first);
    const nextSecond = prune(node.second);
    if (nextFirst === null) return nextSecond;
    if (nextSecond === null) return nextFirst;
    if (nextFirst === node.first && nextSecond === node.second) return node;
    return { ...node, first: nextFirst, second: nextSecond };
  };

  if (tree) {
    const pruned = prune(tree);
    if (pruned) return pruned;
  }
  if (fallbackSessionId && validSessionIds.has(fallbackSessionId)) {
    return createSinglePane(fallbackSessionId);
  }
  return null;
}

export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.max(0.15, Math.min(0.85, ratio));
}

function isValidLayoutNode(value: unknown): value is LayoutNode {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (v.type === "pane") {
    return typeof v.id === "string" && typeof v.sessionId === "string";
  }
  if (v.type === "split") {
    return (
      typeof v.id === "string" &&
      (v.direction === "horizontal" || v.direction === "vertical") &&
      typeof v.ratio === "number" &&
      isValidLayoutNode(v.first) &&
      isValidLayoutNode(v.second)
    );
  }
  return false;
}

export function loadSavedLayouts(): Record<string, LayoutNode> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const valid: Record<string, LayoutNode> = {};
    for (const [wsId, node] of Object.entries(parsed)) {
      if (isValidLayoutNode(node)) {
        valid[wsId] = node;
      }
    }
    return valid;
  } catch {
    return {};
  }
}

export function saveLayouts(layouts: Record<string, LayoutNode>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layouts));
  } catch {
    // ignore storage quota errors
  }
}
