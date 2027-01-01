// @vitest-environment jsdom
// A pane while its terminal's computer can't be reached: nothing the person
// gives it is sent or kept, its screen stays to read, and it takes typing
// again once the computer is back. The screen is xterm's own, opened in the
// page, so each way in is the event a browser hands it.

import { testClient, testFailure, testPeers, testWindowPort } from "@matter/testing";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DEFAULT_SETTINGS, type TerminalRow } from "../src/model.js";
import { settings, terminalsService } from "../src/service.js";
import { Pane } from "../ui/Pane.js";
import { views } from "../ui/views.js";
import * as xtermDrawing from "../ui/xterm.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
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
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
})) as never;

const row = (over: Partial<TerminalRow> = {}): TerminalRow => ({
  id: "tapi00",
  name: "api",
  cwd: "/Users/sam/api",
  shell: "/bin/zsh",
  status: { state: "running", command: "vim" },
  integrated: true,
  failed: false,
  unseen: false,
  screenTooLarge: false,
  ...over,
});

let root: Root | undefined;
let host: HTMLElement | undefined;
beforeEach(() => {
  // jsdom lays nothing out: a character has a size, so xterm can say which cell a press is on.
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
  // Nor does it load fonts: the symbols font never comes.
  vi.stubGlobal(
    "FontFace",
    class {
      loaded = new Promise(() => {});
    },
  );
  Object.assign(document, { fonts: { add: () => undefined } });
});
afterEach(async () => {
  // What xterm put off draws before its screen goes.
  await settled();
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Lets what was asked answer, and what it changed draw. */
const settled = () => act(() => new Promise<void>((done) => setTimeout(done, 5)));

/** A pane of `api` on studio, the window's own computer, with laptop beside
 * it; `onInput` handles each `input` call on studio. */
async function paneOnStudio(
  options: {
    onInput?: () => void | Promise<void>;
    here?: boolean;
    row?: Partial<TerminalRow>;
    awayFirst?: boolean;
  } = {},
) {
  const drawing = vi.spyOn(xtermDrawing, "draw");
  const studio = testWindowPort();
  if (options.onInput) studio.on(terminalsService.input, options.onInput);
  studio.set(settings.fontFamily, "");
  studio.set(settings.fontSize, DEFAULT_SETTINGS.fontSize);
  studio.set(settings.cursor, DEFAULT_SETTINGS.cursor);
  studio.set(settings.cursorBlink, DEFAULT_SETTINGS.cursorBlink);
  studio.set(settings.copyOnSelect, DEFAULT_SETTINGS.copyOnSelect);
  studio.set(settings.exactColors, DEFAULT_SETTINGS.exactColors);
  studio.set(settings.scrollback, DEFAULT_SETTINGS.scrollback);
  studio.set(settings.notifyAfter, DEFAULT_SETTINGS.notifyAfter);
  const peers = testPeers(
    [
      { name: "studio", port: studio, here: options.here ?? true },
      { name: "laptop", port: testWindowPort() },
    ],
    { views },
  );
  const away = async (name = "studio") => {
    let release = () => {};
    act(() => {
      release = peers.away(name);
    });
    await settled();
    return async () => {
      act(() => release());
      await settled();
    };
  };
  const back = options.awayFirst ? await away() : async () => {};
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root?.render(
      peers.window(
        <Pane
          view="test1"
          row={row(options.row)}
          proposals={[]}
          client={testClient({
            pathOf: () => "/Users/sam/notes.md",
            fileUrl: (path: string) => path,
          })}
          focused
          home="/Users/sam"
          findRequest={0}
          onFocus={() => {}}
          onRestart={() => {}}
        />,
        { at: { view: "terminals", params: {} } },
      ).element,
    ),
  );
  await settled();
  const term = drawing.mock.results.at(-1)?.value.term as ReturnType<
    typeof xtermDrawing.draw
  >["term"];
  const keys = term.textarea as HTMLTextAreaElement;
  const pane = document.querySelector("[aria-label='Terminal api']") as HTMLElement;
  return {
    term,
    keys,
    pane,
    away,
    back,
    /** What reached the shell since it was last asked. */
    sent: (() => {
      let seen = 0;
      return () => {
        const all = studio.calls
          .filter((each) => each.member === "input")
          .map((each) => (each.input as { data: string }).data);
        const now = all.slice(seen);
        seen = all.length;
        return now;
      };
    })(),
    said: () => pane.querySelector(".terminal-pane-problem")?.textContent ?? "",
    prints: (data: string) =>
      act(() => new Promise<void>((done) => term.write(data, () => done()))),
  };
}
type At = Awaited<ReturnType<typeof paneOnStudio>>;

const key = (at: At, name: string, code: number) =>
  act(async () => {
    for (const kind of ["keydown", "keyup"])
      at.keys.dispatchEvent(
        new KeyboardEvent(kind, { key: name, keyCode: code, bubbles: true, cancelable: true }),
      );
  });
const paste = (at: At, text: string) =>
  act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { files: [], types: ["text/plain"], getData: () => text },
    });
    at.keys.dispatchEvent(event);
  });
