// A terminal's headless twin: xterm.js holding its screen and scrollback, and
// answering the program as a terminal does. xterm speaks through callbacks
// while it parses; here each write answers what its text held instead, so
// nothing outside this file is called back.

import { SerializeAddon } from "@xterm/addon-serialize";
import { Unicode11Addon } from "@xterm/addon-unicode11";
// Pinned to the same version as `@xterm/xterm` (`ui/xterm.ts`), so the twin and
// the window agree on character widths and parsing.
import { type IMarker, Terminal as Xterm } from "@xterm/headless";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { LINK_OSC, type Mark, PRIVATE_OSC, PROMPT_OSC, readMark } from "./marks.js";
import { SequenceTracker } from "./vt.js";

/** A trusted mark, where the cursor was when the twin met it: its line, kept
 * as the buffer scrolls (none in a full-screen program's screen, which keeps
 * no lines), and its column. */
export interface Met {
  readonly mark: Mark;
  readonly marker: IMarker | undefined;
  readonly x: number;
}

/** What one write held beside what it drew. */
export interface Chunk {
  readonly marks: readonly Met[];
  /** The twin's answers to the program's questions (where is the cursor,
   * what terminal is this), for its shell. Windows never answer. */
  readonly answers: readonly string[];
  /** The title the program set, when it set one. */
  readonly title: string | undefined;
}

export interface Twin {
  readonly xterm: Xterm;
  readonly serializer: SerializeAddon;
  /** Parses `data`, one write at a time. A mark is trusted only with
   * `token`, its run's; text no shell printed (a saved screen) has none. */
  readonly write: (data: string, token?: string) => Effect.Effect<Chunk>;
  /** The start of a sequence the last write left unfinished, which a parser
   * starting from a snapshot reads first; empty in ground. */
  readonly unfinished: () => string;
  /** Holds on to a line above the normal screen, in place of the last one. */
  readonly settle: (line: number) => void;
  /** Where that line is now. Undefined once any line down to it may not be as
   * it was: dropped, cleared, reset, or drawn at another size. */
  readonly settled: () => number | undefined;
  /** Clears all but the cursor's line, history too. */
  readonly clear: () => void;
}

interface Parsing extends Chunk {
  readonly token: string | undefined;
  readonly marks: Met[];
  readonly answers: string[];
  title: string | undefined;
}

/** The marks that take a place in the buffer. */
const placed = (mark: Mark) =>
  mark.kind === "prompt" || mark.kind === "command" || mark.kind === "end";

/** A twin of `cols` by `rows`, disposed with the scope. */
export const makeTwin = (
  cols: number,
  rows: number,
  scrollback: number,
): Effect.Effect<Twin, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => build(cols, rows, scrollback)),
    (twin) => Effect.sync(() => twin.xterm.dispose()),
  );

function build(cols: number, rows: number, scrollback: number): Twin {
  const xterm = new Xterm({ cols, rows, scrollback, allowProposedApi: true });
  const serializer = new SerializeAddon();
  xterm.loadAddon(serializer);
  xterm.loadAddon(new Unicode11Addon());
  xterm.unicode.activeVersion = "11";
  const sequence = new SequenceTracker();
  // The settled line. While a full-screen program shows its own screen xterm
  // marks none, and only a resize, a reset or a shorter history moves the normal
  // one's: one settled then is how far above that screen it is, which a shorter
  // history leaves as it was, marked as the program ends.
  let settled: IMarker | number | undefined;
  const settle = (line: number | undefined) => {
    if (typeof settled === "object") settled.dispose();
    settled = undefined;
    if (line === undefined) return;
    const { active, normal } = xterm.buffer;
    settled =
      active.type === "alternate"
        ? normal.baseY - line
        : xterm.registerMarker(line - active.baseY - active.cursorY);
  };
  const settledAt = () => {
    const line =
      typeof settled === "number" ? xterm.buffer.normal.baseY - settled : (settled?.line ?? -1);
    return line < 0 ? undefined : line;
  };
  xterm.onResize(() => settle(undefined));
  xterm.buffer.onBufferChange(() => {
    if (typeof settled === "number") settle(settledAt());
  });
  xterm.parser.registerEscHandler({ final: "c" }, () => {
    settle(undefined);
    return false;
  });
  // The write being parsed: xterm calls back only while it parses one.
  let parsing: Parsing = { token: undefined, marks: [], answers: [], title: undefined };
  const met = (ident: number, data: string) => {
    if (parsing.token === undefined) return false;
    const read = readMark(ident, data, parsing.token);
    if (!read.trusted) return false;
    const buffer = xterm.buffer.active;
    const marker =
      placed(read.mark) && buffer.type === "normal" ? xterm.registerMarker(0) : undefined;
    parsing.marks.push({ mark: read.mark, marker, x: buffer.cursorX });
    return true;
  };
  xterm.parser.registerOscHandler(PROMPT_OSC, (data) => met(PROMPT_OSC, data));
  // Terminal's own marks are never drawn, trusted or not.
  xterm.parser.registerOscHandler(PRIVATE_OSC, (data) => {
    met(PRIVATE_OSC, data);
    return true;
  });
  // Links aren't the twin's to open or to keep: xterm would hold a marker for
  // each, and go over all of them at every line that leaves a full history.
  xterm.parser.registerOscHandler(LINK_OSC, () => true);
  xterm.onData((data) => parsing.answers.push(data));
  xterm.onBinary((data) => parsing.answers.push(data));
  xterm.onTitleChange((title) => {
    parsing.title = title;
  });
  return {
    xterm,
    serializer,
    unfinished: () => sequence.unfinished,
    settle,
    settled: settledAt,
    clear: () => {
      // xterm leaves its marks where they were.
      settle(undefined);
      xterm.clear();
    },
    // Never left half done: the next write's marks would be read as this one's.
    write: (data, token) =>
      Effect.uninterruptible(
        Effect.callback<Chunk>((resume) => {
          sequence.read(data);
          const chunk: Parsing = { token, marks: [], answers: [], title: undefined };
          parsing = chunk;
          xterm.write(data, () => resume(Effect.succeed(chunk)));
        }),
      ),
  };
}
