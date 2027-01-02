// What an agent reads of an output: all of a short one, a long one's end, the
// page above, or the lines holding what it looks for, and what it is told of
// the rest.

import { describe, expect, test } from "vitest";
import { type Asked, excerptOf } from "../src/excerpt.js";
import { SHOWN_LINES } from "../src/model.js";

const read = (output: string, asked: Asked = {}, truncated = false) =>
  excerptOf({ output, truncated }, asked);
const lines = Array.from({ length: 3_000 }, (_, n) =>
  n === 1_203 ? "FAIL refund" : `ok ${n + 1}, one of many checks`,
);
const long = lines.join("\n");
/** The most an output takes whole, as JSON. */
const WHOLE = 16 * 1_024;

describe("an output's end", () => {
  test("a short one is whole, up to the limit; one byte more is its last lines", () => {
    expect(read("")).toEqual({ output: "" });
    expect(read("a\nb")).toEqual({ output: "a\nb" });
    const last = `\n${"z\n".repeat(99)}z`;
    const room = WHOLE - JSON.stringify(last).length;
    const whole = "x".repeat(room) + last;
    expect(read(whole)).toEqual({ output: whole });
    const { output, note } = read(`x${whole}`);
    expect(output).toBe(Array(SHOWN_LINES).fill("z").join("\n"));
    expect(note).toMatch(/^61 lines above left out: /);
  });

  test("one that fits only without a note is whole", () => {
    const whole = `a\nb\n${"x".repeat(200)}`;
    const fits = ({ output, note }: { output: string; note?: string }) =>
      output.length + (note?.length ?? 0) <= whole.length;
    expect(excerptOf({ output: whole, truncated: false }, {}, fits)).toEqual({ output: whole });
  });

  test("a long one is as many lines as its card shows, saying how to read the rest", () => {
    expect(read(long)).toEqual({
      output: lines.slice(-SHOWN_LINES).join("\n"),
      note: "2,960 lines above left out: matter_terminal_read shows the lines holding some text with find, the page above with before: 40.",
    });
  });

  test("pages above it go up to its start, nothing repeated or lost", () => {
    const pages: string[] = [];
    let before: number | undefined = 0;
    while (before !== undefined) {
      const { output, note }: ReturnType<typeof read> = read(long, { before });
      expect(JSON.stringify(output).length).toBeLessThanOrEqual(WHOLE);
      pages.unshift(output);
      const next: string | undefined = note?.match(/before: (\d+)/)?.[1];
      before = next === undefined ? undefined : Number(next);
    }
    expect(pages.length).toBeGreaterThan(3);
    expect(pages.join("\n")).toBe(long);
    expect(read(long, { before: 5_000 })).toEqual({ output: "" });
  });

  test("one line of 1 MB is its end, and is found in around what it holds", () => {
    const line = `${"x".repeat(500_000)}Needle${"y".repeat(500_000)}`;
    const { output, note } = read(line);
    expect(output).toMatch(/^y+$/);
    expect(JSON.stringify(output).length).toBe(WHOLE);
    expect(note).toBe(
      "The start of this long line left out: matter_terminal_read shows the lines holding some text with find.",
    );
    const found = read(line, { find: "needle" });
    expect(found.output).toMatch(/^…x+Needley+…$/);
    expect(found.output.length).toBeLessThan(400);
    // With lines above it, those are a page up.
    expect(read(`above\n${line}`).note).toContain("before: 1.");
    expect(read(`above\n${line}`, { before: 1 })).toEqual({ output: "above" });
  });

  test("wide characters count as their bytes and are never cut in half", () => {
    const wide = "é😀中".repeat(10_000);
    const { output } = read(wide);
    expect(Buffer.byteLength(output)).toBeLessThanOrEqual(WHOLE);
    expect(output.length).toBeGreaterThan(5_000);
    expect(wide.endsWith(output)).toBe(true);
    for (const text of [
      output,
      read(`${wide}!`, { find: "!" }).output,
      read(wide, { find: "中" }).output,
    ])
      expect(Buffer.from(text).toString()).toBe(text);
  });

  test("one whose start scrolled away says so, whatever is read of it", () => {
    const gone = "Its start scrolled out of the terminal's history.";
    expect(read("z", {}, true)).toEqual({ output: "z", note: gone });
    expect(read("", {}, true)).toEqual({ output: "", note: gone });
    expect(read("z", { find: "a" }, true).note).toBe(`None of its 1 line holds that. ${gone}`);
  });
});

describe("the lines holding some text", () => {
  test("in any case, either of several, with those around them, each line once", () => {
    expect(read(long, { find: "error|fail" })).toEqual({
      output: lines.slice(1_200, 1_207).join("\n"),
    });
    expect(read("a\nb1\nb2\nc\nd\ne\nf\ng\nh\ni\nj\nb3", { find: "B" })).toEqual({
      output: "a\nb1\nb2\nc\nd\ne\n--\nh\ni\nj\nb3",
    });
  });

  test("none, and nothing to look for, say none hold it", () => {
    const none = { output: "", note: "None of its 3,000 lines holds that." };
    for (const find of ["panic", "", " ", "|"]) expect(read(long, { find })).toEqual(none);
  });

  test("more than fit are the first, counted", () => {
    const { output, note } = read(long, { find: "ok" });
    expect(JSON.stringify(output).length).toBeLessThanOrEqual(WHOLE / 2);
    expect(output.startsWith("ok 1,")).toBe(true);
    expect(note).toMatch(/^The first \d+ of 2999 matches: look for something rarer\.$/);
  });
});

test("find counts the matches it shows, those beside another among them, and says when there is nothing to look in", () => {
  const { output, note } = read(Array.from({ length: 400 }, () => "x".repeat(60)).join("\n"), {
    find: "x",
  });
  expect(note).toBe(
    `The first ${output.split("\n").length} of 400 matches: look for something rarer.`,
  );
  expect(read("", { find: "x" })).toEqual({ output: "", note: "There is no output to look in." });
});
