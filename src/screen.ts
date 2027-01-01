// What a terminal's twin holds, read out: its screen as panes start from it
// and as it is kept, its commands' marks a snapshot carries, and its text as
// agents read it. Pure reads of an xterm buffer; nothing here changes one.

import { QUARK_LIMITS } from "@matter/sdk";
import type { IBuffer, IMarker, Terminal as Xterm } from "@xterm/headless";
import type { Agent, BlockInfo, MarkAt } from "./model.js";
import type { Twin } from "./twin.js";

/** The most a kept or sent screen holds, as JSON, so within as many
 * characters, and what a snapshot's commands take: together within the most
 * Matter carries in one answer, with room for the rest. */
const SCREEN_BYTES = (QUARK_LIMITS.resultBytes * 3) / 4;
const SNAPSHOT_INFO_BYTES = QUARK_LIMITS.resultBytes / 8;

const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/** A command between its marks, as the twin tracks where they are. */
export interface Block {
  id: number;
  cwd: string;
  prompt?: IMarker;
  command?: { marker: IMarker; x: number; line: string; at: number };
  end?: { marker: IMarker; x: number; exit: number; at: number };
  run?: string;
  by?: Agent;
}

/** Whether any of a command's marks is still in the scrollback. */
export const drawn = (block: Block) =>
  [block.prompt, block.command?.marker, block.end?.marker].some(
    (marker) => marker !== undefined && !marker.isDisposed,
  );

export function infoOf(block: Block): BlockInfo {
  const by = block.by;
  return {
    id: block.id,
    cwd: block.cwd,
    ...(block.command ? { command: block.command.line } : {}),
    ...(block.end ? { exit: block.end.exit } : {}),
    ...(by ? { by } : {}),
  };
}

/** Of each `STRETCH` lines, `MEASURED` are drawn to tell how many fit. */
const STRETCH = 40;
const MEASURED = 4;

/** How many of the last lines above the screen should fit, a little under:
 * drawing a long history only to leave most of it out holds up every terminal. */
function likely({ serializer, xterm }: Pick<Twin, "serializer" | "xterm">): number {
  const { baseY } = xterm.buffer.normal;
  const bytesOf = (start: number, end: number) => {
    const range = { start, end };
    return jsonBytes(serializer.serialize({ range, excludeAltBuffer: true, excludeModes: true }));
  };
  let room = 0.9 * (SCREEN_BYTES - jsonBytes(serializer.serialize({ scrollback: 0 })));
  if (room <= 0) return 0;
  for (let nth = 0; nth * STRETCH + MEASURED < baseY; nth++) {
    const kept = nth * STRETCH;
    // At no regular place in its stretch, or output that repeats would mislead.
    const up = kept + Math.floor(STRETCH * ((nth * nth * 0.618034) % 1));
    const start = Math.max(0, baseY - 1 - MEASURED - up);
    // Less a line alone: each drawing sets its first colours and the cursor's.
    const more = bytesOf(start, start + MEASURED) - bytesOf(start, start);
    const each = Math.max(0, more) / MEASURED;
    const lines = Math.min(STRETCH, baseY - kept);
    if (each * lines > room) return kept + Math.floor(room / each);
    room -= each * lines;
  }
  return baseY;
}

/** The screen and scrollback as text with its colours, within `SCREEN_BYTES`,
 * about as much scrollback as fits; undefined when the screen alone doesn't, a
 * wide one with every cell coloured. It is whole sequences, so it ends in ground. */
export const screenWithin = (twin: Pick<Twin, "serializer" | "xterm">) =>
  within((kept) => twin.serializer.serialize({ scrollback: kept }), likely(twin));

/** What `draw` makes of as much scrollback as fits. */
function within<A>(draw: (scrollback: number) => A, scrollback: number): A | undefined {
  for (let kept = scrollback, most = 1; ; most = 0.5) {
    const data = draw(kept);
    const bytes = jsonBytes(data);
    if (bytes <= SCREEN_BYTES) return data;
    if (kept === 0) return undefined;
    // As many as fit were each as long, less a little; half at most from the
    // second time on, as they weren't.
    kept = Math.floor(kept * Math.min(most, (0.9 * SCREEN_BYTES) / bytes));
  }
}

