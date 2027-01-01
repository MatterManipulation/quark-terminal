// What a finger and a phone's keyboard do on a pane in the hand. A tap brings
// the keyboard, a hold selects the word under it and a drag from there selects
// on, two fingers size the words. xterm.js listens to a mouse and to keys: it
// has none of these, and it keeps a word from such a keyboard to itself until
// the word is done, so a shell would hear nothing of it before the space.

import type { IDisposable, Terminal } from "@xterm/xterm";
import { DRAG_PX, SCROLLED } from "./pane-touch.js";

/** A little under a browser's own long press. */
export const HOLD_MS = 450;
/** How far a tap's finger may drift, as Chromium has it: further than a drag's
 * first step, or a tap between the two would do nothing. */
export const TAP_PX = 15;
/** How often a line comes while a selection is drawn past the pane's edge. */
export const EDGE_MS = 50;

/** What ends a word, as a double-click at the desk ends it. */
const ENDS_WORD = " ()[]{}',\"`";

/** Where a hold is, by the pane's own pixels on the page. */
export interface HeldAt {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
}

interface Cell {
  readonly x: number;
  /** Its line in the buffer, the scrollback's among them. */
  readonly y: number;
}

const listening = (
  element: HTMLElement,
  events: Readonly<Record<string, (event: never) => void>>,
): IDisposable => {
  const options = { capture: true, passive: false };
  const all = Object.entries(events) as [string, EventListener][];
  for (const [name, heard] of all) element.addEventListener(name, heard, options);
  return {
    dispose: () => {
      for (const [name, heard] of all) element.removeEventListener(name, heard, options);
    },
  };
};

const screenOf = (element: HTMLElement) =>
  element.querySelector(".xterm-screen")?.getBoundingClientRect();

const within = (value: number, most: number) => Math.max(0, Math.min(most, value));

/** The cell under a point of the page, the nearest one where it is beside the screen. */
function cellAt(element: HTMLElement, term: Terminal, x: number, y: number): Cell | undefined {
  const box = screenOf(element);
  if (!box?.width || !box.height) return undefined;
  const column = Math.floor(((x - box.left) / box.width) * term.cols);
  const row = Math.floor(((y - box.top) / box.height) * term.rows);
  return {
    x: within(column, term.cols - 1),
    y: within(row, term.rows - 1) + term.buffer.active.viewportY,
  };
}

/** The word at a cell, as cells counted from the buffer's start; one that goes
 * on over the line's end is one word. Nothing where the cell is blank. */
export function wordAt(
  term: Terminal,
  cell: Cell,
): readonly [from: number, to: number] | undefined {
  const { cols, buffer } = term;
  const inWord = (at: number) => {
    const found = buffer.active.getLine(Math.floor(at / cols))?.getCell(at % cols);
    // The second half of a wide letter has no words of its own.
    if (found?.getWidth() === 0) return true;
    const chars = found?.getChars() ?? "";
    return chars !== "" && !ENDS_WORD.includes(chars);
  };
  /** Whether the cell at `at` goes on from the one before it. */
  const goesOn = (at: number) =>
    at % cols !== 0 || buffer.active.getLine(at / cols)?.isWrapped === true;
  let from = cell.y * cols + cell.x;
  if (!inWord(from)) return undefined;
  let to = from;
  while (goesOn(from) && inWord(from - 1)) from -= 1;
  while (goesOn(to + 1) && inWord(to + 1)) to += 1;
  return [from, to];
}

/** Selects by a held finger: the word under it, then on to wherever it is
 * drawn, line by line past the pane's top or bottom edge. `held` hears where that is as the finger lifts, and again once a
 * selection was scrolled; a hold over nothing selects nothing and says where. */
