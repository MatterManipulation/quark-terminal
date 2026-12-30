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
  type ProposalView,
  type TerminalRow,
  type TerminalsView,
} from "../src/model.js";
import { settings, terminalsService } from "../src/service.js";
import { TerminalsPlace } from "../ui/TerminalsPlace.js";
import * as xtermDrawing from "../ui/xterm.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

// The kit's test frame is a compact page's; that a finger is on it is said here.
vi.mock("@matter/ui", async (original) => ({
  ...(await original<typeof import("@matter/ui")>()),
  useInHand: () => true,
}));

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
  symbols: "",
  shells: [],
  ...over,
});

// jsdom lays nothing out: every pane has its box, and it never changes.
const still = class {
  observe() {}
  disconnect() {}
};
vi.stubGlobal("IntersectionObserver", still);
vi.stubGlobal("ResizeObserver", still);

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
});

/** Terminal's window in the hand at `params`, over what it asked its backend. */
async function open(
  view: TerminalsView,
  params: { terminal?: string } = {},
  frame = testFrame({ compact: true }),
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
  const place = <TerminalsPlace params={params} client={testClient()} />;
  await act(async () => root.render(port.window(frame.wrap(place)).element));
  return { asked, frame, of: (member: string) => asked.filter(([name]) => name === member) };
}
const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (each) => (each.getAttribute("aria-label") ?? each.textContent?.trim()) === name,
  );
const press = (name: string) => act(async () => button(name)?.click());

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
  expect(
    [...document.querySelectorAll(".terminal-pane")].map((each) => each.getAttribute("aria-label")),
  ).toEqual(["Terminal docs"]);
  expect(focused).not.toHaveBeenCalled();
  // It sizes the terminal to the phone, as the page in sight.
  expect(of("claim")).toHaveLength(1);
  const { actions, more } = frame.actions();
  expect(actions.map(({ label }) => label)).toEqual(["Find"]);
  const rest = more.flat().map(({ label }) => label);
  expect(rest).toContain("Paste");
  expect(rest).toContain("Close terminal");
  expect(rest).not.toContain("Split right");
});

test("the list in front, the terminal behind it keeps the size the desk gave it", async () => {
  const behind = testFrame({ compact: true, inSight: false });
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
  await press("Control");
  await act(async () => term.input("c"));
  expect(button("Control")?.getAttribute("aria-pressed")).toBe("false");
  // The first went at once; the rest wait their turn behind it.
  expect(of("input")[0]?.[1]).toMatchObject({ id: "tapi00", data: "\x1b" });
});

test("an ended terminal has the way to start it again in the bar, and no keys", async () => {
  const { frame, of } = await open(
    viewOf({ terminals: [row("tapi00", "api", { status: { state: "ended", how: "Exited" } })] }),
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
  await open(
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
  expect(document.querySelector("textarea")).not.toBeNull();
  await press("Cancel");
  expect(document.querySelector(".terminal-proposal textarea")).toBeNull();
  await press("Deny…");
  expect(document.activeElement?.tagName).not.toBe("INPUT");
  await press("Cancel");
  expect(button("Run")).toBeDefined();
});
