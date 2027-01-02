import * as Schema from "effect/Schema";
import { describe, expect, test } from "vitest";
import { newView, paneOf, paneSchema } from "../src/ids.js";
import type { Layout } from "../src/layout.js";
import {
  afterClosing,
  arranged,
  moved,
  resized,
  showing,
  splitBeside,
  tabOf,
  tabsSchema,
  tabsWith,
  terminalsOf,
  withoutTerminal,
} from "../src/layout.js";
import { type ProposalView, type Pull, shortPath, type TerminalRow } from "../src/model.js";
import { cardTop } from "../ui/card-top.js";
import {
  contrast,
  PALETTE_ROLES,
  paneGround,
  type Rgba,
  type Roles,
  runColors,
  seesGlass,
  themeOf,
} from "../ui/palette.js";
import { type Clipped, pasteClipboard, previews } from "../ui/pane-paste.js";
import { planOf } from "../ui/pane-screen.js";
import {
  closingAsks,
  markOf,
  moreLine,
  ordered,
  programOf,
  startsOnArrival,
  subtitle,
} from "../ui/rows.js";

describe("tabs and splits", () => {
  const a: Layout = { terminal: "ta000" };
  const b: Layout = { terminal: "tb000" };
  const c: Layout = { terminal: "tc000" };
  const split = (direction: "right" | "down", ...children: [Layout, number][]): Layout => ({
    split: direction,
    children: children.map(([layout, share]) => ({ layout, share })),
  });

  test("closing a terminal goes to another in its tab first, then to the tab before", () => {
    const d: Layout = { terminal: "td000" };
    const tabs = [a, split("right", [b, 0.5], [c, 0.5]), d];
    // A pane of the split in the second tab: its other pane, not the tab before.
    expect(afterClosing(tabs, "tc000")).toBe("tb000");
    // The only terminal of its tab: the tab before's.
    expect(afterClosing(tabs, "td000")).toBe("tb000");
    expect(afterClosing(tabs, "ta000")).toBeUndefined();
  });

  test("a split beside a terminal, then another the same way shares its space", () => {
    const once = splitBeside(a, "ta000", "tb000", "right");
    expect(once).toEqual(split("right", [a, 0.5], [b, 0.5]));
    expect(splitBeside(once, "tb000", "tc000", "right")).toEqual(
      split("right", [a, 0.5], [b, 0.25], [c, 0.25]),
    );
    const down = splitBeside(once, "tb000", "tc000", "down");
    expect(down).toEqual(split("right", [a, 0.5], [split("down", [b, 0.5], [c, 0.5]), 0.5]));
    expect(terminalsOf(down)).toEqual(["ta000", "tb000", "tc000"]);
  });

  test("taking a terminal out gives its space back; a split of one becomes it", () => {
    const tabs = [split("right", [a, 0.5], [b, 0.25], [c, 0.25]), { terminal: "td000" }];
    expect(withoutTerminal(tabs, "tc000")).toEqual([
      split("right", [a, 0.5 / 0.75], [b, 0.25 / 0.75]),
      { terminal: "td000" },
    ]);
    expect(withoutTerminal([split("down", [a, 0.5], [b, 0.5])], "ta000")).toEqual([b]);
    expect(withoutTerminal(tabs, "td000")).toHaveLength(1);
  });

  test("showing a terminal no tab shows adds a tab; moving and resizing keep the rest", () => {
    expect(showing([a], "ta000")).toEqual([a]);
    expect(showing([a], "tb000")).toEqual([a, b]);
    expect(tabOf([a, b], "tb000")).toBe(1);
    expect(moved([a, b, c], 0, 2).map((tab) => terminalsOf(tab)[0])).toEqual([
      "tb000",
      "tc000",
      "ta000",
    ]);
    const nested = split("right", [a, 0.5], [split("down", [b, 0.5], [a, 0.5]), 0.5]);
    expect(resized(nested, [1], [0.3, 0.7])).toEqual(
      split("right", [a, 0.5], [split("down", [b, 0.3], [a, 0.7]), 0.5]),
    );
  });

  test("a new terminal gets a tab of its own, or splits the tab of the one beside it", () => {
    const tabs = [a, split("down", [b, 0.5], [c, 0.5])];
    expect(tabsWith(tabs, "td000", undefined)).toEqual([...tabs, { terminal: "td000" }]);
    expect(tabsWith(tabs, "td000", { terminal: "tc000", split: "right" })).toEqual([
      a,
      split("down", [b, 0.5], [split("right", [c, 0.5], [{ terminal: "td000" }, 0.5]), 0.5]),
    ]);
    // Beside one no tab shows: a tab of its own.
    expect(tabsWith(tabs, "td000", { terminal: "tz000", split: "down" })).toEqual([
      ...tabs,
      { terminal: "td000" },
    ]);
  });

  test("what tabsWith and arranged answer is made anew, never the tabs they were given", () => {
    const tabs = [split("right", [a, 0.5], [b, 0.5])];
    const made = tabsWith(tabs, "tc000", undefined);
    expect(made[0]).toEqual(tabs[0]);
    expect(made[0]).not.toBe(tabs[0]);
    const kept = arranged(tabs, { kind: "show", terminal: "ta000" });
    expect(kept[0]).toEqual(tabs[0]);
    expect(kept[0]).not.toBe(tabs[0]);
  });

  test("each change to the tabs, named by a terminal a tab shows", () => {
    const tabs = [a, split("right", [b, 0.5], [c, 0.5]), { terminal: "td000" }];
    const firsts = (each: readonly Layout[]) => each.map((tab) => terminalsOf(tab)[0]);
    expect(arranged(tabs, { kind: "show", terminal: "tb000" })).toEqual(tabs);
    expect(arranged(tabs, { kind: "show", terminal: "te000" })).toEqual([
      ...tabs,
      { terminal: "te000" },
    ]);
    // A split's tab is named by any terminal in it.
    expect(arranged(tabs, { kind: "hide", tab: "tc000" })).toEqual([a, { terminal: "td000" }]);
    expect(firsts(arranged(tabs, { kind: "move", tab: "td000", onto: "ta000" }))).toEqual([
      "td000",
      "ta000",
      "tb000",
    ]);
    expect(firsts(arranged(tabs, { kind: "move", tab: "ta000", onto: "tc000" }))).toEqual([
      "tb000",
      "ta000",
      "td000",
    ]);
    expect(arranged(tabs, { kind: "share", tab: "tb000", path: [], shares: [0.2, 0.8] })).toEqual([
      a,
      split("right", [b, 0.2], [c, 0.8]),
      { terminal: "td000" },
    ]);
  });

  test("a change about a terminal no tab shows changes nothing", () => {
    const tabs = [a, split("right", [b, 0.5], [c, 0.5])];
    expect(arranged(tabs, { kind: "hide", tab: "tz000" })).toEqual(tabs);
    expect(arranged(tabs, { kind: "move", tab: "tz000", onto: "ta000" })).toEqual(tabs);
    expect(arranged(tabs, { kind: "move", tab: "ta000", onto: "tz000" })).toEqual(tabs);
    expect(arranged(tabs, { kind: "share", tab: "tz000", path: [], shares: [0.1, 0.9] })).toEqual(
      tabs,
    );
  });

  test("tabs are read by one schema: splits of two to eight, nested four deep at most", () => {
    const deep = (depth: number): Layout =>
      depth === 0 ? a : split("right", [deep(depth - 1), 0.5], [b, 0.5]);
    expect(Schema.is(tabsSchema)([deep(4)])).toBe(true);
    expect(Schema.is(tabsSchema)([deep(5)])).toBe(false);
    expect(Schema.is(tabsSchema)([split("down", [a, 1])])).toBe(false);
    expect(Schema.is(tabsSchema)([{ split: "down", parts: [a, b], sizes: [0.5, 0.5] }])).toBe(
      false,
    );
  });
});

