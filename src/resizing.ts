// A terminal drawn at another size, each of its markers still at its line.
// Where the lines that wrap would overfill the history, xterm 6.0.0 drops the
// oldest and moves its markers by all of them, having told them of only some
// of the rows that came: a command's output was then another's. So there is
// room in the history while they wrap, and the oldest go after.

import type { Terminal } from "@xterm/headless";

/** The most rows one becomes at half its width: a wide character may leave
 * the end of each empty. */
const HALVED = 3;

/** xterm's own least width. */
const LEAST_COLS = 2;

export function resizeTo(term: Terminal, width: number, rows: number): void {
  const cols = Math.max(LEAST_COLS, width);
  const { active, normal } = term.buffer;
  const { scrollback = 0 } = term.options;
  const most = Math.ceil(term.cols / Math.max(1, cols - 1));
  // Rows the screen gains come first, and may be empty ones: no room in them.
  const room = scrollback + Math.min(rows, term.rows);
  if (cols >= term.cols || normal.length * most <= room) {
    term.resize(cols, rows);
    return;
  }
  // The line a person scrolled up to stays at the top.
  const top =
    active.type === "normal" && active.viewportY < active.baseY
      ? term.registerMarker(active.viewportY - active.baseY - active.cursorY)
      : undefined;
  try {
    // By half at most at a time, so that the room is never more than that.
    while (term.cols > cols) {
      term.options.scrollback = scrollback + HALVED * normal.length;
      term.resize(Math.max(cols, Math.ceil(term.cols / 2)), rows);
      term.options.scrollback = scrollback;
    }
    // Twice: xterm scrolls by as many lines from where its scrollbar last was,
    // which doesn't know yet of the lines that went.
    for (let n = 0; n < 2; n++) if (top && !top.isDisposed) term.scrollToLine(top.line);
  } finally {
    term.options.scrollback = scrollback;
    top?.dispose();
  }
}