export function selectsByHold(
  element: HTMLElement,
  term: Terminal,
  held: (at: HeldAt) => void,
): IDisposable {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let edge: ReturnType<typeof setInterval> | undefined;
  let from: { x: number; y: number } | undefined;
  /** The word held first, kept whole as the selection grows either way. */
  let word: readonly [number, number] | undefined;
  let at: Cell | undefined;
  /** The terminal had the focus, and so the keyboard, as the finger came down. */
  let typing = false;
  const say = () => {
    const box = screenOf(element);
    const row = (box?.height ?? 0) / term.rows;
    const selected = term.getSelectionPosition();
    const first = selected?.start.y ?? at?.y ?? 0;
    const last = selected?.end.y ?? first;
    const line = (y: number) => (box?.top ?? 0) + within(y - top(), term.rows) * row;
    held({ x: from?.x ?? 0, top: line(first), bottom: line(last + 1) });
  };
  const top = () => term.buffer.active.viewportY;
  const over = () => {
    clearTimeout(timer);
    clearInterval(edge);
    at = undefined;
    word = undefined;
  };
  const mine = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const drawnTo = (x: number, y: number) => {
    const now = cellAt(element, term, x, y);
    if (!word || !now) return;
    const cell = now.y * term.cols + now.x;
    from = { x, y };
    select(term, Math.min(word[0], cell), Math.max(word[1], cell));
  };
  const heard = listening(element, {
    touchstart: (event: TouchEvent) => {
      over();
      const [finger, second] = event.touches;
      if (!finger || second) return;
      const { clientX: x, clientY: y } = finger;
      from = { x, y };
      typing = document.activeElement === term.textarea;
      timer = setTimeout(() => {
        at = cellAt(element, term, x, y);
        word = at && wordAt(term, at);
        term.clearSelection();
        if (word) select(term, word[0], word[1]);
      }, HOLD_MS);
    },
    touchmove: (event: TouchEvent) => {
      const [finger, second] = event.touches;
      if (!finger || !from) return;
      if (!at) {
        const gone = Math.hypot(finger.clientX - from.x, finger.clientY - from.y) > DRAG_PX;
        if (second || gone) clearTimeout(timer);
        return;
      }
      mine(event);
      const { clientX: x, clientY: y } = finger;
      drawnTo(x, y);
      clearInterval(edge);
      const box = screenOf(element);
      const past = !box || !word ? 0 : y < box.top ? -1 : y > box.bottom ? 1 : 0;
      if (past === 0) return;
      edge = setInterval(() => {
        term.scrollLines(past);
        drawnTo(x, y);
      }, EDGE_MS);
    },
    touchend: (event: TouchEvent) => {
      const [lifted] = event.changedTouches;
      const scrolled =
        lifted && from && Math.abs(lifted.clientY - from.y) > DRAG_PX && term.hasSelection();
      if (at) mine(event);
      if (at || scrolled) say();
      over();
    },
    // Taken away by the system while held: what is selected is offered still.
    touchcancel: () => {
      if (at) say();
      over();
    },
    // The browser's own long press, at about the same time: xterm.js would
    // take the focus at it, and so bring the keyboard.
    contextmenu: mine,
    // And Android's takes the focus away: the keyboard would close, and the
    // pane, resized, let go of the word.
    focusout: () => {
      if (at && typing) term.focus();
    },
  });
  return {
    dispose: () => {
      over();
      heard.dispose();
    },
  };
}

const select = (term: Terminal, from: number, to: number) =>
  term.select(from % term.cols, Math.floor(from / term.cols), to - from + 1);

/** A tap is where a terminal is typed at: xterm.js takes the focus at a mouse
 * press, which brings the keyboard. Not where nothing can be typed (`types`),
 * nor on a command's mark; and where words are selected, a tap lets go of them.
 *
 * A finger's tap presses here, in place of the browser: an iPhone leaves that
 * press out when the page changes under the finger, as it does with xterm.js's
 * scroll bar, which shows at the touch. It presses as the finger lifts: a focus
 * given once the touch's end is prevented brings no keyboard there. */
