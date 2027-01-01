// A terminal's screen as panes start from it and as it is kept, from a
// scripted program that prints the integration's marks with the run's real
// token: within what Matter carries in one answer, in ground wherever it was
// taken, and never with the token.

import { expect, it } from "@effect/vitest";
import { QUARK_LIMITS } from "@matter/sdk";
import { Terminal as Xterm } from "@xterm/headless";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { since } from "../src/log.js";
import { escapeValue, swallowMarks } from "../src/marks.js";
import type { Pull } from "../src/model.js";
import { finishedOf } from "../src/screen.js";
import type { State } from "../src/state.js";
import type { Terminal } from "../src/terminal.js";
import { textOf, until } from "./fixtures.js";
import { markWith, printing, scripted } from "./scripted.js";

/** What an integrated shell prints for `commands` commands of `length`
 * characters each: its marks, the line typed, a line of output. */
const commandsBy = (commands: number, length: number) => (token: string) => {
  const mark = markWith(token);
  const chunks = [mark(6973, "hello;shell=zsh;dispatch=1")];
  for (let at = 1; at <= commands; at++) {
    const line = `echo ${String(at).padStart(4, "0")}${"x".repeat(length)}`;
    chunks.push(
      `${mark(133, `A;cwd=/;gen=${at}`)}$ ${mark(133, "B")}`,
      `${line}\r\n${mark(133, `C;cl=${escapeValue(line)}`)}`,
      `output ${at}\r\n${mark(133, "D;0")}`,
    );
  }
  chunks.push(`${mark(133, `A;cwd=/;gen=${commands + 1}`)}$ ${mark(133, "B")}`);
  return chunks;
};

/** At the prompt numbered `generation`. */
const atGeneration = (generation: number) => (state: State) =>
  state.life.state === "live" &&
  state.life.shell.phase.phase === "input" &&
  state.life.shell.phase.generation === generation;

/** Waits until the terminal's log holds step `seq`. */
const logged = (terminal: Terminal, seq: number) =>
  SubscriptionRef.changes(terminal.log).pipe(
    Stream.filter((log) => log.seq >= seq),
    Stream.runHead,
  );

const tokenOf = (state: State) => {
  if (state.life.state !== "live") throw new Error("Not live");
  return state.life.io.token;
};

const snapshotOf = (pulled: Pull) => {
  if (pulled.kind !== "snapshot") throw new Error("Not a snapshot");
  return pulled;
};

/** What a pane draws from a screen and the text printed after it. */
const paneOf = (screen: { data: string | null; cols: number; rows: number }, after: string[]) =>
  Effect.acquireRelease(
    Effect.gen(function* () {
      const pane = new Xterm({ cols: screen.cols, rows: screen.rows, allowProposedApi: true });
      swallowMarks(pane.parser);
      for (const data of [screen.data ?? "", ...after])
        if (data) yield* Effect.callback<void>((done) => pane.write(data, () => done(Effect.void)));
      return pane;
    }),
    (pane) => Effect.sync(() => pane.dispose()),
  );

const drawnText = (pane: Xterm) => {
  const buffer = pane.buffer.active;
  const lines: string[] = [];
  for (let y = 0; y < buffer.length; y++)
    lines.push(buffer.getLine(y)?.translateToString(true) ?? "");
  return lines.join("\n").trimEnd();
};

const printedSince = (terminal: Terminal, seq: number) =>
  Effect.map(SubscriptionRef.get(terminal.log), (log) =>
    (since(log, seq) ?? []).map((step) => (step.kind === "printed" ? step.data : "")),
  );

it.effect.each([
  ["most scrolled away", 1_000],
  ["all still in the scrollback", 100_000],
] as const)("300 long commands, %s: the snapshot stays within one answer", ([, scrollback]) =>
  Effect.gen(function* () {
    const terminal = yield* scripted((token) => printing(commandsBy(300, 15_000)(token)), {
      cols: 100,
      rows: 30,
      scrollback,
    });
    yield* terminal.restart("/bin/zsh", "/", "");
    const state = yield* until(terminal, atGeneration(301));
    const snapshot = snapshotOf(yield* terminal.pull(undefined));
    expect(Buffer.byteLength(JSON.stringify(snapshot))).toBeLessThanOrEqual(
      QUARK_LIMITS.resultBytes,
    );
    // The newest command is still drawn with its mark.
    const newest = snapshot.blocks.find((block) => block.command?.startsWith("echo 0300"));
    expect(newest).toBeDefined();
    expect(snapshot.marks.some((mark) => mark.block === newest?.id)).toBe(true);
    // Commands wholly scrolled away are forgotten; what's left stays readable.
    if (scrollback === 1_000) expect(finishedOf(state.blocks).length).toBeLessThan(20);
    else expect(finishedOf(state.blocks)).toHaveLength(300);
  }),
);

it.effect("panes get the stream exactly as the twin parsed it, marks and all", () =>
  Effect.gen(function* () {
    const printed: string[] = [];
    const terminal = yield* scripted((token) => {
      printed.push(...commandsBy(5, 10)(token));
      return printing(printed);
    });
    yield* terminal.restart("/bin/zsh", "/", "");
    // Each chunk is one step, appended once the twin has parsed it.
    yield* logged(terminal, printed.length);
    expect((yield* printedSince(terminal, 0)).join("")).toBe(printed.join(""));
  }),
);

