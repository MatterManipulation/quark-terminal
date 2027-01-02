// @vitest-environment jsdom
// A pane under a finger: a drag up or down scrolls the terminal's scrollback,
// row by row, once it is plainly the terminal's; any other touch stays the
// browser's (a tap, a sideways swipe, a pinch, a drag past the scrollback's end).

import { Terminal } from "@xterm/xterm";
import { expect, test } from "vitest";
import { scrollsByTouch } from "../ui/pane-touch.js";

type Point = readonly [x: number, y: number];

/** A touch on `element` with `fingers` down, as the browser sends it. */
const touch = (element: HTMLElement, type: string, ...fingers: Point[]) => {
  const event = new Event(type, { cancelable: true });
  Object.defineProperty(event, "touches", {
    value: fingers.map(([clientX, clientY]) => ({ clientX, clientY })),
  });
  element.dispatchEvent(event);
  return event;
};

/** A pane on a terminal of 30 lines, 4 rows of 10 px, its bottom in view. */
async function pane() {
  const term = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  await new Promise<void>((done) =>
    term.write(Array.from({ length: 30 }, (_, at) => `line ${at}`).join("\r\n"), done),
  );
  const element = document.createElement("div");
  scrollsByTouch(element, term, () => 10);
  return { term, element, at: () => term.buffer.active.viewportY };
}

test("a finger drawn down a pane shows earlier lines, drawn up later ones, a row per row's height", async () => {
  const { element, at } = await pane();
  const bottom = at();
  touch(element, "touchstart", [50, 100]);
  const moved = touch(element, "touchmove", [50, 135]);
  // Three whole rows and a half: three rows back, the half kept for the next move.
  expect(at()).toBe(bottom - 3);
  expect(moved.defaultPrevented).toBe(true);
  touch(element, "touchmove", [50, 140]);
  expect(at()).toBe(bottom - 4);
  touch(element, "touchmove", [50, 120]);
  expect(at()).toBe(bottom - 2);
  touch(element, "touchend");
  // Without a finger down, a move scrolls nothing.
  touch(element, "touchmove", [50, 60]);
  expect(at()).toBe(bottom - 2);
});

test("a tap that jitters, or a sideways swipe, stays the browser's", async () => {
  const { element, at } = await pane();
  const bottom = at();
  touch(element, "touchstart", [50, 100]);
  expect(touch(element, "touchmove", [52, 104]).defaultPrevented).toBe(false);
  touch(element, "touchend");
  touch(element, "touchstart", [50, 100]);
  expect(touch(element, "touchmove", [110, 120]).defaultPrevented).toBe(false);
  expect(touch(element, "touchmove", [170, 135]).defaultPrevented).toBe(false);
  expect(at()).toBe(bottom);
});

test("a drag past the scrollback's end is the holder's to scroll, at either end", async () => {
  const { term, element, at } = await pane();
  // At the bottom, a finger drawn up asks for lines there aren't.
  touch(element, "touchstart", [50, 100]);
  expect(touch(element, "touchmove", [50, 60]).defaultPrevented).toBe(false);
  touch(element, "touchend");
  term.scrollToTop();
  touch(element, "touchstart", [50, 100]);
  expect(touch(element, "touchmove", [50, 140]).defaultPrevented).toBe(false);
  expect(at()).toBe(0);
});

test("a second finger landing makes it a pinch, the browser's, even after the first moved", async () => {
  const { element, at } = await pane();
  const bottom = at();
  touch(element, "touchstart", [50, 100]);
  touch(element, "touchmove", [50, 130]);
  expect(at()).toBe(bottom - 3);
  touch(element, "touchstart", [50, 130], [120, 200]);
  expect(touch(element, "touchmove", [50, 160], [120, 260]).defaultPrevented).toBe(false);
  expect(at()).toBe(bottom - 3);
});

test.each([
  ["full-screen", "\x1b[?1049h"],
  ["mouse-following", "\x1b[?1000h"],
])("a %s program gets the wheel, a line for each row a finger is drawn", async (_, asks) => {
  const { term, element, at } = await pane();
  await new Promise<void>((done) => term.write(asks, done));
  const bottom = at();
  // xterm.js draws nothing in jsdom: what it would draw in stands here.
  const drawn = document.createElement("div");
  Object.defineProperty(term, "element", { value: drawn });
  const turned: number[] = [];
  drawn.addEventListener("wheel", (event) => turned.push(event.deltaY));
  touch(element, "touchstart", [50, 100]);
  expect(touch(element, "touchmove", [50, 125]).defaultPrevented).toBe(true);
  expect(turned).toEqual([-1, -1]);
  touch(element, "touchmove", [50, 95]);
  expect(turned).toEqual([-1, -1, 1, 1]);
  expect(at()).toBe(bottom);
});
