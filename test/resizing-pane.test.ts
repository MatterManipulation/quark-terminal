// @vitest-environment jsdom
// A pane with a full history drawn at another width, on xterm's own screen in
// the page: each mark stays beside its own command, the lines are the ones the
// backend keeps, and a person reading further up stays where they were.

import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal as Headless } from "@xterm/headless";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Step } from "../src/model.js";
import { resizeTo } from "../src/resizing.js";
import { paneScreen } from "../ui/pane-screen.js";

window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
})) as never;

const ROWS = 10;
const SCROLLBACK = 300;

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

const drawn = async () => {
  for (let n = 0; n < 4; n++) await new Promise((next) => requestAnimationFrame(next));
};
const lines = ({ buffer: { normal } }: Headless | Terminal) =>
  Array.from({ length: normal.length }, (_, y) => normal.getLine(y)?.translateToString(true));

/** A pane and a backend's terminal that both printed 200 commands, more than
 * they keep, and take each new size. */
async function opened() {
  const made = { cols: 60, rows: ROWS, scrollback: SCROLLBACK, allowProposedApi: true };
  const term = new Terminal(made);
  const twin = new Headless(made);
  term.open(host);
  const screen = paneScreen(
    { term, fit: new FitAddon(), search: new SearchAddon(), dispose: () => term.dispose() },
    () => "/",
    () => undefined,
  );
  let seq = 0;
  const draw = (...steps: Step[]) => screen.draw({ kind: "steps", steps });
  const resize = async (cols: number) => {
    await draw({ kind: "resize", seq: ++seq, cols, rows: ROWS });
    resizeTo(twin, cols, ROWS);
    await drawn();
  };
  for (let id = 1; id <= 200; id++) {
    const block = { id, cwd: "/", command: `c${id}`, exit: 0 };
    const output = `${`c${id} prints `.repeat((id % 6) + 1)}\r\n${id % 4 ? "" : "\r\n"}`;
    await draw(
      {
        kind: "printed",
        seq: ++seq,
        data: `$ c${id}`,
        marks: [{ block: id, at: "prompt", offset: 0, x: 0 }],
        blocks: [block],
      },
      {
        kind: "printed",
        seq: ++seq,
        data: `\r\n${output}`,
        marks: [{ block: id, at: "end", offset: 0, x: 0 }],
        blocks: [block],
      },
    );
    await new Promise<void>((done) => twin.write(`$ c${id}\r\n${output}`, done));
  }
  await drawn();
  return { term, twin, resize };
}

/** The commands marked on screen and those whose prompt is, each by its row. */
const onScreen = () => {
  const rows = [...host.querySelectorAll<HTMLElement>(".xterm-rows > div")];
  const height = Number.parseFloat(rows[0]?.style.height ?? "0");
  const marks = [...host.querySelectorAll<HTMLElement>(".xterm-decoration")]
    .filter((each) => each.style.display !== "none")
    .map((each) => ({
      name: each.querySelector(".terminal-mark")?.getAttribute("aria-label"),
      row: Number.parseFloat(each.style.top) / height,
    }))
    .sort((one, other) => one.row - other.row);
  const prompts = rows.flatMap((line, row) => {
    const name = /^\$ (c\d+)$/.exec(line.textContent?.trimEnd() ?? "")?.[1];
    return name ? [{ name, row }] : [];
  });
  return { marks, prompts };
};

test("each mark is beside its own command, and the pane's lines are the backend's", async () => {
  const at = await opened();
  for (const cols of [60, 40, 25, 80, 30]) {
    await at.resize(cols);
    const { marks, prompts } = onScreen();
    expect(prompts.length, `${cols} columns`).toBeGreaterThan(1);
    expect(marks, `${cols} columns`).toEqual(prompts);
    expect(lines(at.term)).toEqual(lines(at.twin));
    expect(at.term.options.scrollback).toBe(SCROLLBACK);
  }
  at.term.scrollToTop();
  await drawn();
  expect(onScreen().marks).toEqual(onScreen().prompts);
});

test("a person reading further up stays at the line they were at", async () => {
  const at = await opened();
  const { active } = at.term.buffer;
  const top = () => active.getLine(active.viewportY)?.translateToString(true);
  at.term.scrollToLine(lines(at.term).indexOf("$ c180"));
  await drawn();
  expect(top()).toBe("$ c180");
  await at.resize(40);
  expect(top()).toBe("$ c180");
  expect(onScreen().marks).toEqual(onScreen().prompts);
  // At the end, they stay at the end.
  at.term.scrollToBottom();
  await at.resize(25);
  expect(active.viewportY).toBe(active.baseY);
});

/** Lines each with its own marker, in a full history, and the cursor above an
 * empty screen, as Ctrl+L leaves it. */
async function cleared() {
  const term = new Headless({ cols: 20, rows: 10, scrollback: 15, allowProposedApi: true });
  const write = (text: string) => new Promise<void>((done) => term.write(text, done));
  const placed: { name: string; marker: ReturnType<Headless["registerMarker"]> }[] = [];
  for (let id = 1; id <= 19; id++) {
    placed.push({ name: `C${id}#`, marker: term.registerMarker(0) });
    await write(`C${id}#${"x".repeat(14)}\r\n`);
  }
  await write("\x1b[H\x1b[2J$ ");
  const shown = (line: number) => term.buffer.normal.getLine(line)?.translateToString(true) ?? "";
  const wrong = () =>
    placed.filter(({ name, marker }) => {
      const kept = lines(term).some((line) => line?.startsWith(name));
      if (!marker || marker.isDisposed) return kept;
      return !shown(marker.line).startsWith(name);
    });
  return { term, wrong };
}

test("narrower and taller at once, under a cleared screen, each marker stays at its line", async () => {
  for (const [cols, rows] of [
    [11, 35],
    [11, 25],
  ] as const) {
    const { term, wrong } = await cleared();
    const before = wrong().length;
    resizeTo(term, cols, rows);
    expect(wrong()).toHaveLength(before);
    term.dispose();
  }
});

test("narrower than xterm draws, it is as narrow as xterm draws", async () => {
  const { term } = await cleared();
  resizeTo(term, 1, 10);
  expect([term.cols, term.rows, term.options.scrollback]).toEqual([2, 10, 15]);
});

test("a resize xterm refuses leaves the history's limit as it was", async () => {
  const { term } = await cleared();
  const markers = term.markers.length;
  expect(() => resizeTo(term, 10, 9.5)).toThrow();
  expect(term.options.scrollback).toBe(15);
  expect(term.markers).toHaveLength(markers);
});
