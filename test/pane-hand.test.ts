// @vitest-environment jsdom
// A pane in the hand: a hold selects the word under the finger and a drag from
// there selects on, a tap types only where that can be, two fingers size the
// words, and what a phone's keyboard writes is sent as it is written.

import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  EDGE_MS,
  type HeldAt,
  HOLD_MS,
  selectsByHold,
  sizesByPinch,
  typesAsWritten,
  typesByTap,
  withCtrl,
  wordAt,
} from "../ui/pane-hand.js";
import { scrollsByTouch } from "../ui/pane-touch.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

type Point = readonly [x: number, y: number];
const touch = (element: HTMLElement, type: string, ...fingers: Point[]) => {
  const event = new Event(type, { cancelable: true, bubbles: true });
  const touches = fingers.map(([clientX, clientY]) => ({ clientX, clientY }));
  Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : touches });
  Object.defineProperty(event, "changedTouches", { value: touches });
  element.dispatchEvent(event);
  return event;
};

/** A pane 20 columns by 4 rows, each cell 10 px square, with `text` in it.
 * A terminal no browser lays out keeps no selection: the test does. */
async function pane(text: string) {
  const term = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  const written = new Promise<void>((done) => term.write(text, done));
  await vi.runAllTimersAsync();
  await written;
  let selected: readonly [column: number, row: number, length: number] | undefined;
  vi.spyOn(term, "select").mockImplementation((...cells) => {
    selected = cells;
  });
  vi.spyOn(term, "clearSelection").mockImplementation(() => {
    selected = undefined;
  });
  vi.spyOn(term, "hasSelection").mockImplementation(() => selected !== undefined);
  const element = document.createElement("div");
  const screen = element.appendChild(document.createElement("div"));
  screen.className = "xterm-screen";
  screen.getBoundingClientRect = () => new DOMRect(0, 0, 200, 40);
  return { term, element, screen, selected: () => selected };
}

test("a word is what stands between spaces and quotes, over a wrapped line's end too", async () => {
  const { term } = await pane('see "/var/log/a-long-name.log" now');
  // 20 columns: the path goes on over the first line's end.
  expect(wordAt(term, { x: 8, y: 0 })).toEqual([5, 28]);
  expect(wordAt(term, { x: 2, y: 1 })).toEqual([5, 28]);
  expect(wordAt(term, { x: 3, y: 0 })).toBeUndefined();
  expect(wordAt(term, { x: 5, y: 3 })).toBeUndefined();
});

test("a finger held selects the word, drawn on selects on, and lifted says where, clicking nothing", async () => {
  const { term, element, screen, selected } = await pane("one two three");
  const held: HeldAt[] = [];
  selectsByHold(element, term, (at) => held.push(at));
  const pressed = vi.fn();
  screen.addEventListener("contextmenu", pressed);
  touch(element, "touchstart", [45, 5]);
  vi.advanceTimersByTime(HOLD_MS);
  expect(selected()).toEqual([4, 0, 3]);
  expect(held).toEqual([]);
  // The browser's long press at the same time never reaches xterm.js.
  screen.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  expect(pressed).not.toHaveBeenCalled();
  const drawn = touch(element, "touchmove", [95, 5]);
  expect(drawn.defaultPrevented).toBe(true);
  expect(selected()).toEqual([4, 0, 6]);
  // Back past where it began, the word held first stays whole.
  touch(element, "touchmove", [5, 5]);
  expect(selected()).toEqual([0, 0, 7]);
  // No click follows, which would bring the keyboard.
  expect(touch(element, "touchend", [5, 5]).defaultPrevented).toBe(true);
  expect(held).toHaveLength(1);
});

