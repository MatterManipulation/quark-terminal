// The terminal a pane draws: xterm.js with Matter's colours and font, drawn
// by its DOM renderer (DESIGN.md says why not WebGL), and never answering the
// program itself: the backend's twin does, so a window shown or not changes
// nothing the program sees.

import { useMatterVariables } from "@matter/sdk/window";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { type ITheme, Terminal } from "@xterm/xterm";
import { type RefObject, useMemo, useSyncExternalStore } from "react";
import { LINK_OSC, swallowMarks } from "../src/marks.js";
import type { Look } from "../src/model.js";
import {
  matchColors,
  mix,
  PALETTE_ROLES,
  paneGround,
  type Rgba,
  type Roles,
  seesGlass,
  themeOf,
} from "./palette.js";

export interface Drawn {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  dispose(): void;
}

/** What the twin handles for the pane: the program's questions to its
 * terminal, which it answers, and the shell's marks, which it reads. */
function answerNothing(term: Terminal) {
  const swallow = () => true;
  const parser = term.parser;
  // Cursor and status reports, device attributes, mode reports, version,
  // window reports, keyboard protocol queries.
  parser.registerCsiHandler({ final: "n" }, swallow);
  parser.registerCsiHandler({ prefix: "?", final: "n" }, swallow);
  parser.registerCsiHandler({ final: "c" }, swallow);
  parser.registerCsiHandler({ prefix: ">", final: "c" }, swallow);
  parser.registerCsiHandler({ prefix: "=", final: "c" }, swallow);
  parser.registerCsiHandler({ intermediates: "$", final: "p" }, swallow);
  parser.registerCsiHandler({ prefix: "?", intermediates: "$", final: "p" }, swallow);
  parser.registerCsiHandler({ prefix: ">", final: "q" }, swallow);
  parser.registerCsiHandler({ final: "t" }, swallow);
  parser.registerCsiHandler({ prefix: "?", final: "u" }, swallow);
  parser.registerDcsHandler({ intermediates: "$", final: "q" }, swallow);
  // Colour queries; setting a colour still draws.
  for (const ident of [4, 10, 11, 12])
    parser.registerOscHandler(ident, (data) => data.includes("?"));
  // No clipboard access for programs.
  parser.registerOscHandler(52, swallow);
  swallowMarks(parser);
}

/** Opens `term` in `element` with its columns as wide as its letters. xterm.js
 * measures a letter on a canvas, which Android's font size leaves as it is
 * while the page's text grows or shrinks by it. Where the page draws another
 * size than asked, xterm.js finds no canvas, and so measures in the page. */
function openAsDrawn(term: Terminal, element: HTMLElement, fontSize: number) {
  element.style.fontSize = `${fontSize}px`;
  const drawn = Number.parseFloat(getComputedStyle(element).fontSize);
  element.style.fontSize = "";
  if (drawn === fontSize) return term.open(element);
  const canvas = globalThis.OffscreenCanvas;
  Object.assign(globalThis, { OffscreenCanvas: undefined });
  try {
    term.open(element);
  } finally {
    globalThis.OffscreenCanvas = canvas;
  }
}

/** Keeps xterm.js's hidden input at the cursor. It goes there itself as what
 * is written moves the cursor, but not as a resize does: left where the cursor
 * was, under a phone's keyboard, the next key has the browser scroll the pane
 * to it and the text out of sight. */
function keepInputAtCursor(term: Terminal) {
  const input = term.textarea;
  const screen = term.element?.querySelector<HTMLElement>(".xterm-screen");
  if (!input || !screen) return;
  term.onRender(() => {
    const { cursorX, cursorY } = term.buffer.active;
    // The size xterm.js gave its screen, read without a layout.
    const { width, height } = screen.style;
    const column = Math.min(cursorX, term.cols - 1);
    input.style.left = `${(column * Number.parseFloat(width)) / term.cols}px`;
    input.style.top = `${(cursorY * Number.parseFloat(height)) / term.rows}px`;
  });
}

/** Links to what xterm never opens, files above all (`ls --hyperlink`),
 * are left out. It would hold a marker for each, and go over all of them at
 * every line that leaves a full history. Paths are links by `linksIn`. */
function onlyWebLinks({ parser }: Terminal) {
  let afterWeb = false;
  parser.registerOscHandler(LINK_OSC, (data) => {
    const at = data.indexOf(";");
    // No link starts: whether one ends is xterm's to say, and only this does.
    if (at < 0 || at === data.length - 1) {
      if (data.trim() === ";") afterWeb = false;
      return false;
    }
    const isWeb = /^\s*https?:/i.test(data.slice(at + 1));
    // One that follows a web link left open is xterm's too: it ends that one.
    const passes = isWeb || afterWeb;
    afterWeb = isWeb;
    return !passes;
  });
}

