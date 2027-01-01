// @vitest-environment jsdom
// The marks beside a pane's commands, on xterm's own screen opened in the page:
// those on screen are there as their text is, and however many commands a
// terminal has had, the page holds a few screens of them at most.

import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { BlockInfo, MarkAt, Step } from "../src/model.js";
import { paneScreen } from "../ui/pane-screen.js";

window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
})) as never;

const ROWS = 10;
/** The most the page holds: those on screen, and a screen above and below. */
const MOST = 3 * ROWS;

let host: HTMLElement;
beforeEach(() => {
  // jsdom lays nothing out: a character has a size, so xterm draws.
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  host.remove();
  vi.restoreAllMocks();
});

/** A pane's screen, what the person opened there, and its terminal's stream. */
function opened({ scrollback = 1_000 } = {}) {
  const term = new Terminal({ cols: 20, rows: ROWS, scrollback, allowProposedApi: true });
  const search = new SearchAddon();
  term.loadAddon(search);
  term.open(host);
  const chosen: number[] = [];
  const screen = paneScreen(
    { term, fit: new FitAddon(), search, dispose: () => term.dispose() },
    () => "/",
    (block) => chosen.push(block.id),
  );
  let seq = 0;
  let id = 0;
  const printed = (data: string, marks: MarkAt[] = [], blocks: BlockInfo[] = []): Step => ({
    kind: "printed",
    seq: ++seq,
    data,
    marks,
    blocks,
  });
  const draw = (...steps: Step[]) => screen.draw({ kind: "steps", steps });
  /** One command and its `lines` of output, as its shell's marks tell it. */
  const command = (lines = 1, exit = 0): Step[] => {
    const info = { id: ++id, cwd: "/", command: `c${id}` };
    return [
      printed("$ ", [{ block: id, at: "prompt", offset: 0, x: 0 }], [{ id, cwd: "/" }]),
      printed(`c${id}\r\n`, [{ block: id, at: "command", offset: 0, x: 0 }], [info]),
      printed(
        Array.from({ length: lines }, (_, n) => `c${id} out ${n}\r\n`).join(""),
        [{ block: id, at: "end", offset: 0, x: 0 }],
        [{ ...info, exit }],
      ),
    ];
  };
  const commands = async (count: number, lines = 1) => {
    for (let n = 0; n < count; n++) await draw(...command(lines));
  };
  return { term, search, screen, chosen, draw, printed, command, commands };
}

const frame = () => new Promise((drawn) => requestAnimationFrame(drawn));
/** Every frame xterm asked for so far is drawn. */
const drawn = async () => {
  for (let n = 0; n < 4; n++) await frame();
};
/** The mark elements in the page, those xterm hides among them. */
const inPage = () => [...host.querySelectorAll<HTMLElement>(".xterm-decoration")];
/** The commands whose mark the person sees, and on which row. */
const seen = () =>
  inPage()
    .filter((each) => each.style.display !== "none")
    .map((each) => ({
      name: each.querySelector(".terminal-mark")?.getAttribute("aria-label"),
      row: Number.parseFloat(each.style.top) / rowHeight(),
    }))
    .sort((one, other) => one.row - other.row);
const rowHeight = () =>
  Number.parseFloat(host.querySelector<HTMLElement>(".xterm-rows > div")?.style.height ?? "0");
/** The commands whose prompt is on screen, by the text xterm drew. */
const prompts = () =>
  [...host.querySelectorAll(".xterm-rows > div")].flatMap((line, row) => {
    const name = /^\$ (c\d+)/.exec(line.textContent ?? "")?.[1];
    return name ? [{ name, row }] : [];
  });

test("the page holds a few screens of marks, however many commands there were", async () => {
  const at = opened();
  await at.commands(200);
  await drawn();
  expect(seen()).toEqual(prompts());
  expect(seen().length).toBeGreaterThan(2);
  expect(inPage().length).toBeLessThanOrEqual(MOST);

  at.term.scrollToTop();
  await drawn();
  expect(seen()).toEqual(prompts());
  expect(seen()[0]).toEqual({ name: "c1", row: 0 });
  at.term.scrollToBottom();
  await drawn();
  expect(seen()).toEqual(prompts());
  expect(inPage().length).toBeLessThanOrEqual(MOST);
});

test("a mark comes in the same frame as its command, however the person gets there", async () => {
  const at = opened();
  await at.commands(120, 2);
  await drawn();
  const ways: [string, () => void][] = [
    ["a row at a time", () => at.term.scrollLines(-1)],
    ["a page", () => at.term.scrollPages(-1)],
    ["three pages", () => at.term.scrollPages(-3)],
    ["the top", () => at.term.scrollToTop()],
    ["find", () => at.search.findNext("c90 out 1")],
    ["the bottom", () => at.term.scrollToBottom()],
  ];
  for (const [way, go] of ways)
    for (let n = 0; n < (way === "a row at a time" ? 25 : 1); n++) {
      go();
      await frame();
      expect(prompts().length, way).toBeGreaterThan(0);
      expect(seen(), way).toEqual(prompts());
    }
});

