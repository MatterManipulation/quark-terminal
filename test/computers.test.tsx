// @vitest-environment jsdom
// Terminal's window where the person may not be at its computer: Matter's
// peers say who is where, the test's port is the terminal's computer. A
// terminal opened by its ID stays on the window's own computer; a path in the
// output opens only where the person is at it; a file dropped from another
// device is never typed into the shell.

import {
  type TestWindowPort,
  testClient,
  testFrame,
  testPeers,
  testWindowPort,
} from "@matter/testing";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import { act, type ReactNode, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { DEFAULT_SETTINGS, type TerminalRow, type TerminalsView } from "../src/model.js";
import { settings, terminalsService } from "../src/service.js";
import ui from "../ui/index.js";
import { Pane } from "../ui/Pane.js";
import { LinkTip } from "../ui/pane-layers.js";
import { paneScreen } from "../ui/pane-screen.js";
import { Sidebar } from "../ui/Sidebar.js";
import { views } from "../ui/views.js";
import * as xtermDrawing from "../ui/xterm.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
// jsdom lays nothing out: every box is in sight, at no size.
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
} as never;
globalThis.IntersectionObserver ??= class {
  constructor(private readonly tell: IntersectionObserverCallback) {}
  observe() {
    this.tell([{ isIntersecting: true } as IntersectionObserverEntry], this as never);
  }
  disconnect() {}
} as never;
HTMLElement.prototype.scrollIntoView ??= () => {};
// Nor does it load fonts: the symbols font never comes.
vi.stubGlobal(
  "FontFace",
  class {
    loaded = new Promise(() => {});
  },
);
Object.assign(document, { fonts: { add: () => undefined } });

/** A window of Terminal on `studio`, which the person is at or not, with
 * `laptop` running Terminal at the same source. */
const peersOf = (here: boolean, port: TestWindowPort) =>
  testPeers([
    { name: "studio", port, here },
    { name: "laptop", port: testWindowPort(), here: !here },
  ]);

const row = (id: string, name: string, over: Partial<TerminalRow> = {}): TerminalRow => ({
  id,
  name,
  cwd: "/Users/sam/api",
  shell: "/bin/zsh",
  status: { state: "prompt" },
  integrated: true,
  failed: false,
  unseen: false,
  screenTooLarge: false,
  ...over,
});
const viewOf = (terminals: readonly TerminalRow[]): TerminalsView => ({
  terminals: [...terminals],
  tabs: terminals.map((each) => ({ terminal: each.id })),
  proposals: [],
  home: "/Users/sam",
  shells: [],
});

/** The terminal's computer: its states, Terminal's settings as Matter's rows among them. */
const computerOf = () => {
  const terminal = testWindowPort();
  terminal.set(settings.fontFamily, "");
  terminal.set(settings.fontSize, DEFAULT_SETTINGS.fontSize);
  terminal.set(settings.cursor, DEFAULT_SETTINGS.cursor);
  terminal.set(settings.cursorBlink, DEFAULT_SETTINGS.cursorBlink);
  terminal.set(settings.copyOnSelect, DEFAULT_SETTINGS.copyOnSelect);
  terminal.set(settings.exactColors, DEFAULT_SETTINGS.exactColors);
  terminal.set(settings.scrollback, DEFAULT_SETTINGS.scrollback);
  terminal.set(settings.notifyAfter, DEFAULT_SETTINGS.notifyAfter);
  return terminal;
};

const screenOf = () => {
  const term = new Terminal({ cols: 80, rows: 4, allowProposedApi: true });
  return paneScreen(
    { term, fit: new FitAddon(), search: new SearchAddon(), dispose: () => term.dispose() },
    () => "/Users/sam/api",
    () => undefined,
  );
};

const client = (pathOf: (file: File) => string | null = () => null) =>
  testClient({
    pathOf,
    fileUrl: (path: string) => path,
    openExternal: async () => {},
    openPath: async () => {},
  });

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});
function draw(node: ReactNode) {
  if (!root) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  act(() => root?.render(node));
}
/** Lets what was asked answer, and what it changed draw. */
const settled = () => act(() => new Promise<void>((done) => setTimeout(done, 0)));

