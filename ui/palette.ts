// Matter's theme roles as a terminal's colours: the sixteen ANSI colours, the
// text, cursor and selection, read from the roles every theme defines, so a
// terminal reads well in each, light ones included. A program's own 24-bit
// colours pass through untouched.

import type { ITheme } from "@xterm/xterm";
import type { CellColor, GlimpseRun } from "../src/model.js";

export type Rgba = readonly [r: number, g: number, b: number, a: number];

/** The roles a terminal's colours come from, resolved to colours. */
export const PALETTE_ROLES = [
  "--matter-window",
  "--matter-sunken",
  "--matter-text",
  "--matter-text-strong",
  "--matter-text-secondary",
  "--matter-text-faint",
  "--matter-accent",
  "--matter-border",
  "--matter-hue-1",
  "--matter-hue-2",
  "--matter-hue-3",
  "--matter-hue-4",
  "--matter-hue-5",
  "--matter-hue-6",
] as const;
export type PaletteRole = (typeof PALETTE_ROLES)[number];
export type Roles = Record<PaletteRole, Rgba>;

const channel = (value: number) =>
  Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, "0");

/** A colour as xterm.js takes it: `#rrggbb`, or `#rrggbbaa` when it isn't opaque. */
export function hex([r, g, b, a]: Rgba): string {
  const alpha = a >= 1 ? "" : channel(a * 255);
  return `#${channel(r)}${channel(g)}${channel(b)}${alpha}`;
}

/** `a` mixed into `b` by `amount` (0 is `b`, 1 is `a`), opaque. */
export function mix(a: Rgba, b: Rgba, amount: number): Rgba {
  return [
    a[0] * amount + b[0] * (1 - amount),
    a[1] * amount + b[1] * (1 - amount),
    a[2] * amount + b[2] * (1 - amount),
    1,
  ];
}

const withAlpha = (color: Rgba, alpha: number): Rgba => [color[0], color[1], color[2], alpha];

/** Relative luminance, WCAG's. */
export function luminance([r, g, b]: Rgba): number {
  const linear = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG's contrast ratio between two opaque colours. */
export function contrast(a: Rgba, b: Rgba): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** The contrast every colour a program prints keeps against the terminal. */
export const READABLE = 4.5;

/** `color` as it reads on `ground`: as it is when it does, else moved toward
 * `ink` (the theme's strongest text) only as far as it takes. */
export function readable(color: Rgba, ground: Rgba, ink: Rgba, ratio = READABLE): Rgba {
  const opaque = withAlpha(color, 1);
  if (contrast(opaque, ground) >= ratio) return opaque;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 16; step++) {
    const middle = (low + high) / 2;
    if (contrast(mix(ink, opaque, middle), ground) >= ratio) high = middle;
    else low = middle;
  }
  return mix(ink, opaque, high);
}

/** Whether a pane shows its window's glass: the window role is more
 * see-through at the pane than on the page, as Matter's glass makes it in a
 * view. A gluon's box, which restores the solid role, and a theme whose own
 * window is translucent (the same at the pane as on the page) never count. */
export function seesGlass(onPage: number, atPane: number): boolean {
  return atPane < onPage;
}

/** What a pane's screen paints under its terminal: the solid ground where its
 * window is solid; over glass, nothing, so the pane is as transparent as any
 * other quark's window. */
export function paneGround(ground: Rgba, glass: boolean): string {
  return hex(withAlpha(ground, glass ? 0 : 1));
}

/**
 * The terminal's colours for a theme. The background is the window's colour
 * made solid (DESIGN.md, "A terminal on its window's glass"); over glass, the
 * same colour with no alpha, so xterm.js paints nothing and the pane's ground
 * (`paneGround`) shows, while its minimum contrast, dim text and selection,
 * which read only the colour's channels, compute against the solid ground.
 * The ANSI colours are the theme's category hues, their bright forms leaning
 * toward the strongest text, black and white following the theme's mode; then
 * each reads on the background (`READABLE`), as a good light or dark terminal
 * theme does. The one left as it is: a dark theme's black, which programs
 * paint behind text. A program's own 24-bit colours are nudged where they're
 * drawn, by xterm.js's minimum contrast (`contrastFor`), unless the person
 * keeps them exact.
 */
