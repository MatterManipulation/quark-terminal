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

// Nor has it fonts: the symbols font never comes.
class NoFont {
  loaded = new Promise(() => {});
}
Object.assign(document, { fonts: { add: () => undefined } });

let drawn: Drawn;
const opened = () => {
  const host = document.body.appendChild(document.createElement("div"));
  drawn = draw(host, DEFAULT_SETTINGS, { theme: {}, font: "monospace" });
  return drawn.term;
};
beforeEach(() => {
  vi.stubGlobal("FontFace", NoFont);
  // jsdom lays nothing out: 32 letters are 320 wide, a line 16 high.
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
});
afterEach(() => {
  drawn.dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

test("columns are as wide as the letters where a phone draws text at a size of its own", () => {
  // A canvas measures the size asked for, 10 to a letter, whatever the page draws.
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext = () => ({
        measureText: () => ({ width: 10, fontBoundingBoxAscent: 12, fontBoundingBoxDescent: 4 }),
      });
    },
  );
  const canvas = globalThis.OffscreenCanvas;
  const widthOf = (term: ReturnType<typeof opened>) => {
    term.resize(40, 6);
    return term.element?.querySelector<HTMLElement>(".xterm-screen")?.style.width;
  };
  expect(widthOf(opened())).toBe("400px");
  drawn.dispose();

  // Android's font size at 0.8: the page's letters are 8 wide.
  const asked = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
    const style = asked(element);
    const fontSize = `${Number.parseFloat(style.fontSize) * 0.8}px`;
    return new Proxy(style, {
      get: (own, key) => (key === "fontSize" ? fontSize : Reflect.get(own, key)),
    });
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(256);
  expect(widthOf(opened())).toBe("320px");
  expect(globalThis.OffscreenCanvas).toBe(canvas);
});
