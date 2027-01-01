// @vitest-environment jsdom
// The symbols font as the page is given it: from the package's own files, for
// every character it has, so the browser fetches it when one is on screen; and
// an icon drawn before it came, at its own width once it is in.

import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { brotliDecompressSync } from "node:zlib";
import { expect, test, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../src/model.js";
import { draw, loadSymbols, measureLate } from "../ui/xterm.js";

const at = (path: string) => join(import.meta.dirname, "..", path);

/** Tables by their number in a WOFF2's directory: `cmap`, and `glyf` and
 * `loca`, transformed unless the directory says not; 63 spells its name out. */
const CMAP = 0;
const TRANSFORMED = [10, 11];
const NAMED = 63;

/** The characters a WOFF2 font has, from its `cmap`'s table of every one
 * (format 12), as runs of the first and last. */
function runsOf(font: Buffer): [number, number][] {
  let read = 48;
  const number = () => {
    let value = 0;
    for (;;) {
      const byte = font.readUInt8(read++);
      value = value * 128 + (byte & 127);
      if (byte < 128) return value;
    }
  };
  let offset = 0;
  let cmap = 0;
  for (let table = font.readUInt16BE(12); table > 0; table--) {
    const flags = font.readUInt8(read++);
    const kind = flags & 63;
    if (kind === NAMED) read += 4;
    if (kind === CMAP) cmap = offset;
    const length = number();
    const transformed = TRANSFORMED.includes(kind) ? flags >> 6 === 0 : flags >> 6 !== 0;
    offset += transformed ? number() : length;
  }
  const tables = brotliDecompressSync(font.subarray(read, read + font.readUInt32BE(20)));
  const found = Array.from(
    { length: tables.readUInt16BE(cmap + 2) },
    (_, nth) => cmap + tables.readUInt32BE(cmap + 4 + nth * 8 + 4),
  ).find((start) => tables.readUInt16BE(start) === 12);
  if (found === undefined) throw new Error("The font has no format 12 cmap.");
  return Array.from({ length: tables.readUInt32BE(found + 12) }, (_, nth) => [
    tables.readUInt32BE(found + 16 + nth * 12),
    tables.readUInt32BE(found + 20 + nth * 12),
  ]);
}

const given: { source: string; range: string }[] = [];
let arrive = () => {};
let fail = () => {};
vi.stubGlobal(
  "FontFace",
  class {
    loaded = new Promise<void>((done, failed) => {
      arrive = done;
      fail = failed;
    });
    constructor(_: string, source: string, { unicodeRange = "" }: FontFaceDescriptors) {
      given.push({ source, range: unicodeRange });
    }
  },
);
Object.assign(document, { fonts: { add: () => undefined, delete: () => true } });
vi.stubGlobal("matchMedia", () => ({ addListener: () => {}, removeListener: () => {} }));

test("a symbols font that failed to come is given to the page again", async () => {
  const first = loadSymbols();
  fail();
  expect(await first).toBe(false);
  void loadSymbols();
  expect(given).toHaveLength(2);
});

test("the page is given the package's symbols font, once, for every character it has", async () => {
  given.length = 0;
  fail();
  await new Promise(setImmediate);
  void loadSymbols();
  void loadSymbols();
  expect(given).toHaveLength(1);

  const name = basename(new URL(given[0]?.source.slice(5, -2) ?? "").pathname);
  const { files } = JSON.parse(readFileSync(at("quark.json"), "utf8")) as { files: string[] };
  expect(files).toContain(`fonts/${name}`);

  const ranges = [...(given[0]?.range ?? "").matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/g)].map(
    ([, first = "", last = first]) => [Number.parseInt(first, 16), Number.parseInt(last, 16)],
  );
  const runs = runsOf(readFileSync(at(`fonts/${name}`)));
  expect(runs.length).toBeGreaterThan(0);
  const left = runs.filter(
    ([first, last]) => !ranges.some(([from = 0, to = 0]) => from <= first && last <= to),
  );
  expect(left).toEqual([]);
});

test("a terminal closed while the symbols font hasn't come, which may be never, is let go", async () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  const closed = (() => {
    const element = document.createElement("div");
    const { term, dispose } = draw(element, DEFAULT_SETTINGS, { theme: {}, font: "monospace" });
    dispose();
    return new WeakRef(term);
  })();
  await vi.waitFor(() => {
    collect();
    expect(closed.deref() === undefined).toBe(true);
  });
});

test("an icon drawn before the symbols font came takes its own width once it is in", async () => {
  // jsdom lays nothing out: a character is 10 px wide, an icon 20 in the font
  // that stands in and 13 in its own, and nothing has a width out of the page.
  let icon = 20;
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    const root = this.getRootNode();
    const there = root instanceof ShadowRoot ? root.host : this;
    return !there.isConnected ? 0 : 32 * (this.textContent?.includes("\uf115") ? icon : 10);
  });
  const drawn = () => {
    const element = document.body.appendChild(document.createElement("div"));
    const { term, dispose } = draw(element, DEFAULT_SETTINGS, { theme: {}, font: "monospace" });
    const spacing = () =>
      [...element.querySelectorAll<HTMLElement>(".xterm-rows span")].find((span) =>
        span.textContent?.includes("\uf115"),
      )?.style.letterSpacing;
    const between = () => element.querySelector<HTMLElement>(".xterm-rows")?.style.letterSpacing;
    term.write("\uf115 src");
    return { element, term, dispose, spacing, between };
  };
  const shown = drawn();
  const away = drawn();
  await vi.waitFor(() => expect([shown.spacing(), away.spacing()]).toEqual(["-10px", "-10px"]));
  const before = away.between();
  // The person is at another tab as it comes: this one's screen is kept, out of the page.
  away.element.remove();
  icon = 13;
  arrive();
  await vi.waitFor(() => expect(shown.spacing()).toBe("-3px"));
  expect(away.between()).toBe(before);
  document.body.append(away.element);
  measureLate(away.term);
  await vi.waitFor(() => expect(away.spacing()).toBe("-3px"));
  expect(away.between()).toBe(before);
  shown.dispose();
  away.dispose();
});
