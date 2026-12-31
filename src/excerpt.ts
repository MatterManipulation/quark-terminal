// What an agent reads of a command's output: all of a short one, the end of a
// long one, a page above that, or the lines holding what it looks for.
// Whatever is left out is said in a note, with how to read it.

import { fitted, withinBudget } from "./budget.js";
import { SHOWN_LINES } from "./model.js";
import type { Printed } from "./screen.js";

/** An output up to this is answered whole. */
const WHOLE_BYTES = 16 * 1_024;
/** The most `find` answers, the lines it shows on each side of a match, and
 * the most of one line, in characters. */
const FOUND_BYTES = 8 * 1_024;
const LINES_AROUND = 3;
const LINE_SHOWN = 300;

/** Which part: its end, the page above its last `before` lines, or the lines holding `find`. */
export interface Asked {
  readonly before?: number;
  readonly find?: string;
}

export interface Excerpt {
  readonly output: string;
  readonly note?: string;
}

const bytesOf = (text: string) => Buffer.byteLength(JSON.stringify(text));
const count = (lines: number) => `${lines.toLocaleString("en-US")} line${lines === 1 ? "" : "s"}`;

/** `fits` is any bound beyond a page's own, on the part with its note. */
export function excerptOf(
  { output, truncated }: Printed,
  { before = 0, find }: Asked = {},
  fits: (part: Excerpt) => boolean = () => true,
): Excerpt {
  const noted = (text: string, left?: string): Excerpt => {
    const note = [left, truncated && "Its start scrolled out of the terminal's history."]
      .filter(Boolean)
      .join(" ");
    return { output: text, ...(note ? { note } : {}) };
  };
  const lines = output.split("\n");
  if (find !== undefined)
    return output ? noted(...found(lines, find)) : noted("", "There is no output to look in.");

  const shown = lines.slice(0, Math.max(0, lines.length - before));
  const leftOut = (what: string, start: number) =>
    `${what} left out: matter_terminal_read shows the lines holding some text with find${start > 0 ? `, the page above with before: ${lines.length - start}` : ""}.`;
  const from = (start: number) =>
    noted(
      shown.slice(start).join("\n"),
      start > 0 ? leftOut(`${count(start)} above`, start) : undefined,
    );
  const within = (part: Excerpt) => bytesOf(part.output) <= WHOLE_BYTES && fits(part);
  // Of a long output, as many lines as its card shows; a page above, as many as fit.
  const first = before > 0 || within(from(0)) ? 0 : Math.max(0, shown.length - SHOWN_LINES);
  const start = fitted(
    shown.length,
    (at) => Math.max(first, at),
    (at) => within(from(at)),
  );
  const last = shown.at(-1);
  if (start < shown.length || last === undefined) return from(start);
  // Its last line alone is longer than that.
  const note = leftOut("The start of this long line", shown.length - 1);
  return withinBudget(last, (tail) => noted(tail, note), within);
}

/** The lines holding `find`, or any of several between `|`, in any case, with
 * those around them; and what to say of what it doesn't show. */
function found(lines: readonly string[], find: string): [string, string?] {
  const texts = find
    .toLowerCase()
    .split("|")
    .filter((text) => text.trim());
  const placeIn = (line: string) => {
    const low = line.toLowerCase();
    return texts.map((text) => low.indexOf(text)).find((at) => at >= 0);
  };
  /** Of a long line, the part around what it was found by. */
  const clipped = (line: string) => {
    if (line.length <= LINE_SHOWN) return line;
    const from = Math.max(0, (placeIn(line) ?? 0) - LINE_SHOWN / 3);
    const part = line
      .slice(from, from + LINE_SHOWN)
      // Never half a character.
      .replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "");
    return `${from > 0 ? "…" : ""}${part}${from + LINE_SHOWN < line.length ? "…" : ""}`;
  };
  const hits = lines.flatMap((line, at) => (placeIn(line) === undefined ? [] : [at]));
  if (hits.length === 0) return ["", `None of its ${count(lines.length)} holds that.`];
  let text = "";
  let next = 0;
  for (const hit of hits) {
    const start = Math.max(next, hit - LINES_AROUND);
    const part = lines.slice(start, hit + LINES_AROUND + 1).map(clipped);
    if (text && start > next) part.unshift("--");
    const more = [...(text ? [text] : []), ...part].join("\n");
    if (bytesOf(more) > FOUND_BYTES) {
      const shown = hits.filter((each) => each < next).length;
      return [text, `The first ${shown} of ${hits.length} matches: look for something rarer.`];
    }
    text = more;
    next = hit + LINES_AROUND + 1;
  }
  return [text];
}
