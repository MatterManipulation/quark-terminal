// A finger drawn up or down a pane scrolls its terminal's scrollback, as any
// scroll view does under a finger: xterm.js draws its own scrollbar, which a
// wheel moves, and leaves a touch unhandled. The pane takes a drag only once
// it is plainly its own: one finger, gone further up or down than across, past
// a tap's jitter, toward lines there are. Anything else stays the browser's: a
// tap brings the keyboard, a pinch zooms, and at the scrollback's end the page
// that holds the pane scrolls on. A full-screen program (less, vim), or one that
// follows the mouse, scrolls itself: it gets the wheel a mouse would turn there,
// which xterm.js puts as the program asked, in mouse reports or arrow keys.

import type { IDisposable, Terminal } from "@xterm/xterm";

/** How far a finger goes before a drag is the pane's: past a tap's jitter. */
export const DRAG_PX = 8;
/** Told on the pane's element as a drag scrolls a row or turns the wheel: its finger is no tap's. */
export const SCROLLED = "terminal-scrolled";

/** Scrolls `term` by the rows a one-finger drag on `element` covers, each
 * `rowHeight()` pixels tall. */
export function scrollsByTouch(
  element: HTMLElement,
  term: Terminal,
  rowHeight: () => number,
): IDisposable {
  // Where the finger came down, while the drag may still be the pane's.
  let from: { x: number; y: number } | undefined;
  // Once the pane took it: where the finger was, and the part of a row moved since a whole one scrolled.
  let last: number | undefined;
  let rest = 0;
  const release = () => {
    from = undefined;
    last = undefined;
  };
  const finger = (event: TouchEvent) => {
    const [only, second] = event.touches;
    return only && !second ? { x: only.clientX, y: only.clientY } : undefined;
  };
  /** Whether the program scrolls itself, by the wheel. */
  const turnsWheel = () =>
    term.buffer.active.type === "alternate" ||
    !["none", "x10"].includes(term.modes.mouseTrackingMode);
  /** Turns the wheel a line at a time, where the finger is. */
  const turn = (rows: number, { x, y }: { x: number; y: number }) => {
    for (let left = Math.abs(rows); left > 0; left -= 1)
      term.element?.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: Math.sign(rows),
          deltaMode: WheelEvent.DOM_DELTA_LINE,
          clientX: x,
          clientY: y,
          cancelable: true,
        }),
      );
  };
  /** Whether the terminal has lines to show toward `down` (earlier lines, as the finger moves down). */
  const canScroll = (down: boolean) => {
    if (turnsWheel()) return true;
    const buffer = term.buffer.active;
    return down ? buffer.viewportY > 0 : buffer.viewportY < buffer.baseY;
  };
  /** Whether a move from where the finger came down makes the drag the pane's. */
  const takes = (at: { x: number; y: number }, start: { x: number; y: number }) => {
    const across = Math.abs(at.x - start.x);
    const along = at.y - start.y;
    return Math.abs(along) > DRAG_PX && Math.abs(along) > across && canScroll(along > 0);
  };
  const start = (event: TouchEvent) => {
    release();
    from = finger(event);
    rest = 0;
  };
  const move = (event: TouchEvent) => {
    const at = finger(event);
    const height = rowHeight();
    if (!at || !(height > 0)) return release();
    if (last === undefined) {
      if (!from) return;
      const along = Math.abs(at.y - from.y);
      if (!takes(at, from)) {
        // Gone its own way (across, or toward no more lines): the browser's from here.
        if (along > DRAG_PX || Math.abs(at.x - from.x) > DRAG_PX) release();
        return;
      }
      // A move the browser already scrolls with can't be taken.
      if (!event.cancelable) return release();
      last = from.y;
    }
    event.preventDefault();
    rest += last - at.y;
    last = at.y;
    const rows = Math.trunc(rest / height);
    if (rows === 0) return;
    if (turnsWheel()) turn(rows, at);
    else term.scrollLines(rows);
    rest -= rows * height;
    element.dispatchEvent(new Event(SCROLLED));
  };
  element.addEventListener("touchstart", start, { passive: true });
  element.addEventListener("touchmove", move, { passive: false });
  element.addEventListener("touchend", release);
  element.addEventListener("touchcancel", release);
  return {
    dispose: () => {
      element.removeEventListener("touchstart", start);
      element.removeEventListener("touchmove", move);
      element.removeEventListener("touchend", release);
      element.removeEventListener("touchcancel", release);
    },
  };
}