test("a selection drawn past the pane's edge goes on line by line until the finger is back or lifted", async () => {
  const { term, element, selected } = await pane(
    Array.from({ length: 10 }, (_, at) => `line-${at}`).join("\r\n"),
  );
  selectsByHold(element, term, () => {});
  touch(element, "touchstart", [5, 5]);
  vi.advanceTimersByTime(HOLD_MS);
  // Four rows of ten lines: the pane shows lines 6 to 9.
  expect(selected()).toEqual([0, 6, 6]);
  touch(element, "touchmove", [5, -20]);
  vi.advanceTimersByTime(EDGE_MS * 2);
  expect(term.buffer.active.viewportY).toBe(4);
  expect(selected()).toEqual([0, 4, 46]);
  touch(element, "touchmove", [5, 5]);
  vi.advanceTimersByTime(EDGE_MS * 2);
  expect(term.buffer.active.viewportY).toBe(4);
  touch(element, "touchmove", [5, -20]);
  touch(element, "touchend", [5, -20]);
  vi.advanceTimersByTime(EDGE_MS * 2);
  expect(term.buffer.active.viewportY).toBe(4);
});

test("a finger that moves first, or is lifted sooner, selects nothing", async () => {
  const { term, element, selected } = await pane("one two three");
  const held = vi.fn();
  selectsByHold(element, term, held);
  touch(element, "touchstart", [45, 5]);
  touch(element, "touchmove", [45, 30]);
  vi.advanceTimersByTime(HOLD_MS);
  touch(element, "touchend", [45, 30]);
  touch(element, "touchstart", [45, 5]);
  expect(touch(element, "touchend", [45, 5]).defaultPrevented).toBe(false);
  vi.advanceTimersByTime(HOLD_MS);
  expect(selected()).toBeUndefined();
  expect(held).not.toHaveBeenCalled();
});

test("a hold keeps the focus, and so the keyboard, that was there as the finger came down, and only while it holds", async () => {
  const { term, element, selected } = await pane("one two three");
  const field = element.appendChild(document.createElement("textarea"));
  Object.defineProperty(term, "textarea", { value: field });
  vi.spyOn(term, "focus").mockImplementation(() => field.focus());
  document.body.append(element);
  selectsByHold(element, term, () => {});
  const typing = () => document.activeElement === field;
  field.focus();
  touch(element, "touchstart", [45, 5]);
  vi.advanceTimersByTime(HOLD_MS);
  // The browser's own long press takes it.
  field.blur();
  expect(typing()).toBe(true);
  touch(element, "touchmove", [95, 5]);
  expect(selected()).toEqual([4, 0, 6]);
  touch(element, "touchend", [95, 5]);
  // The person puts the keyboard away.
  field.blur();
  expect(typing()).toBe(false);
  // A hold without the keyboard brings none.
  touch(element, "touchstart", [45, 5]);
  vi.advanceTimersByTime(HOLD_MS);
  field.focus();
  field.blur();
  expect(typing()).toBe(false);
  element.remove();
});

test("a tap goes to the terminal where it can be typed at; elsewhere, or over a selection, it doesn't", async () => {
  const { term, element, screen, selected } = await pane("one two");
  let types = true;
  typesByTap(element, term, () => types);
  const heard = vi.fn();
  screen.addEventListener("mousedown", heard);
  const tap = () =>
    screen.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  expect(tap()).toBe(true);
  expect(heard).toHaveBeenCalledTimes(1);
  term.select(0, 0, 3);
  expect(tap()).toBe(false);
  expect(selected()).toBeUndefined();
  types = false;
  expect(tap()).toBe(false);
  expect(heard).toHaveBeenCalledTimes(1);
});

/** What xterm.js hears of a finger on the screen: the mouse's presses, each with where it is. */
const tapped = async (text = "one two") => {
  const made = await pane(text);
  const { term, element, screen, selected } = made;
  let types = true;
  scrollsByTouch(element, term, () => 10);
  selectsByHold(element, term, () => {});
  typesByTap(element, term, () => types);
  const heard: string[] = [];
  for (const type of ["mousedown", "mouseup"])
    screen.addEventListener(type, (event) => {
      const { button, clientX, clientY } = event as MouseEvent;
      heard.push(`${type} ${button} at ${clientX},${clientY}`);
    });
  return {
    term,
    screen,
    selected,
    /** What came since it was asked last. */
    heard: () => heard.splice(0),
    typing: (now: boolean) => {
      types = now;
    },
  };
};