/** Where a full-screen program's screen starts in a serialized one. */
const ALTERNATE = "\x1b[?1049h";

/** `data`, serialized from `xterm`, with each screen's cursor put where it is:
 * the serializer's own way back from a full last row ends a column short. Just
 * past a full row it is left as it is: no sequence names that place. */
export function withCursors(data: string, { buffer, cols }: Xterm): string {
  const placed = ({ cursorX, cursorY }: IBuffer) =>
    cursorX < cols ? `\x1b[${cursorY + 1};${cursorX + 1}H` : "";
  const { active, normal } = buffer;
  if (active.type === "normal") return data + placed(active);
  return data.replace(ALTERNATE, placed(normal) + ALTERNATE) + placed(active);
}

/** A screen to keep, in the two parts its file has: `lines`, which nothing
 * printed changes any more, and the `rest`, drawn again each time it is kept.
 * Lines kept later go between the two. */
export interface Drawn {
  readonly lines: string;
  readonly rest: string;
  /** The row `rest` starts at. */
  readonly end: number;
}

/** The screen from row `from` on. The `rest` is the screen and as much above it:
 * of a screen alone the serializer leaves out the rows under its text, whatever
 * their background, and it may give a row a screen further on the background of
 * the one before. */
export function drawnFrom({ serializer, xterm }: Twin, from: number): Drawn {
  const { normal } = xterm.buffer;
  let end = Math.max(from, normal.baseY - xterm.rows - 1);
  while (end > from && normal.getLine(end)?.isWrapped) end--;
  // Each part is drawn on an empty screen, as the serializer means it to be:
  // from the line under the part before, this scrolls that one just out.
  const under = `${"\n".repeat(xterm.rows - 1)}\x1b[H`;
  const range = { start: from, end: end - 1 };
  const above = { range, excludeAltBuffer: true, excludeModes: true };
  const rest = serializer.serialize({ scrollback: normal.baseY - end });
  return {
    lines: end > from ? `${under}${serializer.serialize(above)}\x1b[0m\r\n` : "",
    rest: under + withCursors(rest, xterm),
    end,
  };
}

/** The whole screen to keep, as much of its scrollback as fits; undefined when
 * the screen alone doesn't. A line that fills it by itself is cut, and is all
 * in the `rest`. */
export function drawnWithin(twin: Twin): Drawn | undefined {
  const { baseY } = twin.xterm.buffer.normal;
  const drawn = within((kept) => drawnFrom(twin, baseY - kept), likely(twin));
  if (drawn) return drawn;
  const rest = screenWithin(twin);
  return rest === undefined
    ? undefined
    : { lines: "", rest: withCursors(rest, twin.xterm), end: 0 };
}

/** The newest commands and their marks, as many as fit beside a screen, each
 * mark as lines from the cursor at `cursor`. */
export function marksOf(blocks: readonly Block[], cursor: number) {
  const infos: BlockInfo[] = [];
  let bytes = 0;
  for (const block of [...blocks].reverse()) {
    const info = infoOf(block);
    bytes += jsonBytes(info);
    if (bytes > SNAPSHOT_INFO_BYTES) break;
    infos.unshift(info);
  }
  const kept = new Set(infos.map((info) => info.id));
  const marks: MarkAt[] = [];
  for (const block of blocks) {
    if (!kept.has(block.id)) continue;
    const at = (marker: IMarker | undefined, x: number, kind: MarkAt["at"]) => {
      if (marker && !marker.isDisposed)
        marks.push({ block: block.id, at: kind, offset: marker.line - cursor, x });
    };
    at(block.prompt, 0, "prompt");
    at(block.command?.marker, block.command?.x ?? 0, "command");
    at(block.end?.marker, block.end?.x ?? 0, "end");
  }
  return { blocks: infos, marks };
}