test("a terminal picked by its ID opens in the window's own computer, never the other's", async () => {
  const drawing = vi.spyOn(xtermDrawing, "draw").mockImplementation(() => screenOf());
  const studio = computerOf();
  studio.set(terminalsService.view, viewOf([row("tapi00", "api"), row("tdocs0", "docs")]));
  const peers = peersOf(true, studio);
  const View = ui.View;
  if (!View) throw new Error("Terminal's UI has no window view.");
  try {
    const win = peers.window(<View client={client()} />, {
      at: { view: "terminals", params: { terminal: "tapi00" } },
    });
    await act(async () => draw(win.element));
    const docs = [...document.querySelectorAll("button")].find(
      (each) => each.textContent?.trim() === "docs",
    );
    await act(async () => docs?.click());
    expect(win.navigationRequests).toEqual([
      { on: "studio", how: "navigate", view: "terminals", params: { terminal: "tdocs0" } },
    ]);
  } finally {
    drawing.mockRestore();
  }
});

/** A pane's links, the pointer over line one of `screen`. */
function Links({ screen }: { screen: ReturnType<typeof screenOf> }) {
  const pane = useRef<HTMLDivElement>(null);
  return (
    <div ref={pane}>
      <LinkTip screen={screen} pane={pane} client={client()} cwd={() => "/Users/sam/api"} />
    </div>
  );
}

/** What line one of a pane's screen links to, for a person at the computer or not. */
async function linksOn(here: boolean) {
  const screen = screenOf();
  const offered = vi.spyOn(screen.term, "registerLinkProvider");
  await new Promise<void>((done) =>
    screen.term.write("see notes.md and https://example.com/docs file:///tmp/notes.md", done),
  );
  const terminal = computerOf();
  terminal.on(terminalsService.paths, () => [
    { text: "notes.md", path: "/Users/sam/api/notes.md", directory: false },
  ]);
  const peers = peersOf(here, terminal);
  draw(peers.window(<Links screen={screen} />).element);
  const provider = offered.mock.calls.at(-1)?.[0];
  const links = await act(
    () =>
      new Promise<readonly { text: string }[] | undefined>((done) =>
        provider?.provideLinks(1, done),
      ),
  );
  return { texts: links?.map((each) => each.text), asked: terminal.calls };
}

test("a path in the output is a link only where the person is at the terminal's computer", async () => {
  const at = await linksOn(true);
  expect(at.texts).toEqual([
    "/Users/sam/api/notes.md",
    "https://example.com/docs",
    "file:///tmp/notes.md",
  ]);
  // Away from it, a path is text, a file:// address too, and nobody asks the computer whether it's there.
  const away = await linksOn(false);
  expect(away.texts).toEqual(["https://example.com/docs"]);
  expect(away.asked.filter((each) => each.member === "paths")).toEqual([]);
});

/** Drops a file on the pane, as the person's device holds it. */
const dropFile = (pane: Element) =>
  act(async () => {
    const file = new File(["hi"], "notes.md");
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [file], types: ["Files"] } });
    pane.dispatchEvent(drop);
  });

/** A pane of `api` drawn for a person at its computer or not, whose device
 * names the file it drops `/Users/sam/notes.md`. */
async function dropOn(here: boolean) {
  const drawing = vi.spyOn(xtermDrawing, "draw").mockImplementation(() => screenOf());
  const terminal = computerOf();
  const peers = peersOf(here, terminal);
  try {
    draw(
      peers.window(
        <Pane
          view="test1"
          row={row("tapi00", "api")}
          proposals={[]}
          client={client(() => "/Users/sam/notes.md")}
          focused
          home="/Users/sam"
          findRequest={0}
          onFocus={() => {}}
          onRestart={() => {}}
        />,
      ).element,
    );
    await settled();
    const pane = document.querySelector("[aria-label='Terminal api']");
    if (!pane) throw new Error("The pane didn't draw.");
    await dropFile(pane);
    await settled();
    return {
      typed: terminal.calls.filter((each) => each.member === "input").map((each) => each.input),
      said: pane.querySelector(".terminal-pane-problem")?.textContent ?? "",
    };
  } finally {
    drawing.mockRestore();
  }
}

