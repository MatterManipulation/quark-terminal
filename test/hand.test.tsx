// @vitest-environment jsdom
// Terminal's window in the hand: its list a page of its own, one terminal at a
// time with the keys a phone's keyboard hasn't, and no keyboard unasked.

import { testClient, testFrame, testWindowPort } from "@matter/testing";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  type Glimpse,
  type ProposalView,
  type TerminalRow,
  type TerminalsView,
} from "../src/model.js";
import { settings, terminalsService } from "../src/service.js";
import { HOLD_MS } from "../ui/pane-hand.js";
import { SCROLLED } from "../ui/pane-touch.js";
import { TerminalsPlace } from "../ui/TerminalsPlace.js";
import * as xtermDrawing from "../ui/xterm.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const row = (id: string, name: string, over: Partial<TerminalRow> = {}): TerminalRow => ({
  id,
  name,
  cwd: "/Users/sam/harbor",
  shell: "/bin/bash",
  status: { state: "prompt" },
  integrated: true,
  failed: false,
  unseen: false,
  screenTooLarge: false,
  ...over,
});
const viewOf = (over: Partial<TerminalsView>): TerminalsView => ({
  terminals: [],
  tabs: [],
  proposals: [],
  home: "/Users/sam",
  shells: [],
  ...over,
});

// jsdom lays nothing out: every pane and row is in view until a test says not.
const watched = new Map<Element, (inView: boolean) => void>();
vi.stubGlobal(
  "IntersectionObserver",
  class {
    private readonly own: Element[] = [];
    constructor(private readonly tell: IntersectionObserverCallback) {}
    observe(element: Element) {
      this.own.push(element);
      const say = (isIntersecting: boolean) =>
        this.tell([{ isIntersecting } as IntersectionObserverEntry], this as never);
      watched.set(element, say);
      say(true);
    }
    disconnect() {
      for (const element of this.own) watched.delete(element);
    }
  },
);
// Nor does a box change its size there, until a test says so.
const sized = new Set<() => void>();
vi.stubGlobal(
  "ResizeObserver",
  class {
    private readonly told = () => this.tell([], this as never);
    constructor(private readonly tell: ResizeObserverCallback) {}
    observe() {
      sized.add(this.told);
    }
    disconnect() {
      sized.delete(this.told);
    }
  },
);
// Nor does it load fonts: the symbols font never comes.
vi.stubGlobal(
  "FontFace",
  class {
    loaded = new Promise(() => {});
  },
);
Object.assign(document, { fonts: { add: () => undefined } });
const resized = () =>
  act(async () => {
    for (const tell of [...sized]) tell();
  });

const device = navigator;