const drag = (at: At, kind: "dragover" | "drop") =>
  act(async () => {
    const event = new Event(kind, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { files: [new File(["hi"], "notes.md")], types: ["Files"], dropEffect: "copy" },
    });
    at.pane.dispatchEvent(event);
  });
const onScreen = (at: At, event: Event) =>
  act(async () => void at.pane.querySelector(".xterm-screen")?.dispatchEvent(event));
const openMenu = (at: At) =>
  act(
    async () =>
      void at.pane.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 60,
          clientY: 80,
        }),
      ),
  );
const item = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
    (each) => each.textContent === name,
  );
const copied = (read: () => Promise<string>) =>
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      read: async () => {
        const text = await read();
        return [{ types: ["text/plain"], getType: async () => ({ text: async () => text }) }];
      },
    },
  });
const pressEscape = () =>
  act(
    async () =>
      void document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      ),
  );
/** Characters an input method composes, kept once it ends. */
const composes = {
  start: (at: At, text: string) =>
    act(async () => {
      at.keys.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      at.keys.value += text;
      at.keys.dispatchEvent(
        new CompositionEvent("compositionupdate", { data: text, bubbles: true }),
      );
    }),
  end: async (at: At) => {
    await act(
      async () =>
        void at.keys.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })),
    );
    await settled();
  },
};

/** Every way in, and what its program asked for first, if it did. */
const ways: Record<string, { asked?: string; gives(at: At): Promise<void> }> = {
  "a key": { gives: (at) => key(at, "Enter", 13) },
  "an on-screen keyboard's letter": {
    gives: (at) =>
      act(
        async () =>
          void at.keys.dispatchEvent(
            new InputEvent("input", { data: "z", inputType: "insertText", bubbles: true }),
          ),
      ),
  },
  "a composition": {
    gives: async (at) => {
      await composes.start(at, "é");
      await composes.end(at);
    },
  },
  "a paste": { gives: (at) => paste(at, "ls -la") },
  "the menu's Paste": {
    gives: async (at) => {
      copied(async () => "ls -la");
      await openMenu(at);
      await act(async () => item("Paste")?.click());
      await pressEscape();
    },
  },
  "a dropped file": { gives: (at) => drag(at, "drop") },
  "a mouse press its program asked for": {
    asked: "\x1b[?1000h\x1b[?1006h",
    gives: async (at) => {
      const at5 = { bubbles: true, clientX: 5, clientY: 5 };
      await onScreen(at, new MouseEvent("mousedown", at5));
      await act(async () => void document.dispatchEvent(new MouseEvent("mouseup", at5)));
    },
  },
  "a wheel over a full-screen program": {
    asked: "\x1b[?1049h",
    gives: (at) =>
      onScreen(at, new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 })),
  },
  "a focus its program asked to hear": {
    asked: "\x1b[?1004h",
    gives: (at) =>
      act(async () => {
        at.keys.blur();
        at.keys.focus();
      }),
  },
  "an Alt-click that moves the shell's cursor": {
    asked: "some words on a line",
    gives: async (at) => {
      const click = (kind: string) =>
        new MouseEvent(kind, {
          bubbles: true,
          cancelable: true,
          altKey: true,
          detail: 1,
          clientX: 5,
          clientY: 5,
        });
      await onScreen(at, click("mousedown"));
      await act(async () => void document.dispatchEvent(click("mouseup")));
    },
  },
};