/** The contrast every foreground is nudged to on what it is drawn on, as
 * programs tuned for another theme would otherwise fade: off when the person
 * keeps programs' exact colours. */
export const contrastFor = (settings: Look) => (settings.exactColors ? 1 : 4.5);

export function draw(
  element: HTMLElement,
  settings: Look,
  look: { theme: ITheme; font: string },
): Drawn {
  const term = new Terminal({
    allowProposedApi: true,
    // Selections and matches are drawn translucent over the text.
    allowTransparency: true,
    fontFamily: look.font,
    fontSize: settings.fontSize,
    lineHeight: 1.2,
    cursorStyle: settings.cursor,
    cursorBlink: settings.cursorBlink,
    cursorInactiveStyle: "outline",
    scrollback: settings.scrollback,
    theme: look.theme,
    drawBoldTextInBrightColors: false,
    minimumContrastRatio: contrastFor(settings),
    macOptionIsMeta: false,
    rightClickSelectsWord: false,
    smoothScrollDuration: 0,
    fastScrollSensitivity: 5,
    scrollOnUserInput: true,
  });
  const unicode = new Unicode11Addon();
  term.loadAddon(unicode);
  term.unicode.activeVersion = "11";
  const fit = new FitAddon();
  term.loadAddon(fit);
  const search = new SearchAddon();
  term.loadAddon(search);
  answerNothing(term);
  onlyWebLinks(term);
  openAsDrawn(term, element, settings.fontSize);
  keepInputAtCursor(term);
  const measureHost = isolateWidthMeasure(term.element);
  // Matter's palette leaves its own keys (Ctrl+K off macOS) to the shell
  // while a terminal has focus.
  term.textarea?.setAttribute("data-matter-keeps-keys", "");
  // Once it is in, a new terminal measures with it from the start.
  if (!symbolsIn) {
    unmeasured.add(term);
    void loadSymbols();
  }
  const dispose = () => {
    unmeasured.delete(term);
    term.dispose();
    measureHost?.remove();
  };
  return { term, fit, search, dispose };
}

const MEASURE_CSS =
  ":host{user-select:none;-webkit-user-select:none;pointer-events:none}" +
  ".xterm-char-measure-element{display:inline-block;visibility:hidden;position:absolute;top:0;left:-9999em;line-height:normal;user-select:none;-webkit-user-select:none}";

/** Puts the element xterm measures characters in out of reach of the page's
 * styles, in a shadow root: Matter's window has rules on what is inside it
 * (`:has()`), so for each character the browser went over the whole window.
 * Left where it is when it isn't what xterm 6.0.0 makes. */
export function isolateWidthMeasure(root: HTMLElement | undefined): HTMLElement | undefined {
  const helpers = root?.querySelector(".xterm-helpers");
  if (!(helpers instanceof HTMLElement)) return undefined;
  const container = Array.from(helpers.children).find(
    (each): each is HTMLDivElement =>
      each instanceof HTMLDivElement &&
      each.classList.contains("xterm-width-cache-measure-container"),
  );
  if (!container || container.children.length === 0) return undefined;
  for (const child of container.children)
    if (
      !(child instanceof HTMLSpanElement) ||
      !child.classList.contains("xterm-char-measure-element")
    )
      return undefined;
  const doc = helpers.ownerDocument;
  const host = doc.createElement("div");
  if (typeof host.attachShadow !== "function") return undefined;
  host.className = "terminal-width-measure";
  host.setAttribute("aria-hidden", "true");
  host.setAttribute("inert", "");
  host.inert = true;
  host.style.cssText =
    "position:absolute;top:0;left:-9999px;width:0;height:0;overflow:hidden;contain:strict;pointer-events:none;user-select:none;-webkit-user-select:none;";
  const shadow = host.attachShadow({ mode: "open" });
  const style = doc.createElement("style");
  style.textContent = MEASURE_CSS;
  shadow.append(style, container);
  helpers.append(host);
  return host;
}

/** Draws every glyph again at its own width. xterm keeps the width it first
 * measured, another font's for an icon drawn before the symbols font came,
 * until its font setting changes. */
function measureAgain(term: Terminal): void {
  const font = term.options.fontFamily;
  term.options.fontFamily = `${font}, monospace`;
  term.options.fontFamily = font;
}

/** Measures a terminal drawn before the symbols font, once the font is in. One
 * out of the page has no widths to measure: it waits until it is back. */
export function measureLate(term: Terminal): void {
  if (symbolsIn && term.element?.isConnected && unmeasured.delete(term)) measureAgain(term);
}

/** A drawn terminal's look as the person's settings and appearance are now. */
export function restyle(
  term: Terminal,
  settings: Look,
  look: { theme: ITheme; font: string },
): void {
  term.options.theme = look.theme;
  term.options.fontFamily = look.font;
  term.options.fontSize = settings.fontSize;
  term.options.cursorStyle = settings.cursor;
  term.options.cursorBlink = settings.cursorBlink;
  term.options.scrollback = settings.scrollback;
  term.options.minimumContrastRatio = contrastFor(settings);
}