let root: Root;
let host: HTMLElement;
let term: Terminal;
let focused: ReturnType<typeof vi.fn>;
beforeEach(() => {
  term = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  focused = vi.fn();
  vi.spyOn(term, "focus").mockImplementation(focused as () => void);
  vi.spyOn(xtermDrawing, "draw").mockReturnValue({
    term,
    fit: new FitAddon(),
    search: new SearchAddon(),
    dispose: () => {},
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  localStorage.clear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.stubGlobal("navigator", device);
});

/** Terminal's window on a phone, at its list or on the page of `params`'
 * terminal, over what it asked its backend. */
async function open(
  view: TerminalsView,
  params: { terminal?: string } = {},
  frame = testFrame({ hand: true }),
) {
  const port = testWindowPort();
  const asked: [member: string, input: unknown][] = [];
  for (const ref of Object.values(terminalsService)) {
    if (typeof ref !== "object" || ref === null || !("kind" in ref) || ref.kind !== "method")
      continue;
    port.on(ref as never, (input: unknown) => {
      asked.push([ref.member, input]);
      return new Promise<never>(() => {});
    });
  }
  port.set(terminalsService.view, view);
  port.set(settings.fontFamily, "");
  for (const key of [
    "fontSize",
    "cursor",
    "cursorBlink",
    "copyOnSelect",
    "exactColors",
    "scrollback",
    "notifyAfter",
  ] as const)
    port.set(settings[key] as never, DEFAULT_SETTINGS[key] as never);
  const client = testClient();
  /** Shows the window at a terminal, or as it opens. */
  const at = (place: typeof params) =>
    act(async () =>
      root.render(
        port.window(frame.wrap(<TerminalsPlace params={place} client={client} />)).element,
      ),
    );
  await at(params);
  if (params.terminal) {
    const current = document.querySelector<HTMLElement>('.terminal-row-open[aria-current="page"]');
    if (!current) throw new Error(`${params.terminal} has no row in the list`);
    await act(async () => current.click());
  }
  return {
    asked,
    at,
    frame,
    port,
    of: (member: string) => asked.filter(([name]) => name === member),
    /** What the window hears its terminals are now. */
    now: (next: TerminalsView) => act(async () => port.set(terminalsService.view, next)),
  };
}
const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (each) => (each.getAttribute("aria-label") ?? each.textContent?.trim()) === name,
  );
const panes = () =>
  [...document.querySelectorAll(".terminal-pane")].map((each) => each.getAttribute("aria-label"));
const press = (name: string) => act(async () => button(name)?.click());
/** A confirm takes no yes for its first 0.6 s on a phone: a second tap can't answer it. */
const armed = () => act(() => new Promise<void>((done) => setTimeout(done, 700)));

test("the list says each terminal's folder and what runs or waits there, with no buttons on its rows", async () => {
  const proposal: ProposalView = {
    id: "p1",
    terminal: "tweb00",
    agent: { name: "Claude" },
    command: "git push",
    why: "To review it",
    state: { state: "waiting" },
  };
  const { frame } = await open(
    viewOf({
      terminals: [
        row("tapi00", "api", { status: { state: "running", command: "pnpm test" } }),
        row("tdocs0", "docs"),
        row("tweb00", "web"),
      ],
      proposals: [proposal],
    }),
  );
  const lines = [...document.querySelectorAll(".terminal-row-line")].map(
    (each) => each.textContent,
  );
  expect(lines).toEqual(["~/harbor · pnpm test", "~/harbor", "Claude wants to run git push"]);
  expect(button("Close api")).toBeUndefined();
  expect(frame.actions().dock?.label).toBe("New terminal");
});

/** The small screens in the list, each its rows' text; none where a row has no box. */
const screens = () =>
  [...document.querySelectorAll(".terminal-row")].map((each) => {
    const box = each.querySelector(".terminal-row-screen");
    return box && [...box.children].map((line) => line.textContent);
  });
const say = (...rows: string[]): Glimpse => ({ rows: rows.map((text) => [{ text }]) });

test("each running terminal's last rows are under its lines, and an ended one's are not", async () => {
  const { port } = await open(
    viewOf({
      terminals: [
        row("tapi00", "api"),
        row("tdocs0", "docs"),
        row("told00", "old", { status: { state: "ended", how: "Ended" } }),
      ],
    }),
  );
  const followed = () =>
    port.following(terminalsService.glimpse).map(({ input }) => (input as { id: string }).id);
  expect(followed()).toEqual(["tapi00", "tdocs0"]);
  // Its room is kept while it is read, so the list doesn't move as it comes.
  expect(screens()).toEqual([[], []]);
  await act(async () => {
    port.set(
      terminalsService.glimpse,
      { rows: [[{ text: "ok", fg: 2 }, { text: " 12 passed" }], [{ text: "$" }]] },
      { id: "tapi00" },
    );
    port.set(terminalsService.glimpse, { rows: [] }, { id: "tdocs0" });
  });
  // One with nothing on its screen has no box.
  expect(screens()).toEqual([["ok 12 passed", "$"], null]);
  // The row is named by its words alone, and a press on the screen is the row's.
  const box = document.querySelector(".terminal-row-screen");
  expect(box?.getAttribute("aria-hidden")).toBe("true");
  expect(box?.closest("button")?.title).toBe("api\n~/harbor");
  await press("Ended 1");
  expect(screens()).toEqual([["ok 12 passed", "$"], null, null]);
  expect(followed()).toEqual(["tapi00", "tdocs0"]);
});

test("the small screens are read only while the list is in sight, and stay as they were", async () => {
  const { port, frame } = await open(viewOf({ terminals: [row("tapi00", "api")] }));
  const followed = () => port.following(terminalsService.glimpse).length;
  await act(async () => port.set(terminalsService.glimpse, say("built"), { id: "tapi00" }));
  await act(async () => frame.setInSight(false));
  expect([followed(), screens()]).toEqual([0, [["built"]]]);
  await act(async () => frame.setInSight(true));
  expect(followed()).toBe(1);
  // The terminal's own page over the list.
  await act(async () => document.querySelector<HTMLElement>(".terminal-row-open")?.click());
  expect(followed()).toBe(0);
});

test("only the rows in view are read, and one scrolled away keeps its last rows and its box", async () => {
  const { port } = await open(
    viewOf({ terminals: [row("tapi00", "api"), row("tdocs0", "docs"), row("tweb00", "web")] }),
  );
  const followed = () =>
    port.following(terminalsService.glimpse).map(({ input }) => (input as { id: string }).id);
  const scroll = (name: string, inView: boolean) =>
    act(async () => {
      for (const [element, say] of watched) if (element.textContent?.startsWith(name)) say(inView);
    });
  await act(async () => port.set(terminalsService.glimpse, say("built"), { id: "tapi00" }));
  await scroll("api", false);
  // One never read yet keeps its room.
  await scroll("web", false);
  expect(followed()).toEqual(["tdocs0"]);
  expect(screens()).toEqual([["built"], [], []]);
  await scroll("api", true);
  expect(followed().sort()).toEqual(["tapi00", "tdocs0"]);
  await act(async () => port.set(terminalsService.glimpse, say("built", "$"), { id: "tapi00" }));
  expect(screens()[0]).toEqual(["built", "$"]);
});

test("at the desk the list reads no screens", async () => {
  const { port } = await open(viewOf({ terminals: [row("tapi00", "api")] }), {}, testFrame({}));
  expect(port.following(terminalsService.glimpse)).toEqual([]);
  expect(screens()).toEqual([null]);
});

test("a window with no terminals opens at its list and starts none", async () => {
  const { of, frame } = await open(viewOf({}));
  expect(host.textContent).toContain("Terminals you open are listed here.");
  expect(of("create")).toEqual([]);
  expect(frame.actions().dock?.label).toBe("New terminal");
});

test("a terminal of a split is there by itself, without tabs, and brings no keyboard", async () => {
  const { frame, of } = await open(
    viewOf({
      terminals: [row("tapi00", "api"), row("tdocs0", "docs")],
      tabs: [
        {
          split: "right",
          children: [
            { layout: { terminal: "tapi00" }, share: 0.5 },
            { layout: { terminal: "tdocs0" }, share: 0.5 },
          ],
        },
      ],
    }),
    { terminal: "tdocs0" },
  );
  expect(document.querySelector('[role="tablist"]')).toBeNull();
  expect(panes()).toEqual(["Terminal docs"]);
  expect(focused).not.toHaveBeenCalled();
  // It sizes the terminal to the phone, as the page in sight.
  expect(of("claim")).toHaveLength(1);
  const { actions, more } = frame.actions();
  expect(actions.map(({ label }) => label)).toEqual(["Find"]);
  const rest = more.flat().map(({ label }) => label);
  expect(rest).toContain("Paste");
  const signs = more.flat().map((each) => ("icon" in each ? each.icon : undefined));
  expect(signs.slice(0, 3)).toEqual(["paste", "selectAll", "clear"]);
  expect(signs).not.toContain(undefined);
  expect(rest).toContain("Close terminal");
  expect(rest).not.toContain("Split right");
});

test("the list in front, the terminal behind it keeps the size the desk gave it", async () => {
  const behind = testFrame({ hand: true, inSight: false });
  const api = { terminal: "tapi00" };
  const { of } = await open(viewOf({ terminals: [row("tapi00", "api")] }), api, behind);
  expect(of("claim")).toEqual([]);
  await act(async () => behind.setInSight(true));
  expect(of("claim")).toHaveLength(1);
});

test("the bar's keys reach the shell, arrows as its program asks, and ctrl waits for one key", async () => {
  const { of } = await open(viewOf({ terminals: [row("tapi00", "api")] }), { terminal: "tapi00" });
  const sent: string[] = [];
  term.onData((data) => sent.push(data));
  await press("Escape");
  await press("Tab");
  await press("Up");
  await act(async () => new Promise<void>((done) => term.write("\x1b[?1h", done)));
  await press("Up");
  expect(sent).toEqual(["\x1b", "\t", "\x1b[A", "\x1bOA"]);
  await press("Control");
  expect(button("Control")?.getAttribute("aria-pressed")).toBe("true");
  // The key it goes with is the keyboard's, which comes with it.
  expect(focused).toHaveBeenCalledTimes(1);
  await press("Left");
  expect(sent.at(-1)).toBe("\x1b[1;5D");
  expect(button("Control")?.getAttribute("aria-pressed")).toBe("false");
  // The first went at once; the rest wait their turn behind it.
  expect(of("input")[0]?.[1]).toMatchObject({ id: "tapi00", data: "\x1b" });
});

/** Puts text into the terminal at once, as a phone's keyboard does: after what
 * its field holds, or in place of it. */
const typed = (data: string, inputType = "insertText") =>
  act(async () => {
    const screen = document.querySelector(".terminal-xterm");
    const field = screen?.querySelector("textarea") ?? document.createElement("textarea");
    screen?.append(field);
    const said = { data, inputType, bubbles: true };
    if (!field.dispatchEvent(new InputEvent("beforeinput", { ...said, cancelable: true }))) return;
    field.value = inputType === "insertText" ? field.value + data : data;
    field.dispatchEvent(new InputEvent("input", said));
  });
/** What the terminal sends, pastes among it: one never opened has no field to paste by. */
const heard = () => {
  const sent: string[] = [];
  term.onData((data) => sent.push(data));
  vi.spyOn(term, "paste").mockImplementation((text) => term.input(text.replaceAll("\n", "\r")));
  return sent;
};
const ctrlHeld = () => button("Control")?.getAttribute("aria-pressed") === "true";

test("ctrl goes with the next letter typed, once: never a paste, nor what comes after it", async () => {
  await open(viewOf({ terminals: [row("tapi00", "api")] }), { terminal: "tapi00" });
  const sent = heard();
  await press("Control");
  await act(async () => term.paste("d"));
  expect([sent, ctrlHeld()]).toEqual([["d"], true]);
  // A word put in at once: ctrl with its first letter, the rest as it is.
  await typed("c ");
  expect([sent, ctrlHeld()]).toEqual([["d", "\x03 "], false]);
  await typed("d");
  expect(sent.at(-1)).toBe("d");
});

test("ctrl lets go when the terminal leaves sight", async () => {
  const frame = testFrame({ hand: true });
  await open(viewOf({ terminals: [row("tapi00", "api")] }), { terminal: "tapi00" }, frame);
  await press("Control");
  await act(async () => frame.setInSight(false));
  await act(async () => frame.setInSight(true));
  expect(ctrlHeld()).toBe(false);
});

test("back at a terminal it is as it was drawn: no keyboard unasked, a tap brings it, and a letter goes once", async () => {
  const terminals = [row("tapi00", "api"), row("tdocs0", "docs")];
  const { at } = await open(viewOf({ terminals }), { terminal: "tapi00" });
  const api = term;
  const drawing = vi.mocked(xtermDrawing.draw);
  const docs = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  drawing.mockReturnValue({ ...drawing.mock.results[0]?.value, term: docs });
  await at({ terminal: "tdocs0" });
  await at({ terminal: "tapi00" });
  expect(panes()).toEqual(["Terminal api"]);
  expect(drawing).toHaveBeenCalledTimes(2);
  expect(focused).not.toHaveBeenCalled();
  const sent: string[] = [];
  api.onData((data) => sent.push(data));
  await press("Control");
  expect(focused).toHaveBeenCalledTimes(1);
  await typed("c");
  await typed("d");
  expect(sent).toEqual(["\x03", "d"]);
});

test("several lines from the keyboard at the prompt are asked about, and run only once", async () => {
  await open(viewOf({ terminals: [row("tapi00", "api")] }), { terminal: "tapi00" });
  const sent = heard();
  await typed("echo a\necho b\n");
  expect(sent).toEqual([]);
  expect(document.querySelector(".terminal-paste-preview")?.textContent).toBe("echo a\necho b");
  await armed();
  await press("Paste");
  // The last line's Enter is the person's.
  expect(sent).toEqual(["echo a\recho b"]);
});

test("a word the keyboard replaces with lines is taken back only by a yes", async () => {
  await open(viewOf({ terminals: [row("tapi00", "api")] }), { terminal: "tapi00" });
  const sent = heard();
  await typed("ls");
  await typed("ls\ncd", "insertReplacementText");
  await press("Cancel");
  // The line is as it was, and what is typed next goes on from there.
  await typed(" -l");
  expect(sent).toEqual(["ls", " -l"]);
  await typed("pwd\ncd", "insertReplacementText");
  expect(sent).toEqual(["ls", " -l"]);
  await armed();
  await press("Paste");
  expect(sent).toEqual(["ls", " -l", "\x7f\x7f\x7f", "pwd\rcd"]);
});

test.each(["prompt", "running"] as const)(
  "one line the keyboard ends itself is typed and never run, its shell %s",
  async (state) => {
    const status = state === "prompt" ? { state } : { state, command: "ssh harbor", since: 0 };
    await open(viewOf({ terminals: [row("tapi00", "api", { status })] }), { terminal: "tapi00" });
    const sent = heard();
    await typed("rm -rf build\n");
    expect(sent).toEqual(["rm -rf build"]);
    expect(document.querySelector(".terminal-paste-preview")).toBeNull();
  },
);

test("a copy the browser refuses says so and keeps the selection; one that works lets go of it", async () => {
  const { frame } = await open(viewOf({ terminals: [row("tapi00", "api")] }), {
    terminal: "tapi00",
  });
  vi.spyOn(term, "hasSelection").mockReturnValue(true);
  vi.spyOn(term, "getSelection").mockReturnValue("one two");
  vi.spyOn(term, "selectAll").mockImplementation(() => {});
  const cleared = vi.spyOn(term, "clearSelection").mockImplementation(() => {});
  const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined);
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
  const all = frame
    .actions()
    .more.flat()
    .find(({ label }) => label === "Select all");
  await act(async () => (all as { onSelect(): void }).onSelect());
  const said = () => document.querySelector(".terminal-pane-problem")?.textContent;
  await press("Copy");
  expect(said()).toContain("couldn't copy");
  expect(cleared).not.toHaveBeenCalled();
  // A press elsewhere puts the tools away, and what they said.
  await act(async () =>
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })),
  );
  expect([button("Copy"), said()]).toEqual([undefined, undefined]);
  writeText.mockRejectedValueOnce(new Error("denied"));
  await act(async () => (all as { onSelect(): void }).onSelect());
  await press("Copy");
  expect(said()).toContain("couldn't copy");
  await press("Copy");
  expect(said()).toBeUndefined();
  expect(cleared).toHaveBeenCalledTimes(1);
  expect(button("Copy")).toBeUndefined();
});