export function themeOf(roles: Roles, mode: "dark" | "light", glass = false): ITheme {
  const ground = withAlpha(roles["--matter-window"], 1);
  const text = roles["--matter-text"];
  const strong = roles["--matter-text-strong"];
  const faint = roles["--matter-text-faint"];
  const sunken = withAlpha(roles["--matter-sunken"], 1);
  const accent = roles["--matter-accent"];
  const dark = mode === "dark";
  // A little over the line, so rounding to whole channels stays over it.
  const ink = (color: Rgba) => hex(readable(color, ground, strong, READABLE + 0.05));
  const pair = (role: PaletteRole) => {
    const color = roles[role];
    return [ink(color), ink(mix(strong, color, 0.25))] as const;
  };
  const [red, brightRed] = pair("--matter-hue-5");
  const [green, brightGreen] = pair("--matter-hue-3");
  const [yellow, brightYellow] = pair("--matter-hue-2");
  const [blue, brightBlue] = pair("--matter-hue-6");
  const [magenta, brightMagenta] = pair("--matter-hue-4");
  const [cyan, brightCyan] = pair("--matter-hue-1");
  return {
    background: hex(glass ? withAlpha(ground, 0) : ground),
    foreground: hex(text),
    cursor: hex(accent),
    cursorAccent: hex(dark ? sunken : ground),
    selectionBackground: hex(withAlpha(accent, 0.32)),
    selectionInactiveBackground: hex(withAlpha(text, 0.16)),
    scrollbarSliderBackground: hex(withAlpha(text, 0.18)),
    scrollbarSliderHoverBackground: hex(withAlpha(text, 0.3)),
    scrollbarSliderActiveBackground: hex(withAlpha(text, 0.42)),
    overviewRulerBorder: hex([0, 0, 0, 0]),
    black: dark ? hex(sunken) : ink(strong),
    brightBlack: ink(faint),
    // In a light theme, white is a grey that still reads on the window: many
    // programs print in white, assuming a dark terminal.
    white: ink(dark ? text : mix(text, ground, 0.62)),
    brightWhite: ink(dark ? strong : mix(text, ground, 0.48)),
    red,
    brightRed,
    green,
    brightGreen,
    yellow,
    brightYellow,
    blue,
    brightBlue,
    magenta,
    brightMagenta,
    cyan,
    brightCyan,
  };
}

const NAMED = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const satisfies readonly (keyof ITheme)[];

/** `#rrggbb` as its channels; black for none. */
const rgbaOf = (text = ""): Rgba => {
  const value = Number.parseInt(text.slice(1, 7), 16);
  return [value >> 16, (value >> 8) & 255, value & 255, 1];
};

/** A cell's colour: the theme's sixteen, then the cube and the greys every
 * terminal has at the same numbers, or the program's own. */
function cellColor(color: CellColor, theme: ITheme): Rgba {
  if (typeof color === "string") return rgbaOf(color);
  const named = NAMED[color];
  if (named) return rgbaOf(theme[named]);
  if (color >= 232) {
    const grey = 8 + (color - 232) * 10;
    return [grey, grey, grey, 1];
  }
  const step = (at: number) => (at === 0 ? 0 : 55 + at * 40);
  const at = color - 16;
  return [step(Math.floor(at / 36)), step(Math.floor(at / 6) % 6), step(at % 6), 1];
}

const BLACK: Rgba = [0, 0, 0, 1];
const WHITE: Rgba = [255, 255, 255, 1];

/** `color` as xterm.js's minimum contrast nudges it on `behind`: away from it
 * first, the other way where there is no room. */
function nudged(color: Rgba, behind: Rgba, ratio: number): Rgba {
  if (contrast(color, behind) >= ratio) return color;
  const darker = luminance(color) < luminance(behind);
  const away = readable(color, behind, darker ? BLACK : WHITE, ratio);
  if (contrast(away, behind) >= ratio) return away;
  const other = readable(color, behind, darker ? WHITE : BLACK, ratio);
  return contrast(other, behind) > contrast(away, behind) ? other : away;
}

/** What xterm.js never nudges: a prompt's drawn edges, boxes and blocks, which
 * meet the ground beside them. */
const DRAWN_EDGE = /^[\ue0a4-\ue0d6\u2500-\u259f]/;

/** The colours of a run in the list's small screen, on `ground`, as a pane
 * draws its cells: each nudged to read unless the person keeps them `exact`. */
export function runColors(
  run: GlimpseRun,
  theme: ITheme,
  ground: Rgba,
  exact: boolean,
): { color: string; background?: string } {
  const fg = run.fg === undefined ? rgbaOf(theme.foreground) : cellColor(run.fg, theme);
  const bg = run.bg === undefined ? ground : cellColor(run.bg, theme);
  const [ink, behind] = run.inverse ? [bg, fg] : [fg, bg];
  const kept = exact || DRAWN_EDGE.test(run.text);
  // Dim text needs half the contrast, else it would read as any other.
  const read = kept ? ink : nudged(ink, behind, READABLE / (run.dim ? 2 : 1));
  const color = hex(run.dim && read === ink ? mix(ink, behind, 0.5) : read);
  return run.inverse || run.bg !== undefined ? { color, background: hex(behind) } : { color };
}

/** The find bar's match colours, in the same roles. */
export function matchColors(roles: Roles) {
  const accent = roles["--matter-accent"];
  return {
    matchBackground: hex(withAlpha(accent, 0.28)),
    matchBorder: hex([0, 0, 0, 0]),
    matchOverviewRuler: hex(accent),
    activeMatchBackground: hex(withAlpha(accent, 0.55)),
    activeMatchBorder: hex(accent),
    activeMatchColorOverviewRuler: hex(accent),
  };
}