/** A row as the terminal draws it, and whether its line wraps on to the next. */
export interface Row {
  text: string;
  wraps: boolean;
}

/** Rows as text: a line that wraps goes on in the next row. */
export const joinRows = (rows: readonly Row[]) =>
  rows
    .map((row) => (row.wraps ? row.text : `${row.text}\n`))
    .join("")
    .replace(/\n+$/, "");

/** `count` rows of `buffer` as the terminal draws them, from `before` rows
 * above its end up; blank rows under the cursor are the screen's, not text. */
export function pageOf(buffer: IBuffer, count: number, before: number) {
  const last = buffer.baseY + buffer.cursorY;
  let end = buffer.length - 1;
  while (end > last && !buffer.getLine(end)?.translateToString(true)) end--;
  end -= before;
  if (end < 0) return { rows: [], more: false };
  const start = Math.max(0, end - count + 1);
  const rows: Row[] = [];
  for (let y = start; y <= end; y++) {
    // A row that wraps on goes on in the next: its spaces are the text's.
    const wraps = buffer.getLine(y + 1)?.isWrapped === true;
    rows.push({ text: buffer.getLine(y)?.translateToString(!wraps) ?? "", wraps });
  }
  return { rows, more: start > 0 };
}

/** The text of a buffer between two positions, wrapped lines joined back. */
export function textBetween(
  buffer: IBuffer,
  from: { line: number; x: number },
  to: { line: number; x: number },
): string {
  let out = "";
  for (let y = from.line; y <= to.line; y++) {
    const line = buffer.getLine(y);
    if (!line) continue;
    const start = y === from.line ? from.x : 0;
    const last = y === to.line;
    const wraps = !last && buffer.getLine(y + 1)?.isWrapped === true;
    out += line.translateToString(!wraps, start, last ? to.x : undefined);
    if (!last && !wraps) out += "\n";
  }
  return out.replace(/\n+$/, "");
}

/** What a command printed, and whether its start is cut: gone from the
 * scrollback, or left out for rows asked for. */
export interface Printed {
  readonly output: string;
  readonly truncated: boolean;
}

/** The output a command printed, from its start mark to its end (or to the
 * cursor while it runs), its last `rows` rows at most, cut where a line
 * begins unless one line fills them all; undefined for one that never
 * started or was never there.
 * `numbered` is the highest number a block was given. */
export function outputOf(
  buffer: IBuffer,
  blocks: readonly Block[],
  numbered: number,
  id: number,
  rows = Number.POSITIVE_INFINITY,
): Printed | undefined {
  const block = blocks.find((each) => each.id === id);
  // Gone with its marks: none of what it printed is left.
  if (!block) return id <= numbered ? { output: "", truncated: true } : undefined;
  if (!block.command) return undefined;
  const { marker, x } = block.command;
  // Its end scrolled away too: none of what it printed is left.
  if (block.end?.marker.isDisposed) return { output: "", truncated: true };
  const from = marker.isDisposed ? { line: 0, x: 0 } : { line: marker.line, x };
  const to = block.end
    ? { line: block.end.marker.line, x: block.end.x }
    : { line: buffer.baseY + buffer.cursorY, x: buffer.cursorX };
  let first = Math.max(from.line, to.line - rows + 1);
  // Cut where the next line begins within those rows, so a tail never
  // grows past them; a line that fills them all is cut mid-line.
  let next = first;
  while (next > from.line && next < to.line && buffer.getLine(next)?.isWrapped) next++;
  if (next < to.line) first = next;
  const start = first > from.line ? { line: first, x: 0 } : from;
  return { output: textBetween(buffer, start, to), truncated: marker.isDisposed || start !== from };
}

/** The finished commands still on screen or in the scrollback, newest last. */
export const finishedOf = (blocks: readonly Block[]) =>
  blocks.flatMap((block) =>
    block.command && block.end
      ? [{ id: block.id, command: block.command.line, exit: block.end.exit, run: block.run }]
      : [],
  );
