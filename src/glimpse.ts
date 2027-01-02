// What a terminal shows now, in small: the last rows of its screen with their
// colours, as a phone's list draws them under its name. Read from the
// terminal's twin, the same screen its window draws, and only while a list
// follows it. For the person's own list alone: no tool answers it.

import type { IBuffer, IBufferCell } from "@xterm/headless";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Glimpse, GlimpseRun } from "./model.js";
import type { Terminal } from "./terminal.js";

/** How many rows the list shows of a terminal. */
export const GLIMPSE_ROWS = 3;
/** How much of a row is sent: more than a phone on its side shows. */
export const GLIMPSE_CELLS = 160;
/** The least time between two changes of what a list shows of a terminal. */
export const GLIMPSE_PACE_MS = 1_000;

type Style = Omit<GlimpseRun, "text">;

/** A colour the program chose: its number in the palette, or its own; none
 * for the terminal's. */
const colorOf = (isDefault: boolean, isRgb: boolean, color: number) =>
  isDefault ? undefined : isRgb ? `#${color.toString(16).padStart(6, "0")}` : color;

function styleOf(cell: IBufferCell): Style {
  const fg = colorOf(cell.isFgDefault(), cell.isFgRGB(), cell.getFgColor());
  const bg = colorOf(cell.isBgDefault(), cell.isBgRGB(), cell.getBgColor());
  return {
    ...(fg === undefined ? {} : { fg }),
    ...(bg === undefined ? {} : { bg }),
    ...(cell.isBold() ? { bold: true } : {}),
    ...(cell.isDim() ? { dim: true } : {}),
    ...(cell.isItalic() ? { italic: true } : {}),
    ...(cell.isUnderline() ? { underline: true } : {}),
    ...(cell.isStrikethrough() ? { strike: true } : {}),
    ...(cell.isInverse() ? { inverse: true } : {}),
  };
}

/** Row `y` as runs of one style each, to its last cell with anything drawn in
 * it: a letter, or a ground of its own. What a program hides is blank. */
function runsOf(buffer: IBuffer, y: number): GlimpseRun[] {
  const line = buffer.getLine(y);
  const runs: { key: string; style: Style; text: string }[] = [];
  let drawn = 0;
  for (let x = 0; line && x < Math.min(line.length, GLIMPSE_CELLS); x++) {
    const cell = line.getCell(x);
    // The second half of a wide letter is the letter's.
    if (!cell || cell.getWidth() === 0) continue;
    const text = cell.isInvisible() ? " ".repeat(cell.getWidth()) : cell.getChars() || " ";
    const style = styleOf(cell);
    const key = JSON.stringify(style);
    const last = runs.at(-1);
    if (last?.key === key) last.text += text;
    else runs.push({ key, style, text });
    if (text.trim() || style.bg !== undefined || style.inverse) drawn = runs.length;
  }
  return runs.slice(0, drawn).map(({ style, text }, at) => ({
    text: at === drawn - 1 && style.bg === undefined && !style.inverse ? text.trimEnd() : text,
    ...style,
  }));
}

/** The last rows of a terminal's screen with something written on them. */
export function glimpseOf({ twin: { xterm } }: Pick<Terminal, "twin">): Glimpse {
  const buffer = xterm.buffer.active;
  const rows: GlimpseRun[][] = [];
  for (let y = buffer.baseY + xterm.rows - 1; y >= buffer.baseY; y--) {
    const row = runsOf(buffer, y);
    if (row.some(({ text }) => text.trim())) rows.unshift(row);
    if (rows.length === GLIMPSE_ROWS) break;
  }
  return { rows };
}

/** A glimpse's work: `publish` hears what the terminal shows as it changes,
 * read a pace apart at most however fast it prints. */
export const glimpsing = <E>(
  terminal: Terminal,
  publish: (glimpse: Glimpse) => Effect.Effect<void, E>,
) =>
  SubscriptionRef.changes(terminal.log).pipe(
    // The newest only: what it printed meanwhile is read with it.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.mapEffect(() => Effect.sync(() => glimpseOf(terminal))),
    Stream.runForEach((now) => Effect.andThen(publish(now), Effect.sleep(GLIMPSE_PACE_MS))),
  );