test("a dropped file's path is typed only at the terminal's computer; elsewhere the pane says why", async () => {
  const at = await dropOn(true);
  expect(at.typed).toEqual([{ id: "tapi00", pane: "ptest1-tapi00", data: "/Users/sam/notes.md " }]);
  act(() => root?.unmount());
  root = undefined;
  const away = await dropOn(false);
  expect(away.typed).toEqual([]);
  expect(away.said).toBe("A file from this device can't be given to a shell on another computer.");
});

/** Pastes a file the device copied, as a browser hands it: the File and its path as text. */
const pasteFile = (pane: Element) =>
  act(async () => {
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", {
      value: {
        files: [new File(["hi"], "notes.md")],
        types: ["Files", "text/plain"],
        getData: (type: string) => (type === "text/plain" ? "/Users/sam/notes.md" : ""),
      },
    });
    pane.querySelector(".terminal-xterm")?.dispatchEvent(paste);
  });

test("a pasted file away from the terminal's computer types nothing; the pane says why", async () => {
  const drawing = vi.spyOn(xtermDrawing, "draw").mockImplementation(() => screenOf());
  const terminal = computerOf();
  const peers = peersOf(false, terminal);
  try {
    draw(
      peers.window(
        <Pane
          view="test1"
          row={row("tapi00", "api")}
          proposals={[]}
          client={client()}
          focused
          home="/Users/sam"
          findRequest={0}
          onFocus={() => {}}
          onRestart={() => {}}
        />,
      ).element,
    );
    await settled();
    const pane = document.querySelector("[aria-label='Terminal api']");
    if (!pane) throw new Error("The pane didn't draw.");
    await pasteFile(pane);
    await settled();
    expect(terminal.calls.filter((each) => each.member === "input")).toEqual([]);
    expect(pane.querySelector(".terminal-pane-problem")?.textContent).toBe(
      "A file from this device can't be given to a shell on another computer.",
    );
  } finally {
    drawing.mockRestore();
  }
});

/** Terminal's sidebar in a window of `computers`' first, its own terminals
 * `rows`; what the person did to the window's own by it is in `did`. */
function sidebarOn(
  computers: Parameters<typeof testPeers>[0],
  rows: readonly TerminalRow[],
  inFront: readonly string[] = [],
  hand = false,
) {
  const peers = testPeers(computers, { views });
  const did: string[] = [];
  const win = peers.window(
    <Sidebar
      rows={rows}
      proposals={[]}
      home="/Users/sam"
      focused={undefined}
      inFront={inFront}
      onOpen={(id) => did.push(`open ${id}`)}
      onClose={({ id }) => did.push(`close ${id}`)}
      onRestart={(id) => did.push(`restart ${id}`)}
      onClearEnded={() => did.push("clear ended")}
      onRename={(id, name) => did.push(`rename ${id} ${name}`)}
      onCreate={() => void did.push("new")}
    />,
    { at: { view: "terminals", params: {} } },
  );
  draw(hand ? testFrame({ hand: true }).wrap(win.element) : win.element);
  return { ...peers, navigationRequests: win.navigationRequests, did };
}
const headings = () => [...document.querySelectorAll("h2")].map((each) => each.textContent);
const named = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (each) =>
      each.getAttribute("aria-label") === name ||
      each.title.split("\n")[0] === name ||
      each.textContent === name,
  );
/** Each button offered, by its name: a terminal's by the terminal's. */
const offered = () =>
  [...document.querySelectorAll("button")].map(
    (each) => each.getAttribute("aria-label") ?? (each.title.split("\n")[0] || each.textContent),
  );