test("a paste the browser refuses says so and keeps the tools and the keyboard; one that works puts them away", async () => {
  const { frame } = await open(viewOf({ terminals: [row("tapi00", "api")] }), {
    terminal: "tapi00",
  });
  vi.spyOn(term, "selectAll").mockImplementation(() => {});
  const pasted = vi.spyOn(term, "paste").mockImplementation(() => {});
  const text = { types: ["text/plain"], getType: async () => new Blob(["ls"]) };
  const denied = new DOMException("denied", "NotAllowedError");
  const read = vi.fn().mockRejectedValueOnce(denied).mockRejectedValueOnce(denied);
  read.mockResolvedValue([text]);
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { read } } }));
  const menu = (name: string) => {
    const found = frame
      .actions()
      .more.flat()
      .find(({ label }) => label === name);
    return act(async () => (found as { onSelect(): void }).onSelect());
  };
  const said = () => document.querySelector(".terminal-pane-problem.over")?.textContent;
  await menu("Select all");
  // The press leaves the focus, and so the keyboard, where it is.
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  expect(button("Paste")?.dispatchEvent(down)).toBe(false);
  await press("Paste");
  expect(said()).toContain("Couldn't paste");
  // A press elsewhere puts the tools away, and what they said.
  await act(async () =>
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })),
  );
  expect([button("Paste"), said()]).toEqual([undefined, undefined]);
  // The page's menu says it as well.
  await menu("Paste");
  expect(said()).toContain("Couldn't paste");
  await menu("Select all");
  await press("Paste");
  expect([button("Paste"), said()]).toEqual([undefined, undefined]);
  expect(pasted.mock.calls).toEqual([["ls"]]);
});

