// What a finger and a phone's keyboard do on a pane in the hand. A tap brings
// the keyboard, a hold selects the word under it and a drag from there selects
// on, two fingers size the words. xterm.js listens to a mouse and to keys: it
// has none of these, and it keeps a word from such a keyboard to itself until
// the word is done, so a shell would hear nothing of it before the space.

import type { IDisposable, Terminal } from "@xterm/xterm";
import { DRAG_PX } from "./pane-touch.js";

/** A little under a browser's own long press. */
export const HOLD_MS = 450;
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
 * nor on a command's mark; and where words are selected, a tap lets go of them. */
export function typesByTap(
  element: HTMLElement,
  term: Terminal,
  types: () => boolean,
): IDisposable {
  return listening(element, {
    mousedown: (event: MouseEvent) => {
      const onMark = event.target instanceof Element && event.target.closest(".terminal-mark");
      if (!onMark && types() && !term.hasSelection()) return letGo(term);
      event.stopPropagation();
      if (onMark) return;
      event.preventDefault();
      term.clearSelection();
    },
  });
}

/** A keyboard the person put away left the focus where it was, and a focus
 * already there brings none back. */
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

/** Whether a key pressed writes in the field, by itself or through a keyboard
 * that composes (229), rather than being one a terminal has keys for. */
const writes = (event: KeyboardEvent) =>
  event.isComposing ||
  event.keyCode === 229 ||
  (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey);

/** More than one line, or a line with its Enter: Enter alone is a key. */
const hasLines = (text: string) => text.length > 1 && /[\r\n]/.test(text);

/** Sends what is written in the terminal's field as it is written there, a
 * letter at a time and its corrections too: a phone's keyboard composes words,
 * which xterm.js sends whole at their end. All text comes this one way; the
 * keys that write none are xterm.js's. The field keeps its text: a keyboard
 * asked to take back a letter that is gone from it is heard by nobody. */
export function typesAsWritten(
  element: HTMLElement,
  term: Terminal,
  to: {
    /** Several lines, which go as a paste does. */
    paste(text: string): void;
    /** What is typed, with ctrl where the bar's holds; nothing for a key of xterm.js's. */
    ctrl(typed: string): string;
  },
): IDisposable {
  /** The field as the shell has heard it. */
  let was = "";
  /** Lines still being composed: they go once, when that ends, and whole, in
   * place of what of them was sent. */
  let waits = false;
  const kept = (event: Event) => event.stopPropagation();
  const textIn = (event: Event) => (event.target as HTMLTextAreaElement).value;
  const tell = (value: string, composing: boolean) => {
    const [before, now] = [[...was], [...value]];
    const changed = before.findIndex((letter, at) => letter !== now[at]);
    const same = changed < 0 ? before.length : changed;
    const came = now.slice(same).join("");
    waits = composing && hasLines(came);
    if (waits) return;
    was = value;
    if (same < before.length) term.input(BACKSPACE.repeat(before.length - same));
    if (hasLines(came)) to.paste(came);
    else if (came) term.input(to.ctrl(came === "\n" ? "\r" : came));
  };
  return listening(element, {
    keydown: (event: KeyboardEvent) => {
      if (writes(event)) event.stopPropagation();
      else if (!MODIFIERS.includes(event.key)) to.ctrl("");
    },
    keypress: kept,
    compositionstart: (event: Event) => {
      event.stopPropagation();
      waits = false;
    },
    compositionupdate: kept,
    compositionend: (event: CompositionEvent) => {
      event.stopPropagation();
      if (!waits) return;
      waits = false;
      const sent = [...was.slice(textIn(event).length - event.data.length)];
      if (sent.length > 0) term.input(BACKSPACE.repeat(sent.length));
      to.paste(event.data);
    },
    // All that comes, once; the `input`s after it are one for each line.
    beforeinput: (event: InputEvent) => {
      if (!event.isComposing) waits = false;
      if (!waits) was = textIn(event);
      if (!event.cancelable || !hasLines(event.data ?? "")) return;
      event.preventDefault();
      to.paste(event.data ?? "");
    },
    input: (event: InputEvent) => {
      event.stopPropagation();
      tell(textIn(event), event.isComposing);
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