/** A finger on `on`, told as a browser tells it: each pointer's event, then its touch's. */
const fingerOn = (on: HTMLElement) => {
  const tell = (type: string, [clientX, clientY]: Point, more: PointerEventInit = {}) => {
    const init = { bubbles: true, cancelable: true, pointerType: "touch", isPrimary: true };
    const event = new PointerEvent(type, { ...init, clientX, clientY, ...more });
    on.dispatchEvent(event);
    return event;
  };
  return {
    tell,
    /** Answers whether the browser's own mouse's press is kept from following. */
    down: (at: Point) => {
      const { defaultPrevented } = tell("pointerdown", at);
      touch(on, "touchstart", at);
      return defaultPrevented;
    },
    move: (at: Point) => {
      tell("pointermove", at);
      touch(on, "touchmove", at);
    },
    lifts: (at: Point) => void tell("pointerup", at),
    /** Answers whether the touch's end was prevented. */
    ends: (at: Point) => touch(on, "touchend", at).defaultPrevented,
  };
};

test("a finger's tap presses as it lifts, before its touch ends, and no mouse's press follows", async () => {
  const { screen, heard } = await tapped();
  const { down, move, lifts, ends } = fingerOn(screen);
  expect(down([45, 5])).toBe(true);
  move([48, 7]);
  expect(heard()).toEqual([]);
  lifts([48, 7]);
  // The release too: a program that follows the mouse waits for it.
  expect(heard()).toEqual(["mousedown 0 at 48,7", "mouseup 0 at 48,7"]);
  // An iPhone brings no keyboard to a focus given once its touch's end is prevented.
  expect(ends([48, 7])).toBe(false);
  expect(heard()).toEqual([]);
});

test("a finger's tap may drift as far as a browser lets one, and no further", async () => {
  const { screen, heard } = await tapped();
  const { down, move, lifts } = fingerOn(screen);
  for (const far of [15, 16]) {
    down([45, 5]);
    move([45 + far, 5]);
    lifts([45 + far, 5]);
  }
  expect(heard()).toEqual(["mousedown 0 at 60,5", "mouseup 0 at 60,5"]);
});

test.each([
  ["the scrollback", ""],
  ["a program's wheel", "\x1b[?1000h"],
])(
  "a finger that moved %s by a row is no tap, however short; a drift that moved nothing is",
  async (_, asks) => {
    const lines = Array.from({ length: 10 }, (_, at) => `line-${at}`).join("\r\n");
    const { screen, heard } = await tapped(lines + asks);
    const { down, move, lifts, ends } = fingerOn(screen);
    // Rows of 10 px: both are the pane's drag, and only the second goes a whole row.
    for (const far of [9, 12]) {
      down([45, 5]);
      move([45, 5 + far]);
      lifts([45, 5 + far]);
      ends([45, 5 + far]);
    }
    expect(heard()).toEqual(["mousedown 0 at 45,14", "mouseup 0 at 45,14"]);
  },
);

test("a finger's tap lets go of selected words, and presses nothing where nothing can be typed", async () => {
  const { term, screen, selected, heard, typing } = await tapped();
  const { down, lifts } = fingerOn(screen);
  const tap = () => {
    const own = down([45, 5]);
    lifts([45, 5]);
    return own;
  };
  term.select(0, 0, 3);
  expect(tap()).toBe(true);
  expect([selected(), heard().includes("mousedown 0 at 45,5")]).toEqual([undefined, false]);
  typing(false);
  expect(tap()).toBe(true);
  expect(heard().includes("mousedown 0 at 45,5")).toBe(false);
});

test("a finger that goes further, holds, has a second beside it or is taken away is no tap", async () => {
  const { screen, selected, heard } = await tapped();
  const { tell, down, move, lifts, ends } = fingerOn(screen);
  down([45, 5]);
  move([45, 30]);
  move([45, 5]);
  lifts([45, 5]);
  expect(ends([45, 5])).toBe(false);
  // The hold's touch ends only after the finger lifts: its word stays.
  down([45, 5]);
  vi.advanceTimersByTime(HOLD_MS);
  lifts([45, 5]);
  expect(selected()).toEqual([4, 0, 3]);
  expect(ends([45, 5])).toBe(true);
  down([45, 5]);
  tell("pointerdown", [95, 5], { isPrimary: false });
  lifts([45, 5]);
  down([45, 5]);
  tell("pointercancel", [45, 5]);
  lifts([45, 5]);
  expect(heard()).toEqual([]);
});