test("Find has Match case and Regular expression in its menu", async () => {
  const { frame } = await open(viewOf({ terminals: [row("tapi00", "api")] }), {
    terminal: "tapi00",
  });
  await act(async () => (frame.actions().actions[0] as { onSelect(): void }).onSelect());
  const toggles = () =>
    frame
      .actions()
      .more.flat()
      .map((each) => [each.label, "pressed" in each && each.pressed]);
  expect(toggles()).toEqual([
    ["Match case", false],
    ["Regular expression", false],
  ]);
  const [matchCase] = frame.actions().more.flat();
  await act(async () => (matchCase as { onSelect(): void }).onSelect());
  expect(toggles()[0]).toEqual(["Match case", true]);
  await press("Close find");
  expect(frame.actions().actions.map(({ label }) => label)).toEqual(["Find"]);
});

test("an ended terminal has the way to start it again in the bar, and no keys", async () => {
  const { frame, of } = await open(
    viewOf({
      terminals: [row("tapi00", "api", { status: { state: "ended", how: "Exited" } })],
      // In front, so its row isn't folded away.
      tabs: [{ terminal: "tapi00" }],
    }),
    { terminal: "tapi00" },
  );
  expect(button("Keyboard")).toBeUndefined();
  expect(document.querySelector(".terminal-ended")?.textContent).toBe("Exited");
  expect(frame.actions().dock?.label).toBe("Start again");
  await press("Start again");
  expect(of("restart")).toHaveLength(1);
  expect(focused).not.toHaveBeenCalled();
});