describe("the sidebar", () => {
  const row = (id: string, over: Partial<TerminalRow> = {}): TerminalRow => ({
    id,
    name: id,
    cwd: "/Users/sam/work",
    shell: "/bin/zsh",
    status: { state: "prompt" },
    integrated: true,
    failed: false,
    unseen: false,
    screenTooLarge: false,
    ...over,
  });
  const proposal = (terminal: string, agent: string): ProposalView => ({
    id: `p-${terminal}-${agent}`,
    terminal,
    agent: { name: agent },
    command: "make",
    why: "Build it",
    state: { state: "waiting" },
  });

  test("running first, ended after, in the order they were opened; search by name, folder or command", () => {
    const rows = [
      row("old", { status: { state: "ended", how: "Ended" } }),
      row("api", { status: { state: "running", command: "npm test" } }),
      row("web", { cwd: "/Users/sam/site" }),
    ];
    expect(ordered(rows, "").map((each) => each.id)).toEqual(["api", "web", "old"]);
    expect(ordered(rows, "NPM").map((each) => each.id)).toEqual(["api"]);
    expect(ordered(rows, "site").map((each) => each.id)).toEqual(["web"]);
  });

  test("what a row says, and what it marks", () => {
    expect(subtitle(row("a"), "/Users/sam")).toBe("~/work");
    expect(
      subtitle(row("a", { status: { state: "running", command: "vim notes.md" } }), "/Users/sam"),
    ).toBe("vim notes.md");
    expect(shortPath("/Users/samuel/x", "/Users/sam")).toBe("/Users/samuel/x");
    expect(markOf(row("a", { failed: true }), [proposal("a", "Claude")])).toBe("proposal");
    expect(markOf(row("a", { failed: true }), [])).toBe("failed");
    expect(markOf(row("a", { unseen: true }), [])).toBe("unseen");
  });

  test("a tab names the program a command line runs", () => {
    expect(programOf("npm test -- --watch")).toBe("npm");
    expect(programOf("NODE_ENV=test FOO=1 /usr/local/bin/node app.js")).toBe("node");
    expect(programOf("   ")).toBeUndefined();
    // What runs is a chain's last command, a pipe's first.
    expect(programOf("cd ~/site && npm run dev")).toBe("npm");
    expect(programOf("make || true; tail -f log.txt | grep error")).toBe("tail");
  });

  test("closing asks only while a program runs, naming it", () => {
    expect(closingAsks(row("a"))).toBeUndefined();
    expect(closingAsks(row("a", { status: { state: "running", command: "npm run dev" } }))).toBe(
      "npm run dev",
    );
    expect(closingAsks(row("a", { status: { state: "ended", how: "Ended" } }))).toBeUndefined();
    // A shell without integration may be running anything.
    expect(closingAsks(row("a", { status: { state: "open" } }))).toBe("Its shell");
  });

  test("the proposals waiting under the one shown", () => {
    expect(moreLine([])).toBeUndefined();
    expect(moreLine([proposal("a", "Claude"), proposal("a", "Claude")])).toBe("2 more from Claude");
    expect(
      moreLine([proposal("a", "Claude"), proposal("a", "Codex"), proposal("a", "Matter's agent")]),
    ).toBe("3 more from Claude, Codex and Matter's agent");
  });
});