/** A mark between colour changes: a cut can fall inside any of the three. */
const colouredMark = (token: string) =>
  `\x1b[1;31m\x1b]133;mt=${token};C;cl=ls -la;run=p-1\x07\x1b[0m`;

it.effect("a pane that starts mid-sequence reads the rest as the twin does, never the token", () =>
  Effect.gen(function* () {
    const length = colouredMark("0".repeat(32)).length;
    for (let cut = 1; cut < length; cut++)
      yield* Effect.scoped(
        Effect.gen(function* () {
          const go = yield* Deferred.make<void>();
          const terminal = yield* scripted((token) => {
            const whole = `before ${colouredMark(token)}after`;
            const at = "before ".length + cut;
            return Stream.concat(
              Stream.make(whole.slice(0, at)),
              Stream.concat(
                Stream.fromEffect(Effect.as(Deferred.await(go), whole.slice(at))),
                Stream.never,
              ),
            );
          });
          yield* terminal.restart("/bin/zsh", "/", "");
          yield* logged(terminal, 1);
          const token = tokenOf(yield* SubscriptionRef.get(terminal.state));
          const snapshot = snapshotOf(yield* terminal.pull(undefined));
          yield* Deferred.succeed(go, undefined);
          yield* logged(terminal, snapshot.seq + 1);
          const pane = yield* paneOf(snapshot, yield* printedSince(terminal, snapshot.seq));
          expect(drawnText(pane), `cut at ${cut}`).not.toContain(token.slice(0, 8));
          expect(drawnText(pane), `cut at ${cut}`).toBe("before after");
        }),
      );
  }),
);

/** Every cell a colour of its own, each way: a screen too large to keep. */
const colourful = (cols: number, rows: number) =>
  Array.from({ length: rows }, (_, y) => {
    let row = "";
    for (let x = 0; x < cols; x++)
      row += `\x1b[38;2;${x % 256};${y % 256};9;48;2;${y % 256};${x % 256};7m${String.fromCharCode(97 + ((x + y) % 26))}`;
    return `\x1b[${y + 1};1H${row}\x1b[0m`;
  });

it.effect("a screen too large to keep says so, and the terminal goes on", () =>
  Effect.gen(function* () {
    const terminal = yield* scripted(() => printing(colourful(1_000, 200)), {
      cols: 1_000,
      rows: 200,
      scrollback: 0,
    });
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* logged(terminal, 200);
    const snapshot = snapshotOf(yield* terminal.pull(undefined));
    expect(Buffer.byteLength(JSON.stringify(snapshot))).toBeLessThanOrEqual(
      QUARK_LIMITS.resultBytes,
    );
    expect(snapshot.data).toBeNull();
    expect(yield* terminal.screen).toBeUndefined();
    expect((yield* SubscriptionRef.get(terminal.state)).screenTooLarge).toBe(true);
    // Cleared, it fits again.
    yield* terminal.print("\x1b[2J\x1b[H$ ");
    expect(yield* terminal.screen).toContain("$");
    expect((yield* SubscriptionRef.get(terminal.state)).screenTooLarge).toBe(false);
  }),
);

it.effect("what's kept of a screen taken mid-mark ends in ground, without the token", () =>
  Effect.gen(function* () {
    const terminal = yield* scripted((token) => printing([`before \x1b]133;mt=${token};C;cl=ls`]));
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* logged(terminal, 1);
    const token = tokenOf(yield* SubscriptionRef.get(terminal.state));
    const kept = (yield* terminal.screen) ?? "";
    expect(kept).not.toContain(token);
    const pane = yield* paneOf({ data: kept, cols: 80, rows: 10 }, ["after"]);
    expect(drawnText(pane)).toBe("before after");
  }),
);

it.effect.each([
  ["a full last row", `top\r\n${"=".repeat(80)}\x1b[1;8H`],
  ["a last row short of full", "top\r\nbottom\x1b[1;8H"],
  ["a full-screen program", `$ top\x1b[?1049h\x1b[10;1H${"=".repeat(80)}\x1b[3;5H`],
  ["a row just filled", "=".repeat(80)],
  ["origin mode", "\x1b[?6h\x1b[4;5H"],
  ["a prompt with text at its right edge", `$ \x1b[70C12:00:00\r\x1b[2C`],
  [
    "that prompt under a full-screen program, as it ends",
    `$ \x1b[70C12:00:00\r\x1b[2C\x1b[?1049h\x1b[Hvim`,
    "\x1b[?1049l",
  ],
] as const)("a pane goes on from the terminal's own cursor: %s", ([, printed, then = ""]) =>
  Effect.gen(function* () {
    const terminal = yield* scripted(() => Stream.never);
    yield* terminal.print(printed);
    const snapshot = snapshotOf(yield* terminal.pull(undefined));
    yield* terminal.print(`${then}here`);
    const pane = yield* paneOf(snapshot, [`${then}here`]);
    expect(drawnText(pane)).toBe(drawnText(terminal.twin.xterm));
  }),
);

it.effect("a shell started again starts its twin in ground, whatever was left unfinished", () =>
  Effect.gen(function* () {
    // A screen kept from before, cut mid-mark, as one a shell left can be.
    const terminal = yield* scripted(() => printing(["fresh"]));
    yield* terminal.print("before \x1b]133;mt=0123;C;cl=ls");
    yield* terminal.restart("/bin/zsh", "/", " again ");
    yield* logged(terminal, 3);
    expect(textOf(terminal, 5)).toBe("before  again fresh");
  }),
);