test("the card's edit and its denial each have a way back, and only a field pressed brings the keyboard", async () => {
  const { of, frame } = await open(
    viewOf({
      terminals: [row("tapi00", "api")],
      proposals: [
        {
          id: "p1",
          terminal: "tapi00",
          agent: { name: "Claude" },
          command: "git push",
          why: "To review it",
          state: { state: "asking", folder: "/Users/sam/harbor", start: 1, generation: 1 },
        },
      ],
    }),
    { terminal: "tapi00" },
  );
  await press("Edit");
  const field = document.querySelector(".terminal-proposal textarea");
  // Enter is the field's own here, and writes a line: only Run edited runs it.
  const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  await act(async () => field?.dispatchEvent(enter));
  expect([enter.defaultPrevented, of("approve")]).toEqual([false, []]);
  await press("Cancel");
  expect(document.querySelector(".terminal-proposal textarea")).toBeNull();
  await press("Deny…");
  expect(document.activeElement?.tagName).not.toBe("INPUT");
  await press("Cancel");
  expect(button("Run")).toBeDefined();
  // Back is that way too, and stays on the terminal's page.
  for (const way of ["Edit", "Deny…"]) {
    await press(way);
    expect(button("Cancel")).toBeDefined();
    await act(async () => void frame.back());
    expect(button("Cancel")).toBeUndefined();
    expect(button("Run")).toBeDefined();
    expect(frame.actions().dock?.label).not.toBe("New terminal");
  }
});