export function typesByTap(
  element: HTMLElement,
  term: Terminal,
  types: () => boolean,
): IDisposable {
  const isOn = ({ target }: Event, parts: string) =>
    target instanceof Element && target.closest(parts) !== null;
  /** Where the finger came down, while it may still be a tap. */
  let from: { x: number; y: number } | undefined;
  let hold: ReturnType<typeof setTimeout> | undefined;
  const over = () => {
    clearTimeout(hold);
    from = undefined;
  };
  return listening(element, {
    pointerdown: (event: PointerEvent) => {
      over();
      const { pointerType, isPrimary, clientX: x, clientY: y } = event;
      if (pointerType !== "touch" || !isPrimary || isOn(event, ".terminal-mark, .scrollbar"))
        return;
      // The browser's own press doesn't follow, and Matter's page leaves the tap to the pane.
      event.preventDefault();
      from = { x, y };
      // The finger lifts before its touch ends, where a hold says it was one.
      hold = setTimeout(over, HOLD_MS);
    },
    pointermove: ({ clientX, clientY }: PointerEvent) => {
      if (from && Math.hypot(clientX - from.x, clientY - from.y) > TAP_PX) over();
    },
    // However short: a row of small letters is less than a tap may drift.
    [SCROLLED]: over,
    pointercancel: over,
    pointerup: ({ target, clientX, clientY }: PointerEvent) => {
      const taps = from !== undefined;
      over();
      if (!taps) return;
      const press = { bubbles: true, cancelable: true, detail: 1, clientX, clientY };
      for (const type of ["mousedown", "mouseup"])
        target?.dispatchEvent(new MouseEvent(type, press));
    },
    mousedown: (event: MouseEvent) => {
      const onMark = isOn(event, ".terminal-mark");
      if (!onMark && types() && !term.hasSelection()) return letGo(term);
      event.stopPropagation();
      if (onMark) return;
      event.preventDefault();
      term.clearSelection();
    },
  });
}

/** A keyboard the person put away left the focus where it was, and a focus
 * already there brings none back. One that is up stays, as long as the focus is
 * given again at once: any later, an iPhone's goes and comes back. */
const letGo = (term: Terminal) => {
  if (document.activeElement === term.textarea) term.blur();
};

/** Brings the keyboard to a terminal. */
export function raise(term: Terminal): void {
  letGo(term);
  term.focus();
}