test("a finger on a mark or the scroll bar, and a mouse, press as the browser has it", async () => {
  const { screen, heard } = await tapped();
  for (const part of ["terminal-mark", "scrollbar"]) {
    const own = screen.appendChild(document.createElement("div"));
    own.className = part;
    const { down, lifts } = fingerOn(own);
    expect(down([5, 5])).toBe(false);
    lifts([5, 5]);
  }
  const { tell } = fingerOn(screen);
  expect(tell("pointerdown", [45, 5], { pointerType: "mouse" }).defaultPrevented).toBe(false);
  tell("pointerup", [45, 5], { pointerType: "mouse" });
  expect(heard()).toEqual([]);
});

test("two fingers size the words by how far they go apart, and scroll nothing", async () => {
  const { element } = await pane("");
  const sizes: number[] = [];
  sizesByPinch(
    element,
    () => 12,
    (size) => sizes.push(size),
  );
  touch(element, "touchstart", [0, 0], [100, 0]);
  expect(touch(element, "touchmove", [0, 0], [150, 0]).defaultPrevented).toBe(true);
  touch(element, "touchmove", [0, 0], [50, 0]);
  expect(sizes).toEqual([18, 6]);
  // One finger is a scroll's.
  touch(element, "touchstart", [0, 0]);
  expect(touch(element, "touchmove", [0, 50]).defaultPrevented).toBe(false);
});

type Engine = "Chromium" | "WebKit";
/** A terminal's field under a phone's keyboard, its events in an engine's own
 * order. Chromium: an `input` for each line and each line's end, the whole
 * already in the field, then a composition's end. WebKit: that end first, then
 * one `input`. */
function phone(engine: Engine, ctrl = (typed: string) => typed, asks = true) {
  const element = document.createElement("div");
  const field = element.appendChild(document.createElement("textarea"));
  const sent: string[] = [];
  const pasted: string[] = [];
  const xterm = vi.fn();
  for (const type of ["keydown", "keypress", "compositionstart", "compositionend", "input"])
    field.addEventListener(type, xterm);
  typesAsWritten(element, { input: (keys: string) => sent.push(keys) } as never, {
    // All that a yes sends. Asked about, the lines leave the field alone; xterm.js
    // empties it as it pastes.
    paste: (text, back) => {
      pasted.push(back + text);
      if (!asks) field.value = "";
    },
    ctrl,
  });
  let composed: string | undefined;
  const tell = (event: Event) => field.dispatchEvent(event);
  const end = (data: string) => {
    composed = undefined;
    tell(new CompositionEvent("compositionend", { data, bubbles: true }));
  };
  const change = (
    inputType: string,
    data: string | null,
    value: string,
    { cancelable = composed === undefined, ends = false } = {},
  ) => {
    const said = { inputType, isComposing: composed !== undefined, bubbles: true };
    if (!tell(new InputEvent("beforeinput", { ...said, data, cancelable }))) return;
    field.value = value;
    if (engine === "WebKit") {
      if (ends) end(data ?? "");
      tell(new InputEvent("input", { ...said, isComposing: composed !== undefined, data }));
      return;
    }
    for (const line of data?.split(/(\n)/).filter(Boolean) ?? [null])
      tell(new InputEvent("input", { ...said, data: line === "\n" ? null : line }));
    if (ends) end(data ?? "");
  };
  const key = (name: string, keyCode: number) =>
    tell(new KeyboardEvent("keydown", { key: name, keyCode, bubbles: true, cancelable: true }));
  const compose = (text: string, ends = false) => {
    if (composed === undefined) tell(new CompositionEvent("compositionstart", { bubbles: true }));
    const before = field.value.slice(0, field.value.length - (composed ?? "").length);
    composed = text;
    change("insertCompositionText", text, before + text, { ends });
  };
  const erase = () => change("deleteContentBackward", null, field.value.slice(0, -1));
  return {
    field,
    sent,
    pasted,
    xterm,
    key,
    compose,
    change,
    /** Puts text in at once: in place of what is composed, if anything is. */
    commit: (text: string) => {
      if (composed === undefined) return change("insertText", text, field.value + text);
      compose(text, true);
    },
    /** The field emptied by another, as the bar does: a composition is given up
     * with it, and says so or doesn't. */
    empty: (says: boolean) => {
      const given = composed ?? "";
      field.value = "";
      composed = undefined;
      if (says) end(given);
    },
    erase,
    /** Backspace as a key of its own, which writes only where xterm.js leaves it. */
    backspace: () => {
      const heard = xterm.mock.calls.length;
      key("Backspace", 8);
      if (xterm.mock.calls.length > heard) sent.push("\x7f");
      else erase();
    },
  };
}