describe("colours from the theme's roles", () => {
  const rgb = (hex: string): Rgba => [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
    1,
  ];
  /** Roles as Matter derives them for two themes, a dark and a light one. */
  const roles = (values: string[]): Roles =>
    Object.fromEntries(
      PALETTE_ROLES.map((role, index) => [role, rgb(values[index] as string)]),
    ) as Roles;
  // window, sunken, text, strong, secondary, faint, accent, border, hue-1…6
  const dark = roles([
    "#1a1b26",
    "#16161e",
    "#a9b1d6",
    "#c0caf5",
    "#787c99",
    "#5d6085",
    "#7aa2f7",
    "#3b3f55",
    "#7dcfff",
    "#e0af68",
    "#9ece6a",
    "#bb9af7",
    "#f7768e",
    "#7aa2f7",
  ]);
  const light = roles([
    "#eff1f5",
    "#e6e9ef",
    "#4c4f69",
    "#3c3e55",
    "#6c6f85",
    "#8c8fa1",
    "#1e66f5",
    "#bcc0cc",
    "#04a5e5",
    "#df8e1d",
    "#40a02b",
    "#8839ef",
    "#d20f39",
    "#1e66f5",
  ]);

  const parse = (hex: string | undefined) => rgb(hex ?? "#000000");
  const ANSI = [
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
  ] as const;

  test.each([
    ["dark", dark],
    ["light", light],
  ] as const)("in a %s theme, all sixteen colours read on the terminal at 4.5:1", (mode, given) => {
    const theme = themeOf(given, mode);
    const ground = parse(theme.background);
    for (const name of ANSI) {
      // A dark theme's black is what programs paint behind text.
      if (mode === "dark" && name === "black") continue;
      expect(contrast(parse(theme[name]), ground), name).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(parse(theme.foreground), ground)).toBeGreaterThanOrEqual(4.5);
  });

  test("a colour that already reads is left as the theme has it", () => {
    expect(themeOf(dark, "dark").blue).toBe("#7aa2f7");
  });

  describe("a run of the list's small screen", () => {
    const theme = themeOf(dark, "dark");
    const ground: Rgba = [22, 22, 30, 1];
    const of = (run: Parameters<typeof runColors>[0], exact = false) =>
      runColors(run, theme, ground, exact);

    test("is in the terminal's palette, a program's own colours as they are", () => {
      expect(of({ text: "a" })).toEqual({ color: theme.foreground });
      expect(of({ text: "a", fg: 2 })).toEqual({ color: theme.green });
      expect(of({ text: "a", fg: 12 })).toEqual({ color: theme.brightBlue });
      expect(of({ text: "a", fg: 208 })).toEqual({ color: "#ff8700" });
      expect(of({ text: "a", fg: 250 })).toEqual({ color: "#bcbcbc" });
      expect(of({ text: "a", fg: "#50fa7b" })).toEqual({ color: "#50fa7b" });
    });

    test("turned round, has the text's colour behind it and the ground's as its text", () => {
      expect(of({ text: "a", inverse: true })).toEqual({
        color: "#16161e",
        background: theme.foreground,
      });
    });

    test("reads on what is behind it, dark on light and light on dark, unless kept exact", () => {
      const unreadable = { text: "a", fg: "#202030" } as const;
      expect(contrast(parse(of(unreadable).color), ground)).toBeGreaterThanOrEqual(4.45);
      expect(of(unreadable, true).color).toBe("#202030");
      for (const [fg, bg] of [
        ["#808080", "#a0a0a0"],
        ["#a0a0a0", "#808080"],
        ["#ffffff", "#ffff00"],
      ] as const) {
        const { color, background } = of({ text: "a", fg, bg });
        expect(background).toBe(bg);
        expect(contrast(parse(color), parse(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.45);
      }
    });

    test("a prompt's drawn edge keeps its colour, to meet the ground beside it", () => {
      expect(of({ text: "\ue0b0", fg: "#202030" }).color).toBe("#202030");
      expect(of({ text: "█", fg: "#202030" }).color).toBe("#202030");
    });

    test("dim is half way to what is behind it", () => {
      const { color } = of({ text: "a", dim: true });
      expect(contrast(parse(color), ground)).toBeLessThan(
        contrast(parse(theme.foreground), ground),
      );
      expect(contrast(parse(color), ground)).toBeGreaterThan(2.2);
    });
  });

  test("the background is the window's, solid, so dim text draws without a box", () => {
    expect(themeOf({ ...dark, "--matter-window": [26, 27, 38, 0.5] }, "dark").background).toBe(
      "#1a1b26",
    );
  });

  test("with no glass, the terminal and its pane are drawn exactly as before glass followed", () => {
    // themeOf's answer for this theme before the pane followed glass.
    const before = {
      background: "#1a1b26",
      foreground: "#a9b1d6",
      cursor: "#7aa2f7",
      cursorAccent: "#16161e",
      selectionBackground: "#7aa2f752",
      selectionInactiveBackground: "#a9b1d629",
      scrollbarSliderBackground: "#a9b1d62e",
      scrollbarSliderHoverBackground: "#a9b1d64d",
      scrollbarSliderActiveBackground: "#a9b1d66b",
      overviewRulerBorder: "#00000000",
      black: "#16161e",
      brightBlack: "#7c81a8",
      white: "#a9b1d6",
      brightWhite: "#c0caf5",
      red: "#f7768e",
      brightRed: "#e98ba8",
      green: "#9ece6a",
      brightGreen: "#a7cd8d",
      yellow: "#e0af68",
      brightYellow: "#d8b68b",
      blue: "#7aa2f7",
      brightBlue: "#8cacf7",
      magenta: "#bb9af7",
      brightMagenta: "#bca6f7",
      cyan: "#7dcfff",
      brightCyan: "#8ecefd",
    };
    expect(themeOf(dark, "dark")).toEqual(before);
    expect(themeOf(dark, "dark", false)).toEqual(before);
    expect(paneGround(dark["--matter-window"], false)).toBe(before.background);
    expect(paneGround(light["--matter-window"], false)).toBe(themeOf(light, "light").background);
  });

  test.each([
    ["dark", dark],
    ["light", light],
  ] as const)(
    "over glass, a %s theme's colours are worked out on the solid ground",
    (mode, given) => {
      const solid = themeOf(given, mode);
      const glass = themeOf(given, mode, true);
      // The same channels with no alpha: xterm.js paints nothing, and its
      // minimum contrast, dim text and selection read the solid colour.
      expect(glass.background).toBe(`${solid.background}00`);
      expect({ ...glass, background: solid.background }).toEqual(solid);
    },
  );

  test("a pane sees glass only where its window role is more see-through than on the page", () => {
    // A view under glass: the window role is transparent there.
    expect(seesGlass(1, 0)).toBe(true);
    // No glass: the role is the page's own, even in a theme whose window is translucent.
    expect(seesGlass(1, 1)).toBe(false);
    expect(seesGlass(0.9, 0.9)).toBe(false);
  });

  test("over glass, the pane paints nothing, as other windows do", () => {
    expect(paneGround(dark["--matter-window"], true)).toBe("#1a1b2600");
  });
});

describe("what a window starts as it arrives", () => {
  test("asked for a new terminal, one, once; with none at all, a first one; else none", () => {
    expect(startsOnArrival({ new: true }, 3)).toBe("new");
    expect(startsOnArrival({ new: true }, 0)).toBe("new");
    expect(startsOnArrival({}, 0)).toBe("first");
    expect(startsOnArrival({ terminal: "tabcd1" }, 2)).toBeUndefined();
  });
});

describe("a pane catching up with its terminal", () => {
  const snapshot = (data: string | null): Pull => ({
    kind: "snapshot",
    seq: 7,
    cols: 80,
    rows: 24,
    data,
    marks: [],
    blocks: [],
  });
  const events: Pull = {
    kind: "steps",
    steps: [{ kind: "printed", seq: 8, data: "x", marks: [], blocks: [] }],
  };
  const nothingNew: Pull = { kind: "steps", steps: [] };

  test("draws a screen it's sent, and the steps after it", () => {
    expect(planOf(snapshot("$ "), false)).toEqual({ kind: "draw", after: 7 });
    expect(planOf(events, false)).toEqual({ kind: "apply" });
  });

  test("a screen too large to send is unavailable, never drawn empty, until a later one comes", () => {
    expect(planOf(snapshot(null), false)).toEqual({ kind: "unavailable", after: 7 });
    // What it prints next isn't drawn over nothing: the pane asks for the screen again.
    expect(planOf(events, true)).toEqual({ kind: "resync" });
    expect(planOf(snapshot("$ "), true)).toEqual({ kind: "draw", after: 7 });
  });

  test("a wait that ended with nothing new asks for nothing again, unavailable or not", () => {
    expect(planOf(nothingNew, true)).toEqual({ kind: "apply" });
    expect(planOf(nothingNew, false)).toEqual({ kind: "apply" });
  });
});

test("a paste from the clipboard goes by the prompt as it is once the clipboard answers", async () => {
  let atPrompt = false;
  let answer: (text: string) => void = () => undefined;
  const shown: string[] = [];
  const pasted: string[] = [];
  const pasting = pasteClipboard(
    () => new Promise<Clipped>((resolve) => (answer = (text) => resolve({ text, files: false }))),
    () => atPrompt,
    { preview: (text) => shown.push(text), paste: (text) => pasted.push(text), refuse: () => {} },
    true,
  );
  // The command running as Paste was chosen finishes before the clipboard answers.
  atPrompt = true;
  answer("make\nmake install\n");
  await pasting;
  expect(shown).toEqual(["make\nmake install\n"]);
  expect(pasted).toEqual([]);
  // One line, or the shell still running something, goes to the terminal at once.
  expect([previews("make\n", true), previews("a\nb", false)]).toEqual([false, false]);
});

test("away from the terminal's computer, a clipboard that carries files pastes nothing and says why", async () => {
  const pastes = async (clipped: Clipped, here: boolean) => {
    const pasted: string[] = [];
    let refused = 0;
    await pasteClipboard(
      async () => clipped,
      () => false,
      { preview: () => {}, paste: (text) => pasted.push(text), refuse: () => refused++ },
      here,
    );
    return { pasted, refused };
  };
  const file = { text: "/Users/sam/notes.md", files: true };
  expect(await pastes(file, false)).toEqual({ pasted: [], refused: 1 });
  // Plain text is ordinary input anywhere, and at the computer a file's path pastes as before.
  expect(await pastes({ text: "ls -la", files: false }, false)).toEqual({
    pasted: ["ls -la"],
    refused: 0,
  });
  expect(await pastes(file, true)).toEqual({ pasted: ["/Users/sam/notes.md"], refused: 0 });
});

test("one view's pane of one terminal is the same pane each time it is drawn, another view's is another", () => {
  const view = newView();
  // The longest ID a terminal may have still names a pane the wire takes.
  const terminal = `t${"z".repeat(32)}`;
  expect(paneOf(view, terminal)).toBe(paneOf(view, terminal));
  expect(Schema.is(paneSchema)(paneOf(view, terminal))).toBe(true);
  expect(paneOf(newView(), terminal)).not.toBe(paneOf(view, terminal));
  expect(paneOf(view, "tabcd1")).not.toBe(paneOf(view, "tabcd2"));
});

describe("where a proposal's card goes in its pane", () => {
  // A prompt 18 px high; a find bar open at the pane's top, its bottom at 92.
  const find = 92 + 6;

  test("under the prompt when it fits there, and never under the find bar", () => {
    expect(cardTop({ prompt: 40, row: 18, card: 120, room: 600, clear: 8 })).toBe(64);
    expect(cardTop({ prompt: 10, row: 18, card: 120, room: 600, clear: find })).toBe(find);
  });

  test("over the prompt when it doesn't fit under it, still clear of the find bar", () => {
    expect(cardTop({ prompt: 500, row: 18, card: 200, room: 600, clear: 8 })).toBe(294);
    // Too tall to go over the prompt below the find bar: it starts under the bar.
    expect(cardTop({ prompt: 300, row: 18, card: 400, room: 600, clear: find })).toBe(find);
  });
});