/** Sizes the words by two fingers: `to` hears each whole size on the way. */
export function sizesByPinch(
  element: HTMLElement,
  size: () => number,
  to: (size: number) => void,
): IDisposable {
  let from: { apart: number; size: number } | undefined;
  const apart = ({ touches: [one, two] }: TouchEvent) =>
    one && two ? Math.hypot(one.clientX - two.clientX, one.clientY - two.clientY) : 0;
  return listening(element, {
    touchstart: (event: TouchEvent) => {
      const now = apart(event);
      from = now > 0 ? { apart: now, size: size() } : undefined;
    },
    touchmove: (event: TouchEvent) => {
      const now = apart(event);
      if (!from || now === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      to(Math.round((from.size * now) / from.apart));
    },
  });
}

const BACKSPACE = "\x7f";
const MODIFIERS = ["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"];

const ENTER = /^insert(LineBreak|Paragraph)$/;
/** The line breaks text ends in, with the blanks among them. */
const ENDS = /\n\s*$/;

/** Whether a key pressed writes in the field, by itself or through a keyboard
 * that composes (229), rather than being one a terminal has keys for. So does
 * Backspace, while the field has a letter before the caret to take back. */
const writes = (event: KeyboardEvent, field: HTMLTextAreaElement) =>
  event.isComposing ||
  event.keyCode === 229 ||
  ((event.key.length === 1 || (event.key === "Backspace" && field.selectionEnd > 0)) &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey);

/** Sends what is written in the terminal's field as it is written there, a
 * letter at a time and its corrections too: a phone's keyboard composes words,
 * which xterm.js sends whole at their end. All text comes this one way; the
 * keys that write none are xterm.js's.
 *
 * The field holds the letters the shell's line has from it, or nothing: a
 * keyboard corrects, joins and takes back what it finds there. What changes in
 * it is told as letters and backspaces; whatever else the shell gets (Enter, a
 * control key, lines, a key of xterm.js's) empties it. Emptied by another (the
 * bar, a paste, the focus gone), it starts anew and nothing is taken back.
 * The line breaks a text ends in are left out: the Enter there is the person's. */
export function typesAsWritten(
  element: HTMLElement,
  term: Terminal,
  to: {
    /** Several lines, for the person to say yes to; `back` takes back what of
     * them the shell's line has, right before they go. */
    paste(text: string, back: string): void;
    /** What is typed, with ctrl where the bar's holds; nothing for a key of xterm.js's. */
    ctrl(typed: string): string;
  },
): IDisposable {
  /** The field as the shell has heard it. */
  let was = "";
  /** The field holds lines still being composed, which go once that ends. */
  let waits = false;
  /** All the text the change under way brings, and whether it is Enter. */
  let brought = "";
  let enter = false;
  const kept = (event: Event) => event.stopPropagation();
  const fieldOf = (event: Event) => event.target as HTMLTextAreaElement;
  const anew = (field: HTMLTextAreaElement) => {
    field.value = "";
    was = "";
    waits = false;
    enter = false;
  };
  const tell = (field: HTMLTextAreaElement, composing: boolean) => {
    if (enter) {
      anew(field);
      return term.input(to.ctrl("\r"));
    }
    if (!composing && ENDS.test(field.value)) field.value = field.value.replace(ENDS, "");
    const [before, now] = [[...was], [...field.value]];
    const changed = before.findIndex((letter, at) => letter !== now[at]);
    const same = changed < 0 ? before.length : changed;
    const lines = now.includes("\n", same);
    waits = lines && composing;
    if (waits) return;
    // Lines go whole, in place of what of them was sent.
    const whole = lines && field.value.endsWith(brought);
    const from = whole ? Math.min(same, now.length - [...brought].length) : same;
    const came = now.slice(from).join("");
    const back = BACKSPACE.repeat(before.length - from);
    if (lines) {
      anew(field);
      return to.paste(came, back);
    }
    was = field.value;
    if (back) term.input(back);
    if (!came) return;
    const keys = to.ctrl(came);
    if (keys !== came) anew(field);
    term.input(keys);
  };
  return listening(element, {
    keydown: (event: KeyboardEvent) => {
      if (writes(event, fieldOf(event))) return event.stopPropagation();
      if (MODIFIERS.includes(event.key)) return;
      anew(fieldOf(event));
      to.ctrl("");
    },
    keypress: kept,
    compositionstart: kept,
    compositionupdate: kept,
    compositionend: (event: CompositionEvent) => {
      event.stopPropagation();
      // Given up, it left nothing there; an `input` may come yet, or none.
      if (event.data && fieldOf(event).value) tell(fieldOf(event), false);
    },
    beforeinput: (event: InputEvent) => {
      const { value } = fieldOf(event);
      if (!waits || !value) was = value;
      brought = (event.data ?? "").replace(ENDS, "");
      enter = ENTER.test(event.inputType) || (event.data === "\n" && !event.isComposing);
    },
    input: (event: InputEvent) => {
      event.stopPropagation();
      tell(fieldOf(event), event.isComposing);
    },
  });
}

/** A key pressed with ctrl, as a terminal hears it. */
export function withCtrl(key: string): string {
  if (key === " ") return "\0";
  if (key === "?") return "\x7f";
  if (key === "/") return "\x1f";
  const code = key.toUpperCase().charCodeAt(0);
  return key.length === 1 && code >= 0x40 && code <= 0x5f ? String.fromCharCode(code & 0x1f) : key;
}