describe.each<Engine>(["Chromium", "WebKit"])("a phone's keyboard in %s", (engine) => {
  test("what it writes is sent letter by letter, its corrections as backspaces", () => {
    const { compose, commit, erase, key, sent, xterm } = phone(engine);
    key("Unidentified", 229);
    for (const text of ["t", "te", "teh"]) compose(text);
    commit("the ");
    expect(sent).toEqual(["t", "e", "h", "\x7f\x7f", "he "]);
    erase();
    expect(sent.at(-1)).toBe("\x7f");
    expect(xterm).not.toHaveBeenCalled();
  });

  test("a real keyboard's letters come the same way, once, and its other keys are xterm.js's", () => {
    const { key, field, commit, sent, xterm } = phone(engine);
    key("G", 71);
    field.dispatchEvent(new KeyboardEvent("keypress", { key: "G", bubbles: true }));
    commit("G");
    expect(sent).toEqual(["G"]);
    expect(xterm).not.toHaveBeenCalled();
    // A word the keyboard puts in with no key of its own, after one that had.
    commit("apple");
    expect(sent).toEqual(["G", "apple"]);
    // The line may change under what was written: the field starts anew.
    key("ArrowUp", 38);
    expect([xterm.mock.calls.length, field.value]).toEqual([1, ""]);
  });

  test("several lines put in at once are pasted, once, however the keyboard puts them in", () => {
    // The line's end after the last is the person's Enter, never the keyboard's.
    const lines = "echo a\necho b\n";
    const asked = "echo a\necho b";
    const whole = phone(engine);
    whole.commit(lines);
    expect([whole.sent, whole.pasted, whole.field.value]).toEqual([[], [asked], ""]);
    // Of a composition, which can't be refused, and which then ends as it was.
    const composing = phone(engine);
    composing.compose("ec");
    composing.compose(lines);
    expect(composing.pasted).toEqual([]);
    composing.commit(lines);
    // What was sent of them is taken back by the yes, not before it.
    expect([composing.sent, composing.pasted]).toEqual([["ec"], [`\x7f\x7f${asked}`]]);
    composing.commit("ls");
    expect([composing.sent, composing.field.value]).toEqual([["ec", "ls"], "ls"]);
    // Composed as one line and confirmed as several.
    const confirmed = phone(engine);
    confirmed.compose("ec");
    confirmed.commit(lines);
    expect([confirmed.sent, confirmed.pasted]).toEqual([["ec"], [`\x7f\x7f${asked}`]]);
    // A word replaced by lines, after one that stays.
    const replaced = phone(engine);
    replaced.commit("sudo ls");
    replaced.change("insertReplacementText", "ls\ncd\n", "sudo ls\ncd\n");
    expect([replaced.sent, replaced.pasted, replaced.field.value]).toEqual([
      ["sudo ls"],
      ["\x7f\x7fls\ncd"],
      "",
    ]);
  });

  test("lines that can't be refused, or that the browser doesn't name, are pasted once and never taken back", () => {
    for (const [data, asks] of [
      ["a\nb", true],
      ["a\nb", false],
      [null, true],
      [null, false],
    ] as const) {
      const { change, sent, pasted } = phone(engine, undefined, asks);
      change("insertReplacementText", data, "a\nb", { cancelable: false });
      expect([sent, pasted]).toEqual([[], ["a\nb"]]);
    }
  });

  test.each([true, false])(
    "lines given up while composed are never pasted (its end said: %s)",
    (says) => {
      const { compose, commit, empty, sent, pasted } = phone(engine);
      compose("ls");
      compose("ls\ncd");
      // A bar's key pressed meanwhile empties the field: nothing is taken back for it.
      empty(says);
      commit(".");
      expect([sent, pasted]).toEqual([["ls", "."], []]);
    },
  );

  test("Enter alone is a key; a line's end that comes with text is left out", () => {
    const enter = phone(engine);
    enter.commit("ls");
    enter.commit("\n");
    enter.change("insertLineBreak", null, "\n");
    expect([enter.sent, enter.pasted, enter.field.value]).toEqual([["ls", "\r", "\r"], [], ""]);
    for (const ended of ["ls\n", "ls\n\n", "ls\n "]) {
      const line = phone(engine);
      line.commit(ended);
      expect([line.sent, line.pasted, line.field.value]).toEqual([["ls"], [], "ls"]);
      // The line's end is all that changed.
      const composed = phone(engine);
      composed.compose("ls");
      composed.compose(ended);
      composed.commit(ended);
      expect([composed.sent, composed.pasted, composed.field.value]).toEqual([["ls"], [], "ls"]);
      const replaced = phone(engine);
      replaced.commit("ls");
      replaced.change("insertReplacementText", ended, ended);
      // The field is as the shell's line is: what comes next joins it.
      replaced.commit(" -l");
      expect([replaced.sent, replaced.pasted, replaced.field.value]).toEqual([
        ["ls", " -l"],
        [],
        "ls -l",
      ]);
    }
  });

  test("a word after ctrl with a letter, or after Enter, takes nothing back and joins nothing", () => {
    let held = true;
    const { compose, commit, field, sent } = phone(engine, (typed) => {
      const keys = held ? withCtrl(typed) : typed;
      held = false;
      return keys;
    });
    compose("e");
    expect([sent, field.value]).toEqual([["\x05"], ""]);
    commit("tmp");
    commit("\n");
    commit("ls");
    expect(sent.join("")).toBe("\x05tmp\rls");
  });

  test("Backspace as a key leaves the field as the shell's line is, and is xterm.js's where it is empty", () => {
    const { backspace, commit, change, field, sent, xterm } = phone(engine);
    commit("teh");
    backspace();
    expect([sent, field.value]).toEqual([["teh", "\x7f"], "te"]);
    // The keyboard puts a word in place of what is left.
    change("insertReplacementText", "the", "the");
    expect(sent.slice(2)).toEqual(["\x7f", "he"]);
    for (const _ of "the") backspace();
    expect(xterm).not.toHaveBeenCalled();
    backspace();
    expect([sent.slice(4), xterm.mock.calls.length]).toEqual([["\x7f", "\x7f", "\x7f", "\x7f"], 1]);
    // The caret slid to the field's start: nothing there to take back, but on the line there is.
    commit("ls");
    field.setSelectionRange(0, 0);
    backspace();
    expect([sent.at(-1), xterm.mock.calls.length, field.value]).toEqual(["\x7f", 2, ""]);
  });

  test("one emoji changed to another is one backspace and the whole of the other", () => {
    const { compose, commit, sent } = phone(engine);
    compose("a😀");
    commit("a😂");
    expect(sent).toEqual(["a😀", "\x7f", "😂"]);
  });

  test("ctrl is asked of what is typed, a key of xterm.js's too, and of nothing taken back or pasted", () => {
    const asked: string[] = [];
    const { compose, commit, erase, key } = phone(engine, (typed) => {
      asked.push(typed);
      return typed;
    });
    compose("ab");
    compose("a");
    commit("a");
    erase();
    commit("one\ntwo");
    key("Shift", 16);
    expect(asked).toEqual(["ab"]);
    key("Enter", 13);
    expect(asked).toEqual(["ab", ""]);
  });
});

test("ctrl turns a letter into its control key and leaves what has none", () => {
  expect(["c", "C", "[", " ", "/", "?"].map(withCtrl)).toEqual([
    "\x03",
    "\x03",
    "\x1b",
    "\0",
    "\x1f",
    "\x7f",
  ]);
  expect(["é", "\r", "5"].map(withCtrl)).toEqual(["é", "\r", "5"]);
});