let probe: { element: HTMLElement; context: CanvasRenderingContext2D } | undefined;

/** A colour role as it is drawn now, through the browser's own reading of it:
 * as Matter's page has it, or as it is at `within` (in a view, where glass
 * makes the window role transparent). */
function resolved(role: string, within?: Element): Rgba {
  if (!probe) {
    const element = document.createElement("span");
    element.style.display = "none";
    document.body.append(element);
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return [0, 0, 0, 1];
    probe = { element, context };
  }
  const there = within && getComputedStyle(within).getPropertyValue(role).trim();
  probe.element.style.color = there || `var(${role})`;
  const color = getComputedStyle(probe.element).color;
  probe.context.clearRect(0, 0, 1, 1);
  probe.context.fillStyle = color;
  probe.context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = probe.context.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
}

/** Terminal's symbols font, behind every terminal's text font: the icons
 * people's prompts draw (Nerd Font symbols) without anyone installing it. */
export const SYMBOLS_FONT = "Terminal Symbols";
let symbols: Promise<boolean> | undefined;
let symbolsIn = false;
/** The terminals drawn before it came, which may be never. */
const unmeasured = new Set<Terminal>();

/** The characters the symbols font has: private use, and a few outside it. */
const SYMBOLS_RANGE =
  "U+23FB-23FE, U+2630, U+2665, U+26A1, U+276C-2771, U+2B58, U+E000-F8FF, U+F0000-FFFFF";

/** Gives the page the symbols font, once for every pane, and answers whether
 * it came; one that failed is given again to the next pane. The browser
 * fetches it only when a screen shows one of its characters that the text
 * font lacks, and keeps it: like this module's, its address names the
 * package's revision. */
export function loadSymbols(): Promise<boolean> {
  if (symbols) return symbols;
  const file = new URL("./files/SymbolsNerdFontMono-Regular.woff2", import.meta.url);
  file.search = new URL(import.meta.url).search;
  const face = new FontFace(SYMBOLS_FONT, `url("${file}")`, { unicodeRange: SYMBOLS_RANGE });
  document.fonts.add(face);
  symbols = face.loaded.then(
    () => {
      symbolsIn = true;
      for (const term of unmeasured) measureLate(term);
      return true;
    },
    () => {
      document.fonts.delete(face);
      symbols = undefined;
      return false;
    },
  );
  return symbols;
}

/** The alpha of the window role as an element has it, by the role's text
 * there: reading the text is cheap, resolving its colour is not. */
const alphas = new Map<string, number>();
function windowAlpha(element: Element): number {
  const text = getComputedStyle(element).getPropertyValue("--matter-window").trim();
  let alpha = alphas.get(text);
  if (alpha === undefined) {
    alpha = resolved("--matter-window", element)[3];
    alphas.set(text, alpha);
  }
  return alpha;
}

/** Nothing to subscribe to: the pane renders again whenever Matter's
 * appearance changes, glass included (`useMatterVariables`), and glass is
 * read as it renders. */
const noChanges = () => () => {};

/** Whether the window under `at` is glass (`seesGlass`): read as the pane
 * renders, and once more as it reaches the page. */
function useGlass(at: RefObject<HTMLElement | null>): boolean {
  return useSyncExternalStore(noChanges, () =>
    at.current ? seesGlass(windowAlpha(document.documentElement), windowAlpha(at.current)) : false,
  );
}

/** The terminal's colours and font, following the person's appearance and
 * their own font when they chose one, and the ground its pane paints, which
 * follows the glass of the window at `at`. */
export function useLook(
  fontFamily: string | null,
  at: RefObject<HTMLElement | null>,
): {
  theme: ITheme;
  ground: string;
  /** The quiet ground a list's small screens lie on, solid: the sunken role,
   * or a step off it in the dark, where a phone's page is as dark itself. */
  small: Rgba;
  font: string;
  matches: ReturnType<typeof matchColors>;
} {
  // Changes with the person's appearance, glass among it, which renders the
  // pane again and so reads its glass again.
  const variables = useMatterVariables();
  const glass = useGlass(at);
  return useMemo(() => {
    const roles = Object.fromEntries(PALETTE_ROLES.map((role) => [role, resolved(role)])) as Roles;
    const mode = (variables["color-scheme"] ?? "").includes("light") ? "light" : "dark";
    return {
      theme: themeOf(roles, mode, glass),
      ground: paneGround(roles["--matter-window"], glass),
      small: mix(roles["--matter-text"], roles["--matter-sunken"], mode === "dark" ? 0.06 : 0),
      font: `${fontFamily ?? (variables["--matter-font-mono"] || "monospace")}, "${SYMBOLS_FONT}"`,
      matches: matchColors(roles),
    };
  }, [variables, fontFamily, glass]);
}