test.each(Object.entries(ways))(
  "while its computer is away, %s is neither sent nor kept; back, it is taken at once",
  async (_, way) => {
    const at = await paneOnStudio();
    if (way.asked) await at.prints(way.asked);
    await settled();
    at.sent();
    await way.gives(at);
    await settled();
    const given = at.sent();
    expect(given.join("")).not.toBe("");

    const back = await at.away();
    await way.gives(at);
    await settled();
    expect(at.sent()).toEqual([]);
    expect(at.said()).toBe("");

    await back();
    expect(at.sent()).toEqual([]);
    await way.gives(at);
    await settled();
    expect(at.sent().join("")).toBe(given.join(""));
  },
);

test("a pane drawn while its computer is away takes nothing until it is back", async () => {
  const at = await paneOnStudio({ awayFirst: true });
  await key(at, "Enter", 13);
  await settled();
  expect(at.sent()).toEqual([]);
  await at.back();
  expect(at.sent()).toEqual([]);
  await key(at, "Enter", 13);
  await settled();
  expect(at.sent()).toEqual(["\r"]);
});

test("a composition under way as its computer goes sends nothing as it ends", async () => {
  const at = await paneOnStudio();
  await composes.start(at, "é");
  const back = await at.away();
  await composes.end(at);
  expect(at.sent()).toEqual([]);
  await back();
  expect(at.sent()).toEqual([]);
  await composes.start(at, "ü");
  await composes.end(at);
  expect(at.sent()).toEqual(["ü"]);
});

test("a composition its input method ends only once the computer is back sends nothing of before", async () => {
  const at = await paneOnStudio();
  await composes.start(at, "é");
  const back = await at.away();
  expect(document.activeElement).toBe(at.keys);
  await back();
  await composes.end(at);
  expect(at.sent()).toEqual([]);
});

test("lines pasted at a prompt ask nothing while away, and those asked before it went go", async () => {
  const at = await paneOnStudio({ row: { status: { state: "prompt" } } });
  const asked = () => document.body.textContent?.includes("Paste 2 lines?");
  await paste(at, "one\ntwo");
  expect(asked()).toBe(true);
  const back = await at.away();
  expect(asked()).toBe(false);
  expect(document.activeElement).toBe(at.keys);
  await paste(at, "one\ntwo");
  expect(asked()).toBe(false);
  await back();
  expect(asked()).toBe(false);
  expect(at.sent()).toEqual([]);
  await paste(at, "one\ntwo");
  expect(asked()).toBe(true);
});

test("the menu's Paste isn't offered while away, and a clipboard that answers then gives nothing", async () => {
  const at = await paneOnStudio({ row: { status: { state: "prompt" } } });
  let answers = (_: string) => {};
  copied(() => new Promise<string>((answer) => (answers = answer)));
  for (const text of ["ls -la", "one\ntwo"]) {
    await openMenu(at);
    await act(async () => item("Paste")?.click());
    const back = await at.away();
    await act(async () => answers(text));
    await settled();
    expect(document.body.textContent).not.toContain("Paste 2 lines?");
    await openMenu(at);
    expect(item("Paste")?.matches(":disabled, [aria-disabled=true]")).toBe(true);
    expect(item("Select all")?.matches(":disabled, [aria-disabled=true]")).toBe(false);
    await pressEscape();
    await back();
    expect(document.body.textContent).not.toContain("Paste 2 lines?");
    expect(at.sent()).toEqual([]);
  }
});