const press = (name: string) => act(async () => named(name)?.click());
/** The right-click menu's items of the terminal `name`. */
const menuOf = async (name: string) => {
  await act(async () =>
    named(name)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
  );
  return [...document.querySelectorAll("[role=menuitem]")].map((each) => each.textContent);
};
const search = (words: string) => {
  const field = document.querySelector<HTMLInputElement>("input[aria-label='Search terminals']");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, words);
  return act(async () => field?.dispatchEvent(new Event("input", { bubbles: true })));
};

/** studio, the window's own, with one terminal open and one ended, and
 * laptop, whose open terminal has the ID of studio's: another terminal. */
const studioAndLaptop = async () => {
  const rows = [
    row("tapi00", "api"),
    row("told00", "old", { status: { state: "ended", how: "Ended" } }),
  ];
  const studio = computerOf();
  studio.set(terminalsService.view, viewOf(rows));
  const laptop = computerOf();
  laptop.set(terminalsService.view, viewOf([row("tapi00", "notes")]));
  // The ended terminal in front, so its group is open.
  const window = sidebarOn(
    [
      { name: "studio", port: studio },
      { name: "laptop", port: laptop },
    ],
    rows,
    ["told00"],
  );
  await settled();
  const away = async (name: string) => {
    let back = () => {};
    act(() => {
      back = window.away(name);
    });
    await settled();
    return async () => {
      act(() => back());
      await settled();
    };
  };
  return { ...window, studio, laptop, away };
};

test("the sidebar lists each computer's terminals under its name, and another's opens there", async () => {
  const { navigationRequests, did } = await studioAndLaptop();
  expect(headings()).toEqual(["studio", "laptop"]);
  // What else is done to another computer's terminal is done there.
  expect(named("Close api")).toBeDefined();
  expect(named("Close notes")).toBeUndefined();
  expect(await menuOf("notes")).toEqual([]);
  await press("notes");
  expect(navigationRequests).toEqual([
    { view: "terminals", params: { terminal: "tapi00" }, on: "laptop", how: "navigate" },
  ]);
  expect(did).toEqual([]);
});

test("each computer's heading offers a new terminal on it", async () => {
  const { navigationRequests, did } = await studioAndLaptop();
  expect(offered().filter((name) => name?.startsWith("New terminal"))).toEqual([
    "New terminal on studio",
    "New terminal on laptop",
  ]);
  expect(named("Run on")).toBeUndefined();
  // The window's own as its New terminal makes it; another's there, in its window.
  await press("New terminal on studio");
  expect([did, navigationRequests]).toEqual([["new"], []]);
  await press("New terminal on laptop");
  expect([did, navigationRequests]).toEqual([
    ["new"],
    [{ view: "terminals", params: { new: true }, on: "laptop", how: "navigate" }],
  ]);
});

test("with one computer no heading names it, and nothing is offered on it but its terminals'", async () => {
  const studio = computerOf();
  studio.set(terminalsService.view, viewOf([row("tapi00", "api")]));
  const { away } = sidebarOn([{ name: "studio", port: studio }], [row("tapi00", "api")]);
  await settled();
  expect(headings()).toEqual([]);
  expect(offered()).toEqual(["api", "Close api"]);
  // Away, as before: Matter's line over the window says it.
  act(() => void away("studio"));
  await settled();
  expect(offered()).toEqual(["api", "Close api"]);
});

test("an away computer's terminals stay as last read, and only open", async () => {
  const { navigationRequests, away } = await studioAndLaptop();
  const back = await away("laptop");
  expect(headings()).toEqual(["studio", "laptop"]);
  expect(document.body.textContent?.split("Can't reach laptop now.")).toHaveLength(2);
  expect(named("New terminal on studio")).toBeDefined();
  expect(named("New terminal on laptop")).toBeUndefined();
  await press("notes");
  expect(navigationRequests.at(-1)).toEqual({
    view: "terminals",
    params: { terminal: "tapi00" },
    on: "laptop",
    how: "navigate",
  });
  await back();
  expect(named("New terminal on laptop")).toBeDefined();
});

