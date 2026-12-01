// A tab's terminals side by side or stacked, each split's share dragged by the
// line between its parts; letting go keeps the new shares.

import { type ReactNode, useRef, useState } from "react";
import type { Layout } from "../src/layout.js";

/** The least share a part keeps, so none is dragged away. */
const LEAST = 0.08;

export function SplitView({
  layout,
  pane,
  onResize,
  path = [],
}: {
  layout: Layout;
  pane(id: string): ReactNode;
  onResize(path: readonly number[], shares: readonly number[]): void;
  path?: readonly number[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<number[] | undefined>();
  // Shares the arrow keys moved, kept once the key is let go or focus leaves:
  // a held key repeats, and each save is flushed to the drive.
  const [nudged, setNudged] = useState<number[] | undefined>();
  if ("terminal" in layout) return <>{pane(layout.terminal)}</>;
  const moved = dragging ?? nudged;
  const sizes =
    moved?.length === layout.children.length ? moved : layout.children.map((child) => child.share);
  const across = layout.split === "right";
  const backKey = across ? "ArrowLeft" : "ArrowUp";
  const forwardKey = across ? "ArrowRight" : "ArrowDown";

  const keepNudge = () => {
    if (!nudged) return;
    setNudged(undefined);
    if (nudged.length === layout.children.length) onResize(path, nudged);
  };

  const drag = (edge: number) => (start: React.PointerEvent<HTMLDivElement>) => {
    const element = box.current;
    if (!element) return;
    start.preventDefault();
    setNudged(undefined);
    const handle = start.currentTarget;
    handle.setPointerCapture(start.pointerId);
    const total = across ? element.clientWidth : element.clientHeight;
    const from = across ? start.clientX : start.clientY;
    const before = layout.children.map((child) => child.share);
    let now = before;
    const move = (event: PointerEvent) => {
      const moved = ((across ? event.clientX : event.clientY) - from) / total;
      const pair = (before[edge] ?? 0) + (before[edge + 1] ?? 0);
      const left = Math.min(pair - LEAST, Math.max(LEAST, (before[edge] ?? 0) + moved));
      now = before.map((size, index) =>
        index === edge ? left : index === edge + 1 ? pair - left : size,
      );
      setDragging(now);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      setDragging(undefined);
      if (now !== before) onResize(path, now);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  const nudge = (edge: number) => (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === backKey ? -0.05 : event.key === forwardKey ? 0.05 : 0;
    if (!step) return;
    event.preventDefault();
    const pair = (sizes[edge] ?? 0) + (sizes[edge + 1] ?? 0);
    const left = Math.min(pair - LEAST, Math.max(LEAST, (sizes[edge] ?? 0) + step));
    if (left === sizes[edge]) return;
    setNudged(
      sizes.map((size, index) => (index === edge ? left : index === edge + 1 ? pair - left : size)),
    );
  };

  const endNudge = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === backKey || event.key === forwardKey) keepNudge();
  };

  return (
    <div
      ref={box}
      className={`terminal-split ${across ? "across" : "down"}${dragging ? " dragging" : ""}`}
    >
      {layout.children.map(({ layout: part }, index) => {
        const key = "terminal" in part ? part.terminal : `split-${index}`;
        return (
          <div key={key} className="terminal-split-part" style={{ flexGrow: sizes[index] ?? 1 }}>
            {index > 0 && (
              // biome-ignore lint/a11y/useSemanticElements: a draggable divider; <hr> can't take focus or keys.
              <div
                role="separator"
                tabIndex={0}
                aria-orientation={across ? "vertical" : "horizontal"}
                aria-label="Resize"
                aria-valuenow={Math.round((sizes[index - 1] ?? 0) * 100)}
                className="terminal-split-edge"
                onPointerDown={drag(index - 1)}
                onKeyDown={nudge(index - 1)}
                onKeyUp={endNudge}
                onBlur={keepNudge}
              />
            )}
            <SplitView layout={part} pane={pane} onResize={onResize} path={[...path, index]} />
          </div>
        );
      })}
    </div>
  );
}