/** A terminal with one command in it, the tools of its mark open; `before`, what
 * it printed first, the prompt's own rows above the command's line among it. */
async function marked(before = "", promptRows = 1, proposals: ProposalView[] = []) {
  const view = viewOf({ terminals: [row("tapi00", "api")], proposals });
  const opened = await open(view, { terminal: "tapi00" });
  const { port } = opened;
  // xterm.js draws a mark's cell only once it is laid out: the page has it at once.
  const cell = document.createElement("div");
  const pane = document.querySelector<HTMLElement>(".terminal-pane");
  pane?.append(cell);
  vi.spyOn(term, "registerDecoration").mockReturnValue({
    onRender: (draw: (element: HTMLElement) => void) => draw(cell),
    dispose: () => {},
  } as never);
  port.on(terminalsService.pull, () => ({
    kind: "snapshot" as const,
    seq: 1,
    cols: 20,
    rows: 4,
    data: `${before}$ ls\r\n`,
    marks: [
      { block: 1, at: "prompt" as const, offset: -promptRows, x: 0 },
      { block: 1, at: "command" as const, offset: 0, x: 0 },
    ],
    blocks: [{ id: 1, cwd: "/", command: "ls", exit: 0 }],
  }));
  await act(async () =>
    port.set(terminalsService.feed, { seq: 1, owner: null, steps: [] }, { id: "tapi00" }),
  );
  await act(async () => vi.waitFor(() => expect(button("ls")).toBeDefined()));
  await press("ls");
  const tools = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Command"]');
  expect(tools()).not.toBeNull();
  /** A finger on the output, `x` from its left edge. */
  const finger = (type: string, x: number, more: PointerEventInit = {}) =>
    act(async () => {
      const init = { bubbles: true, cancelable: true, pointerType: "touch", isPrimary: true };
      pane?.dispatchEvent(new PointerEvent(type, { ...init, clientX: x, clientY: 90, ...more }));
    });
  return { ...opened, pane, tools, finger };
}

