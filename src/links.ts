// Links in a terminal's text: web addresses, and what may be a file path, with
// the line and column compilers and tools print after one. Paths are only
// candidates: the window underlines one once the backend finds it on disk.
// No Node, no DOM.

export type Found =
  | { kind: "url"; start: number; end: number; url: string }
  | {
      kind: "path";
      start: number;
      end: number;
      /** The path as printed, without its line and column. */
      path: string;
      line?: number;
      column?: number;
    };

/** The schemes a link may open: a web page, or a file on this computer. */
export const SAFE_SCHEMES = ["http:", "https:", "file:"] as const;

/** Whether `url` is one a link may open. */
export function safeUrl(url: string): boolean {
  try {
    return (SAFE_SCHEMES as readonly string[]).includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** The most links one line offers, so a line of noise costs little. */
export const LINKS_PER_LINE = 24;

const URL_PATTERN = /\b(?:https?|file):\/\/[^\s<>"'`]+/g;
/**
 * A path: absolute (`/…`, `~/…`, `C:\…`), relative (`./…`, `../…`), or
 * words joined by slashes or ending in an extension (`src/a.ts`, `a.ts`),
 * then a line and column as `:12:3`, `:12`, `(12,3)` or `(12)`.
 */
const PATH_PATTERN =
  /(?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|[\\/])?(?:[\w.@+-]+[\\/])*[\w.@+-]+(?:(?::(\d+)(?::(\d+))?)|(?:\((\d+)(?:,\s?(\d+))?\)))?/g;

/** Punctuation a sentence puts after a link, which isn't part of it. */
function trimmedEnd(text: string): number {
  let end = text.length;
  while (end > 0 && /[.,;:!?'"]/.test(text[end - 1] as string)) end--;
  // A closing bracket belongs to the link only when it opened one.
  for (const [open, close] of [
    ["(", ")"],
    ["[", "]"],
    ["{", "}"],
  ] as const) {
    while (end > 0 && text[end - 1] === close) {
      const inside = text.slice(0, end);
      if (inside.split(open).length >= inside.split(close).length) break;
      end--;
    }
  }
  return end;
}

/** Whether a path-shaped word is worth asking the disk about. */
function pathLike(word: string, hasPosition: boolean): boolean {
  if (/^\d+(\.\d+)*$/.test(word)) return false; // a number or a version
  if (/[\\/]/.test(word)) return word.replace(/[\\/.~]/g, "").length > 0;
  // A bare name: only with a position after it, or an extension.
  return hasPosition || /^[\w@+-][\w.@+-]*\.[A-Za-z][\w]{0,9}$/.test(word);
}

/** The links in one line of text, in order, none overlapping. */
export function findLinks(text: string): Found[] {
  const found: Found[] = [];
  const taken: [number, number][] = [];
  const free = (start: number, end: number) => taken.every(([s, e]) => end <= s || start >= e);
  for (const match of text.matchAll(URL_PATTERN)) {
    const end = match.index + trimmedEnd(match[0]);
    const url = text.slice(match.index, end);
    if (!safeUrl(url)) continue;
    found.push({ kind: "url", start: match.index, end, url });
    taken.push([match.index, end]);
  }
  for (const match of text.matchAll(PATH_PATTERN)) {
    if (found.length >= LINKS_PER_LINE) break;
    const [whole, line1, column1, line2, column2] = match;
    const start = match.index;
    // Part of a longer word (an address's middle, an option's value) isn't a path.
    if (start > 0 && /[\w/\\:=-]/.test(text[start - 1] as string)) continue;
    const lineText = line1 ?? line2;
    const columnText = column1 ?? column2;
    const position = lineText === undefined ? "" : whole.slice(whole.search(/[:(]\d/));
    let path = position ? whole.slice(0, whole.length - position.length) : whole;
    path = path.slice(0, trimmedEnd(path));
    if (!path || !pathLike(path, lineText !== undefined)) continue;
    const end = start + (lineText === undefined ? path.length : whole.length);
    if (!free(start, end)) continue;
    found.push({
      kind: "path",
      start,
      end,
      path,
      ...(lineText === undefined ? {} : { line: Number(lineText) }),
      ...(columnText === undefined ? {} : { column: Number(columnText) }),
    });
    taken.push([start, end]);
  }
  return found.sort((a, b) => a.start - b.start).slice(0, LINKS_PER_LINE);
}