test("a file dragged over a pane away shows no drop, and leaves the page where it is", async () => {
  const at = await paneOnStudio();
  const over = async () => {
    const event = new Event("dragover", { bubbles: true, cancelable: true });
    const dataTransfer = { files: [], types: ["Files"], dropEffect: "move" };
    Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
    await act(async () => void at.pane.dispatchEvent(event));
    return { effect: dataTransfer.dropEffect, held: event.defaultPrevented };
  };
  expect(await over()).toEqual({ effect: "copy", held: true });
  await at.away();
  expect(await over()).toEqual({ effect: "none", held: true });
});

test("its screen stays to read while away: the focus, the selection and the scroll are the person's", async () => {
  const at = await paneOnStudio();
  await at.prints(Array.from({ length: 200 }, (_, line) => `line ${line}\r\n`).join(""));
  expect(document.activeElement).toBe(at.keys);
  const back = await at.away();
  expect(document.activeElement).toBe(at.keys);
  expect(at.keys.readOnly).toBe(true);
  act(() => {
    at.term.scrollToTop();
    at.term.select(0, 0, 6);
  });
  await key(at, "Enter", 13);
  await paste(at, "ls -la");
  expect(at.term.buffer.active.viewportY).toBe(0);
  expect(at.term.getSelection()).toBe("line 0");
  await openMenu(at);
  expect(item("Copy")?.matches(":disabled, [aria-disabled=true]")).toBe(false);
  await pressEscape();
  act(() => at.keys.focus());
  await back();
  expect(document.activeElement).toBe(at.keys);
  expect(at.keys.readOnly).toBe(false);
});

const didntAnswer = {
  code: "COMPUTER_DIDNT_ANSWER",
  message: "studio didn't answer.",
} as const;

test("a key refused as its computer drops says so until it is back, and nothing waiting goes after it", async () => {
  let refuse = () => {};
  let drops = true;
  const at = await paneOnStudio({
    onInput: () =>
      drops
        ? new Promise<void>((_, reject) => {
            refuse = () => reject(testFailure(didntAnswer));
          })
        : undefined,
  });
  // Its socket is dead, which the page doesn't know yet: the first key is out, the next waits.
  await key(at, "Enter", 13);
  await key(at, "Tab", 9);
  expect(at.sent()).toEqual(["\r"]);
  const back = await at.away();
  await act(async () => refuse());
  await settled();
  expect(at.said()).toContain("studio didn't answer.");
  expect(at.sent()).toEqual([]);
  drops = false;
  await back();
  expect(at.said()).toBe("");
  expect(at.sent()).toEqual([]);
  await key(at, "Enter", 13);
  await settled();
  expect(at.sent()).toEqual(["\r"]);
});

test("a long paste cut off as its computer drops sends no more of itself", async () => {
  let refuse = () => {};
  const at = await paneOnStudio({
    onInput: () =>
      new Promise<void>((_, reject) => {
        refuse = () => reject(testFailure(didntAnswer));
      }),
  });
  await paste(at, "x".repeat(300 * 1024));
  expect(at.sent().map((each) => each.length)).toEqual([128 * 1024]);
  const back = await at.away();
  await act(async () => refuse());
  await settled();
  await back();
  expect(at.sent()).toEqual([]);
});

test("what else the pane says stays as its computer comes back", async () => {
  const at = await paneOnStudio({ here: false });
  await drag(at, "drop");
  await settled();
  const why = "A file from this device can't be given to a shell on another computer.";
  expect(at.said()).toBe(why);
  const back = await at.away();
  await back();
  expect(at.said()).toBe(why);
});

test("another computer away changes nothing for this one's terminal", async () => {
  const at = await paneOnStudio();
  const back = await at.away("laptop");
  for (const [name, way] of Object.entries(ways)) {
    if (way.asked) continue;
    await way.gives(at);
    await settled();
    expect([name, at.sent().join("") !== ""]).toEqual([name, true]);
  }
  await back();
});
