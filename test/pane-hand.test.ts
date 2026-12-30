// @vitest-environment jsdom
// A pane in the hand: a hold selects the word under the finger and a drag from
// there selects on, a tap types only where that can be, two fingers size the
// words, and what a phone's keyboard writes is sent as it is written.

import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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

/** A terminal's field under a phone's keyboard, its events as Chromium sends
 * them: `beforeinput` with all that comes, then an `input` for each line and
 * each line's end, the whole already in the field. */
function phone(ctrl = (typed: string) => typed) {
  const element = document.createElement("div");
  const field = element.appendChild(document.createElement("textarea"));
  const sent: string[] = [];
  const pasted: string[] = [];
  const xterm = vi.fn();
  for (const type of ["keydown", "keypress", "compositionstart", "compositionend", "input"])
    field.addEventListener(type, xterm);
  typesAsWritten(element, { input: (keys: string) => sent.push(keys) } as never, {
    // As xterm.js pastes: it empties its field.
    paste: (text) => {
      pasted.push(text);
      field.value = "";
    },
    ctrl,
  });
  let composed: string | undefined;
  const tell = (event: Event) => field.dispatchEvent(event);
  const change = (inputType: string, data: string | null, value: string) => {
    const isComposing = composed !== undefined;
    const said = { inputType, isComposing, bubbles: true };
    if (!tell(new InputEvent("beforeinput", { ...said, data, cancelable: !isComposing }))) return;
    field.value = value;
    for (const line of data?.split(/(\n)/).filter(Boolean) ?? [null])
      tell(new InputEvent("input", { ...said, data: line === "\n" ? null : line }));
  };
  const key = (name: string, keyCode: number) =>
    tell(new KeyboardEvent("keydown", { key: name, keyCode, bubbles: true, cancelable: true }));
  const compose = (text: string) => {
    if (composed === undefined) tell(new CompositionEvent("compositionstart", { bubbles: true }));
    const before = field.value.slice(0, field.value.length - (composed ?? "").length);
    composed ??= "";
    change("insertCompositionText", text, before + text);
    composed = text;
  };
  return {
    field,
    sent,
    pasted,
    xterm,
    key,
    compose,
    /** Puts text in at once: in place of what is composed, if anything is. */
    commit: (text: string) => {
      if (composed === undefined) return change("insertText", text, field.value + text);
      compose(text);
      composed = undefined;
      tell(new CompositionEvent("compositionend", { data: text, bubbles: true }));
    },
    /** The field emptied by another: a composition ends with it, and says nothing. */
    empty: () => {
      field.value = "";
      composed = undefined;
    },
    erase: () => change("deleteContentBackward", null, field.value.slice(0, -1)),
  };
}

test("what a phone's keyboard writes is sent letter by letter, its corrections as backspaces", () => {
  const { compose, commit, erase, key, sent, xterm } = phone();
  key("Unidentified", 229);
  for (const text of ["t", "te", "teh"]) compose(text);
  commit("the ");
  expect(sent).toEqual(["t", "e", "h", "\x7f\x7f", "he "]);
  erase();
  expect(sent.at(-1)).toBe("\x7f");
  expect(xterm).not.toHaveBeenCalled();
});

test("a real keyboard's letters come the same way, once, and its other keys are xterm.js's", () => {
  const { key, field, commit, sent, xterm } = phone();
  key("G", 71);
  field.dispatchEvent(new KeyboardEvent("keypress", { key: "G", bubbles: true }));
  commit("G");
  expect(sent).toEqual(["G"]);
  expect(xterm).not.toHaveBeenCalled();
  key("ArrowUp", 38);
  expect(xterm).toHaveBeenCalledTimes(1);
  // A word the keyboard puts in with no key of its own, after one that had.
  commit("apple");
  expect(sent).toEqual(["G", "apple"]);
});

test("several lines put in at once are pasted, once, however the keyboard puts them in", () => {
  const lines = "echo a\necho b\n";
  const whole = phone();
  whole.commit(lines);
  expect([whole.sent, whole.pasted]).toEqual([[], [lines]]);
  // Of a composition, which can't be refused, and which then ends as it was.
  const composing = phone();
  composing.compose("ec");
  composing.compose(lines);
  expect(composing.pasted).toEqual([]);
  composing.commit(lines);
  expect([composing.sent, composing.pasted]).toEqual([["ec", "\x7f\x7f"], [lines]]);
  composing.commit("ls");
  expect(composing.sent).toEqual(["ec", "\x7f\x7f", "ls"]);
  // A bar's key pressed meanwhile empties the field: nothing is taken back for it.
  const left = phone();
  left.compose("ls");
  left.compose("ls\ncd");
  left.empty();
  left.commit(".");
  expect([left.sent, left.pasted]).toEqual([["ls", "."], []]);
  // Enter alone is a key.
  const enter = phone();
  enter.commit("\n");
  expect([enter.sent, enter.pasted]).toEqual([["\r"], []]);
});

test("one emoji changed to another is one backspace and the whole of the other", () => {
  const { compose, commit, sent } = phone();
  compose("a😀");
  commit("a😂");
  expect(sent).toEqual(["a😀", "\x7f", "😂"]);
});

test("ctrl is asked of what is typed, a key of xterm.js's too, and of nothing taken back or pasted", () => {
  const asked: string[] = [];
  const { compose, commit, erase, key } = phone((typed) => {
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
