// @vitest-environment jsdom
// xterm's width-measurement container moves into a hidden, inert, contained
// shadow root inside `.xterm-helpers`: font updates still reach it, moving
// `term.element` out and back carries it along, closing leaves nothing behind,
// and an unexpected DOM shape is left untouched.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../src/model.js";
import { draw, isolateWidthMeasure, restyle } from "../ui/xterm.js";

window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
})) as never;
// jsdom has no fonts: one a terminal loads never comes.
vi.stubGlobal(
  "FontFace",
  class {
    loaded = new Promise(() => undefined);
  },
);
Object.assign(document, { fonts: { add: () => undefined } });

const LOOK = {
  theme: { background: "#000000", foreground: "#ffffff" },
  font: '"JetBrains Mono", monospace',
};

describe("wide-character width measurement isolation", () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
    host = document.createElement("div");
    document.body.append(host);
  });

  afterEach(() => {
    host.remove();
    vi.restoreAllMocks();
  });

  test("moves the width-cache container into a hidden, inert shadow root and leaves nothing on dispose", () => {
    const drawn = draw(host, DEFAULT_SETTINGS, LOOK);

    // No longer in the light DOM where ancestor `:has()` rules can see mutations.
    expect(host.querySelector(".xterm-width-cache-measure-container")).toBeNull();

    const measureHost = host.querySelector<HTMLElement>(".xterm-helpers > .terminal-width-measure");
    expect(measureHost).toBeInstanceOf(HTMLDivElement);
    expect(measureHost?.getAttribute("aria-hidden")).toBe("true");
    expect(measureHost?.hasAttribute("inert")).toBe(true);
    expect(measureHost?.style.contain).toBe("strict");
    expect(measureHost?.style.pointerEvents).toBe("none");

    const shadow = measureHost?.shadowRoot;
    expect(shadow).toBeInstanceOf(ShadowRoot);
    const container = shadow?.querySelector<HTMLElement>(".xterm-width-cache-measure-container");
    expect(container).toBeInstanceOf(HTMLDivElement);
    expect(container?.querySelectorAll(".xterm-char-measure-element")).toHaveLength(4);
    expect(shadow?.querySelector("style")?.textContent).toContain(".xterm-char-measure-element");

    // Changing font family and font size through `restyle` still reaches the container.
    restyle(
      drawn.term,
      { ...DEFAULT_SETTINGS, fontSize: 18 },
      { ...LOOK, font: '"Cascadia Code", monospace' },
    );
    expect(container?.style.fontSize).toBe("18px");
    expect(container?.style.fontFamily).toContain("Cascadia Code");

    // Disposing the pane leaves nothing behind in the page.
    drawn.dispose();
    expect(host.querySelector(".terminal-width-measure")).toBeNull();
    expect(document.querySelector(".terminal-width-measure")).toBeNull();
    expect(document.querySelector(".xterm-width-cache-measure-container")).toBeNull();
  });

  test("moves with term.element when a pane is kept out of the page and put back", () => {
    const drawn = draw(host, DEFAULT_SETTINGS, LOOK);
    const termEl = drawn.term.element;
    expect(termEl).toBeDefined();
    if (!termEl) return;

    // Detach as kept-screens does when switching away from a tab.
    termEl.remove();
    expect(host.querySelector(".terminal-width-measure")).toBeNull();
    expect(document.querySelector(".terminal-width-measure")).toBeNull();

    // Put back into a fresh pane host.
    const nextHost = document.createElement("div");
    document.body.append(nextHost);
    nextHost.append(termEl);
    const measureHost = nextHost.querySelector<HTMLElement>(".terminal-width-measure");
    expect(
      measureHost?.shadowRoot?.querySelector(".xterm-width-cache-measure-container"),
    ).toBeInstanceOf(HTMLDivElement);

    drawn.dispose();
    nextHost.remove();
    expect(document.querySelector(".terminal-width-measure")).toBeNull();
  });

  test("leaves everything untouched when xterm's DOM is not what is expected", () => {
    // Missing `.xterm-helpers`.
    const bare = document.createElement("div");
    expect(isolateWidthMeasure(bare)).toBeUndefined();
    expect(bare.innerHTML).toBe("");

    // Missing `.xterm-width-cache-measure-container`.
    const noContainer = document.createElement("div");
    noContainer.innerHTML = `<div class="xterm-helpers"><textarea></textarea></div>`;
    const beforeNoContainer = noContainer.innerHTML;
    expect(isolateWidthMeasure(noContainer)).toBeUndefined();
    expect(noContainer.innerHTML).toBe(beforeNoContainer);

    // Container nested deeper than expected (not a direct child of `.xterm-helpers`).
    const nested = document.createElement("div");
    nested.innerHTML = `<div class="xterm-helpers"><div><div class="xterm-width-cache-measure-container"><span class="xterm-char-measure-element"></span></div></div></div>`;
    const beforeNested = nested.innerHTML;
    expect(isolateWidthMeasure(nested)).toBeUndefined();
    expect(nested.innerHTML).toBe(beforeNested);

    // Unexpected child inside container.
    const wrongChild = document.createElement("div");
    wrongChild.innerHTML = `<div class="xterm-helpers"><div class="xterm-width-cache-measure-container"><div class="other"></div></div></div>`;
    const beforeWrong = wrongChild.innerHTML;
    expect(isolateWidthMeasure(wrongChild)).toBeUndefined();
    expect(wrongChild.innerHTML).toBe(beforeWrong);
  });
});
