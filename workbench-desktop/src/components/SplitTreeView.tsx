import { useRef } from "react";
import type { SessionDto, ThemePaletteDto, MachineView } from "../types";
import type { LayoutNode, SplitDirection } from "../lib/layout";
import { TerminalPane } from "./TerminalPane";

interface SplitTreeViewProps {
  node: LayoutNode;
  sessionsById: Map<string, SessionDto>;
  pathFor: (session: SessionDto) => string | undefined;
  machineFor: (name: string) => MachineView | undefined;
  theme: ThemePaletteDto;
  focusedPaneId: string | null;
  autoFocusTerminal?: boolean;
  isSinglePane: boolean;
  singlePaneViewMode?: "terminal" | "thread" | "diff";
  onSinglePaneViewModeChange?: (mode: "terminal" | "thread" | "diff") => void;
  onFocusPane: (paneId: string, sessionId: string) => void;
  onSplitPane: (paneId: string, direction: SplitDirection) => void;
  onClosePane: (paneId: string) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
}

export function SplitTreeView({
  node,
  sessionsById,
  pathFor,
  machineFor,
  theme,
  focusedPaneId,
  autoFocusTerminal = true,
  isSinglePane,
  singlePaneViewMode,
  onSinglePaneViewModeChange,
  onFocusPane,
  onSplitPane,
  onClosePane,
  onResizeSplit,
}: SplitTreeViewProps) {
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  if (node.type === "pane") {
    const session = sessionsById.get(node.sessionId);
    if (!session) {
      if (!node.machine) return null;
      return (
        <div
          className="h-full w-full rounded-[10px] border flex flex-col items-center justify-center gap-2 text-xs"
          style={{
            backgroundColor: "var(--wb-pane-bg)",
            borderColor: "var(--wb-border)",
            color: "var(--wb-fg-dim)",
          }}
        >
          <span>Waiting for {node.machine}…</span>
          <button
            type="button"
            onClick={() => onClosePane(node.id)}
            className="wb-hover px-2 py-1 rounded-md"
          >
            Close pane
          </button>
        </div>
      );
    }
    return (
      <div className="h-full w-full min-w-0 min-h-0">
        <TerminalPane
          key={session.id}
          session={session}
          workspacePath={pathFor(session)}
          machine={session.machine ? machineFor(session.machine) : undefined}
          theme={theme}
          focused={focusedPaneId === node.id}
          autoFocusTerminal={autoFocusTerminal}
          singlePane={isSinglePane}
          viewMode={isSinglePane ? singlePaneViewMode : undefined}
          onViewModeChange={isSinglePane ? onSinglePaneViewModeChange : undefined}
          onFocus={() => onFocusPane(node.id, session.id)}
          onSplitRight={() => onSplitPane(node.id, "horizontal")}
          onSplitDown={() => onSplitPane(node.id, "vertical")}
          onClosePane={!isSinglePane ? () => onClosePane(node.id) : undefined}
        />
      </div>
    );
  }

  const isHorizontal = node.direction === "horizontal";

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;

    const onMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const raw = isHorizontal
        ? (ev.clientX - rect.left) / Math.max(rect.width, 1)
        : (ev.clientY - rect.top) / Math.max(rect.height, 1);
      onResizeSplit(node.id, Math.max(0.15, Math.min(0.85, raw)));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.body.style.cursor = isHorizontal ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div
      ref={splitContainerRef}
      className={`h-full w-full min-w-0 min-h-0 flex ${
        isHorizontal ? "flex-row" : "flex-col"
      } overflow-hidden`}
    >
      <div
        className="min-w-0 min-h-0 shrink-0"
        style={
          isHorizontal
            ? { width: `calc(${node.ratio * 100}% - 4px)`, height: "100%" }
            : { height: `calc(${node.ratio * 100}% - 4px)`, width: "100%" }
        }
      >
        <SplitTreeView
          node={node.first}
          sessionsById={sessionsById}
          pathFor={pathFor}
          machineFor={machineFor}
          theme={theme}
          focusedPaneId={focusedPaneId}
          autoFocusTerminal={autoFocusTerminal}
          isSinglePane={false}
          onFocusPane={onFocusPane}
          onSplitPane={onSplitPane}
          onClosePane={onClosePane}
          onResizeSplit={onResizeSplit}
        />
      </div>

      {/* Interactive Split Divider (double-click resets to 50/50) */}
      <div
        onMouseDown={startResize}
        onDoubleClick={() => onResizeSplit(node.id, 0.5)}
        className={`shrink-0 group flex items-center justify-center z-10 ${
          isHorizontal ? "w-2 cursor-col-resize" : "h-2 cursor-row-resize"
        }`}
        title="Drag to resize · Double-click to equalize"
      >
        <div
          className={`rounded-full opacity-0 group-hover:opacity-100 transition-opacity ${
            isHorizontal ? "w-[2px] h-full" : "h-[2px] w-full"
          }`}
          style={{ backgroundColor: "var(--wb-accent)" }}
        />
      </div>

      <div className="flex-1 min-w-0 min-h-0">
        <SplitTreeView
          node={node.second}
          sessionsById={sessionsById}
          pathFor={pathFor}
          machineFor={machineFor}
          theme={theme}
          focusedPaneId={focusedPaneId}
          autoFocusTerminal={autoFocusTerminal}
          isSinglePane={false}
          onFocusPane={onFocusPane}
          onSplitPane={onSplitPane}
          onClosePane={onClosePane}
          onResizeSplit={onResizeSplit}
        />
      </div>
    </div>
  );
}
