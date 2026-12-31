// @vitest-environment jsdom
// xterm.js as Terminal draws it, where a phone needs it otherwise than it comes.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../src/model.js";
import { type Drawn, draw } from "../ui/xterm.js";

window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
})) as never;

let drawn: Drawn;
const opened = () => {
  const host = document.body.appendChild(document.createElement("div"));
  drawn = draw(host, DEFAULT_SETTINGS, { theme: {}, font: "monospace" });
  return drawn.term;
};
beforeEach(() => {
  // jsdom lays nothing out: 32 letters are 320 wide, a line 16 high.
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
});
afterEach(() => {
  drawn.dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

test("the hidden input is at the cursor once a resize moved it, so no key scrolls the pane away", async () => {
  const term = opened();
  term.resize(40, 20);
  await new Promise<void>((done) => term.write(`${"hi\r\n".repeat(15)}$ `, done));
  const rowOf = () => {
    const { top, height } = (term.textarea as HTMLElement).style;
    return Number.parseFloat(top) / Number.parseFloat(height);
  };
  expect(rowOf()).toBe(15);
  // The keyboard comes: the rows above go to the scrollback, and nothing is written.
  term.resize(40, 6);
  await vi.waitFor(() => expect(rowOf()).toBe(5));
  expect(term.buffer.active.cursorY).toBe(5);
});