test("Back closes a command's tools before it leaves the terminal", async () => {
  const { frame, tools } = await marked();
  await act(async () => expect(frame.back()).toBe("closed"));
  expect(tools()).toBeNull();
  expect(frame.actions().dock?.label).not.toBe("New terminal");
  // Nothing is open over it now: Back leaves.
  await act(async () => void frame.back());
  expect(frame.actions().dock?.label).toBe("New terminal");
});

test.each(["pointercancel", "pointerup"])(
  "a swipe from the edge finds a command's tools open, and its Back closes them alone (%s)",
  async (ends) => {
    const { frame, tools, finger } = await marked();
    await finger("pointerdown", 4);
    await finger("pointermove", 60);
    // However slow: a finger gone from the tools has left nothing, as a mouse would.
    await act(() => new Promise<void>((done) => setTimeout(done, 500)));
    await finger(ends, 200);
    expect(tools()).not.toBeNull();
    await act(async () => expect(frame.back()).toBe("closed"));
    expect(tools()).toBeNull();
    expect(frame.actions().dock?.label).not.toBe("New terminal");
  },
);

test("a finger opens a command's tools by its tap, not its touch: a swipe from a mark goes Back", async () => {
  const { frame, tools } = await marked();
  await act(async () => void frame.back());
  const enters = (pointerType: string) =>
    act(
      async () =>
        void button("ls")?.dispatchEvent(new PointerEvent("pointerenter", { pointerType })),
    );
  await enters("mouse");
  expect(tools()).not.toBeNull();
  await act(async () => void frame.back());
  await enters("touch");
  expect(tools()).toBeNull();
  await press("ls");
  expect(tools()).not.toBeNull();
  await act(async () => void frame.back());
  await enters("touch");
  await act(async () => void frame.back());
  expect(frame.actions().dock?.label).toBe("New terminal");
});

test("a tap, a hold, a second finger and a scroll each close a command's tools", async () => {
  const { tools, finger, pane } = await marked();
  await finger("pointerdown", 90);
  expect(tools()).not.toBeNull();
  await finger("pointerup", 92);
  expect(tools()).toBeNull();

  await press("ls");
  await finger("pointerdown", 90);
  await act(() => new Promise<void>((done) => setTimeout(done, HOLD_MS + 50)));
  expect(tools()).toBeNull();
  await finger("pointerup", 90);

  await press("ls");
  await finger("pointerdown", 90);
  await finger("pointerdown", 160, { isPrimary: false });
  expect(tools()).toBeNull();
  await finger("pointerup", 90);

  await press("ls");
  await finger("pointerdown", 90);
  await act(async () => void pane?.firstElementChild?.dispatchEvent(new Event(SCROLLED)));
  expect(tools()).toBeNull();
});

const ROW = 20;
/** Lays a pane out, its rows `ROW` high, and its screen where a card moves it. */
function laidOut(pane: HTMLElement | null, rows: number) {
  let height = rows * ROW;
  const drawn = document.createElement("div");
  drawn.className = "xterm-screen";
  const xterm = pane?.querySelector<HTMLElement>(".terminal-xterm");
  xterm?.append(drawn);
  Object.defineProperty(drawn, "clientHeight", { get: () => term.rows * ROW });
  drawn.getBoundingClientRect = () =>
    new DOMRect(0, Number.parseFloat(xterm?.style.translate.split(" ")[1] ?? "0"));
  Object.defineProperty(pane, "clientHeight", { get: () => height });
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(pane);
  const fits = vi.spyOn(FitAddon.prototype, "proposeDimensions");
  return {
    height: () => height,
    /** The pane changes size, and its terminal once the shell has taken it; or
     * the terminal keeps its own, `fit`. */
    paneIs: async (next: number, fit = next) => {
      height = next * ROW;
      fits.mockReturnValue({ cols: 20, rows: fit });
      await resized();
    },
    taken: (next: number) => act(async () => term.resize(20, next)),
  };
}