test("the whole screen a pane starts from has its marks as it is first drawn", async () => {
  const at = opened();
  const ids = Array.from({ length: 50 }, (_, n) => n + 1);
  // Each command two rows, the cursor on the row after the last.
  const marks = ids.flatMap((id): MarkAt[] => {
    const offset = (id - 1) * 2 - 100;
    return [
      { block: id, at: "prompt", offset, x: 0 },
      { block: id, at: "command", offset: offset + 1, x: 0 },
      { block: id, at: "end", offset: offset + 2, x: 0 },
    ];
  });
  await at.screen.draw({
    kind: "snapshot",
    seq: 9,
    cols: 20,
    rows: ROWS,
    data: ids.map((id) => `$ c${id}\r\nout\r\n`).join(""),
    marks,
    blocks: ids.map((id) => ({ id, cwd: "/", command: `c${id}`, exit: 0 })),
  });
  await frame();
  expect(seen().map(({ name }) => name)).toEqual(["c47", "c48", "c49", "c50"]);
  expect(seen()).toEqual(prompts());
});

test("a mark drawn again is the same one: its state, its rows, its tools", async () => {
  const at = opened();
  await at.draw(...at.command(3, 2));
  await at.commands(60);
  at.term.scrollToTop();
  await drawn();
  const [first] = inPage().filter(
    (each) => each.style.display !== "none" && each.style.top === "0px",
  );
  const mark = first?.querySelector<HTMLButtonElement>(".terminal-mark");
  expect(mark?.dataset).toMatchObject({ state: "failed", rows: "4", typed: "1" });
  expect(Number.parseFloat(first?.style.height ?? "")).toBe(4 * rowHeight());
  for (const event of ["pointerenter", "focus", "click"]) mark?.dispatchEvent(new Event(event));
  expect(at.chosen).toEqual([1, 1, 1]);
});

test("a command that ends out of sight has its whole mark once the person is back", async () => {
  const at = opened();
  const [asked, ran, ended] = at.command(25) as [Step, Step, Step];
  await at.draw(asked, ran);
  await drawn();
  const running = host.querySelector<HTMLElement>(".terminal-mark");
  expect(running?.dataset).toMatchObject({ state: "running", rows: "1" });
  await at.draw(ended);
  await at.commands(30);
  await drawn();
  expect(seen().map(({ name }) => name)).not.toContain("c1");
  at.term.scrollToTop();
  await drawn();
  const back = host.querySelector<HTMLElement>('[aria-label="c1"]');
  expect(back?.dataset).toMatchObject({ state: "ok", rows: "26" });
});

test("lines that wrap anew leave each mark at its command", async () => {
  const at = opened();
  await at.draw(at.printed(`${"a long line ".repeat(9)}\r\n`));
  await at.commands(80);
  for (const cols of [11, 40, 20]) {
    await at.draw({ kind: "resize", seq: 1_000, cols, rows: ROWS });
    await drawn();
    expect(prompts().length).toBeGreaterThan(2);
    expect(seen()).toEqual(prompts());
    expect(inPage().length).toBeLessThanOrEqual(MOST);
  }
});

test("a full-screen program's screen shows no marks, and they are back after it", async () => {
  const at = opened();
  await at.commands(40);
  await drawn();
  const before = seen();
  await at.draw(at.printed("\x1b[?1049h\x1b[Hprogram"));
  await drawn();
  expect(seen()).toEqual([]);
  await at.draw(at.printed("\x1b[?1049l"));
  await drawn();
  expect(seen()).toEqual(before);
});

test("nothing is kept of commands that are gone", async () => {
  const at = opened({ scrollback: 50 });
  await at.commands(300);
  await drawn();
  // Each command has three places, and two rows of the sixty there are.
  expect(at.term.markers.length).toBeLessThanOrEqual((3 * 60) / 2);
  const held = at.term.markers.length;
  for (let n = 0; n < 20; n++) {
    at.term.scrollToTop();
    await frame();
    at.term.scrollToBottom();
    await frame();
  }
  expect(at.term.markers.length).toBe(held);
  expect(inPage().length).toBeLessThanOrEqual(MOST);
  await at.draw({ kind: "clear", seq: 2_000 });
  await drawn();
  expect(inPage()).toEqual([]);
  expect(at.term.markers.length).toBe(0);
  await at.commands(3);
  await drawn();
  expect(seen()).toEqual(prompts());
  at.screen.dispose();
  expect(inPage()).toEqual([]);
});

test("a reset by a program leaves no mark, and those after it are as they should be", async () => {
  const at = opened();
  await at.commands(40);
  await drawn();
  await at.draw(at.printed("\x1bc"));
  await drawn();
  expect(inPage()).toEqual([]);
  await at.commands(3);
  await drawn();
  expect(seen()).toEqual(prompts());
  expect(seen()).toHaveLength(3);
  await at.commands(30);
  at.term.scrollToTop();
  await drawn();
  expect(seen()).toEqual(prompts());
});