test("the window's own computer away, its terminals open and nothing more is offered on them", async () => {
  const { did, away } = await studioAndLaptop();
  expect(await menuOf("api")).toContain("Rename terminal…");
  const back = await away("studio");
  expect(document.querySelector("[role=menuitem]")).toBeNull();
  expect(offered()).toEqual(["api", "Ended 1", "old", "New terminal on laptop", "notes"]);
  expect(await menuOf("api")).toEqual([]);
  await act(async () =>
    named("api")?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })),
  );
  expect(document.querySelector("input[aria-label='Terminal name']")).toBeNull();
  await press("api");
  expect(did).toEqual(["open tapi00"]);
  await back();
  expect(named("Close api")).toBeDefined();
  expect(named("Start old again")).toBeDefined();
  expect(named("Remove ended terminals")).toBeDefined();
});

test("a search looks among the reached computers' terminals", async () => {
  const { away } = await studioAndLaptop();
  await search("o");
  expect([named("old"), named("notes")].map(Boolean)).toEqual([true, true]);
  const back = await away("laptop");
  expect([named("old"), named("notes")].map(Boolean)).toEqual([true, false]);
  await search("");
  expect(named("notes")).toBeDefined();
  await back();
});

test("a computer with no terminals says so only while it is reached", async () => {
  const studio = computerOf();
  studio.set(terminalsService.view, viewOf([row("tapi00", "api")]));
  const laptop = computerOf();
  laptop.set(terminalsService.view, viewOf([]));
  const { away } = sidebarOn(
    [
      { name: "studio", port: studio },
      { name: "laptop", port: laptop },
    ],
    [row("tapi00", "api")],
  );
  await settled();
  expect(document.body.textContent).toContain("No terminals.");
  act(() => void away("laptop"));
  await settled();
  expect(document.body.textContent).not.toContain("No terminals.");
});

test("on a phone a computer with no terminals keeps its heading and its New terminal", async () => {
  const studio = computerOf();
  studio.set(terminalsService.view, viewOf([row("tapi00", "api")]));
  const laptop = computerOf();
  laptop.set(terminalsService.view, viewOf([]));
  const { navigationRequests } = sidebarOn(
    [
      { name: "studio", port: studio },
      { name: "laptop", port: laptop },
    ],
    [row("tapi00", "api")],
    [],
    true,
  );
  await settled();
  expect(headings()).toEqual(["studio", "laptop"]);
  expect(document.body.textContent).toContain("No terminals.");
  await press("New terminal on laptop");
  expect(navigationRequests).toEqual([
    { view: "terminals", params: { new: true }, on: "laptop", how: "navigate" },
  ]);
});

test("on a phone another computer's small screens are read there, and stay once it is away", async () => {
  const rows = [row("tapi00", "api")];
  const studio = computerOf();
  studio.set(terminalsService.view, viewOf(rows));
  const laptop = computerOf();
  laptop.set(terminalsService.view, viewOf([row("tapi00", "notes")]));
  // The same ID on each: another terminal.
  studio.set(terminalsService.glimpse, { rows: [[{ text: "on studio" }]] }, { id: "tapi00" });
  laptop.set(terminalsService.glimpse, { rows: [[{ text: "on laptop" }]] }, { id: "tapi00" });
  const { away } = sidebarOn(
    [
      { name: "studio", port: studio },
      { name: "laptop", port: laptop },
    ],
    rows,
    [],
    true,
  );
  await settled();
  const screens = () =>
    [...document.querySelectorAll(".terminal-row-screen")].map((each) => each.textContent);
  expect(screens()).toEqual(["on studio", "on laptop"]);
  act(() => void away("laptop"));
  await settled();
  expect(screens()).toEqual(["on studio", "on laptop"]);
  expect(document.querySelector(".terminal-rows[data-away]")?.textContent).toContain("on laptop");
});