test.each([1, 2])(
  "a command's tools follow its line as the keyboard goes, and go once it is out of the pane (prompt of %i)",
  async (promptRows) => {
    const { pane, tools } = await marked("a\r\nb\r\nc\r\nd\r\n", promptRows);
    const { paneIs, taken } = laidOut(pane, 4);
    await press("ls");

    // The keyboard goes: two lines come back above the command, its line now the fifth.
    await paneIs(6);
    expect(tools()).not.toBeNull();
    await taken(6);
    expect(tools()?.style.top).toBe(`${(5 - promptRows) * ROW - 4}px`);

    // Less room: its line is under the pane's edge until the terminal has the size too.
    await paneIs(2);
    expect(tools()).not.toBeNull();
    await taken(2);
    expect(tools()?.style.top).toBe(`${ROW + 4}px`);

    // No row left for it.
    await paneIs(1);
    await taken(1);
    expect(tools()).toBeNull();
  },
);

test("a command's tools stand at its line where a proposal's card has moved the screen up", async () => {
  const { pane, tools } = await marked("a\r\nb\r\nc\r\nd\r\n", 1, [
    {
      id: "p1",
      terminal: "tapi00",
      agent: { name: "Claude" },
      command: "git push",
      why: "To review it",
      state: { state: "waiting" },
    },
  ]);
  const { height, paneIs, taken } = laidOut(pane, 4);
  const card = pane?.querySelector(".terminal-proposal-at") ?? null;
  Object.defineProperty(card, "offsetTop", { get: () => height() - 2 * ROW });
  await press("ls");
  await paneIs(5);
  await taken(5);
  // The last of the keyboard goes: the prompt is a row lower, so the card, two
  // rows high, has the screen go up by those two and its gap of 8.
  await paneIs(6);
  await taken(6);
  expect(tools()?.style.top).toBe(`${4 * ROW - (2 * ROW + 8) - 4}px`);
  // A row more that the terminal doesn't take: the card alone moves the screen.
  await paneIs(7, 6);
  expect(tools()?.style.top).toBe(`${4 * ROW - (ROW + 8) - 4}px`);
});

test("closing a terminal on its own page returns to the list, not to the next terminal", async () => {
  const [api, docs] = [row("tapi00", "api"), row("tdocs0", "docs")];
  const tabs = [{ terminal: "tapi00" }, { terminal: "tdocs0" }];
  const { frame, port, now, of } = await open(viewOf({ terminals: [api, docs], tabs }), {
    terminal: "tapi00",
  });
  const closed: unknown[] = [];
  port.on(terminalsService.close, (input) => {
    closed.push(input);
    return undefined as never;
  });
  const claims = of("claim").length;
  expect(panes()).toEqual(["Terminal api"]);
  const close = frame
    .actions()
    .more.flat()
    .find(({ label }) => label === "Close terminal");
  await act(async () => (close as { onSelect(): void }).onSelect());
  expect(closed).toEqual([{ id: "tapi00" }]);
  await now(viewOf({ terminals: [docs], tabs: [{ terminal: "tdocs0" }] }));
  expect(frame.actions().dock?.label).toBe("New terminal");
  expect(frame.back()).toBe("none");
  // The next one isn't drawn behind it, where it would take the phone's size.
  expect(panes()).toEqual([]);
  expect(of("claim")).toHaveLength(claims);
});

test("a terminal closed elsewhere while it shows returns to the list; another's closing changes nothing", async () => {
  const [api, docs, web] = [row("tapi00", "api"), row("tdocs0", "docs"), row("tweb00", "web")];
  const { frame, now } = await open(viewOf({ terminals: [api, docs, web] }), {
    terminal: "tapi00",
  });
  await now(viewOf({ terminals: [api, docs] }));
  expect(frame.actions().dock?.label).not.toBe("New terminal");
  expect(panes()).toEqual(["Terminal api"]);
  await now(viewOf({ terminals: [docs] }));
  expect(frame.actions().dock?.label).toBe("New terminal");
  expect(panes()).toEqual([]);
});
