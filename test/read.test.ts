// What an agent reads of a terminal: one command's state by the run a
// proposal named, and its text as drawn, paged up through wrapped lines. On
// the test's clock, over a scripted program.

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import { escapeValue } from "../src/marks.js";
import { readTerminal } from "../src/read.js";
import { DISPATCH_KEY, DISPATCH_START_MS } from "../src/sending.js";
import { atInput, promptOf, until } from "./fixtures.js";
import { atPrompt, markWith, printing, scripted } from "./scripted.js";

it.effect("a run whose end Terminal can't see reads unknown; one never sent reads refused", () =>
  Effect.gen(function* () {
    const writes = yield* Queue.unbounded<string>();
    // A shell that takes the key and never says what came of it.
    const terminal = yield* scripted((token) => printing([atPrompt(token)]), {
      wrote: (data) => Queue.offer(writes, data).pipe(Effect.asVoid),
    });
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* until(terminal, atInput);
    const prompt = yield* promptOf(terminal);
    const sent = yield* Effect.forkChild(terminal.dispatch("p-unseen", "make", prompt));
    expect(yield* Queue.take(writes)).toBe(DISPATCH_KEY);
    yield* TestClock.adjust(DISPATCH_START_MS);
    yield* Fiber.join(sent);
    expect(yield* readTerminal(terminal, { run: "p-unseen" })).toEqual({
      run: "p-unseen",
      state: "unknown",
    });
    // Another prompt than the one the person saw: nothing is sent.
    yield* terminal.dispatch("p-stale", "make", { ...prompt, generation: prompt.generation + 1 });
    expect(yield* readTerminal(terminal, { run: "p-stale" })).toEqual({
      run: "p-stale",
      state: "refused",
    });
  }),
);

it.effect("a command read back says what it was, and only a run a proposal gave", () =>
  Effect.gen(function* () {
    // A shell that ran one command the person typed.
    const terminal = yield* scripted((token) => {
      const mark = markWith(token);
      return printing([
        `${mark(6973, "hello;shell=zsh;dispatch=1")}${mark(133, "A;cwd=/;gen=1")}$ ${mark(133, "B")}`,
        `ls\r\n${mark(133, `C;cl=${escapeValue("ls")}`)}`,
        `README\r\n${mark(133, "D;0")}${mark(133, "A;cwd=/;gen=2")}$ ${mark(133, "B")}`,
      ]);
    });
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* until(
      terminal,
      ({ life }) =>
        life.state === "live" &&
        life.shell.phase.phase === "input" &&
        life.shell.phase.generation === 2,
    );
    expect(yield* readTerminal(terminal, { command: 1 })).toEqual({
      command: "ls",
      state: "ended",
      exit: 0,
      output: "README",
    });
  }),
);

it.effect("pages up through a wrapped line read it once, nothing repeated or lost", () =>
  Effect.gen(function* () {
    const terminal = yield* scripted(() => printing([]), { cols: 10, rows: 5 });
    // Two lines of ten columns each, the first ending in spaces.
    yield* terminal.print("abc       0123456789abcdefghij");
    const newest = yield* readTerminal(terminal, { lines: 1 });
    expect(newest).toEqual({ text: "abcdefghij", more: { before: 1 } });
    const older = yield* readTerminal(terminal, { lines: 1, before: 1 });
    expect(older).toEqual({ text: "0123456789", more: { before: 2 } });
    const oldest = yield* readTerminal(terminal, { lines: 1, before: 2 });
    expect(oldest).toEqual({ text: "abc       " });
    expect([oldest, older, newest].map((page) => ("text" in page ? page.text : "")).join("")).toBe(
      "abc       0123456789abcdefghij",
    );
  }),
);

/** What a shell prints as it runs `line`: its output, then its exit and next
 * prompt, or nothing more while it runs. */
const ran = (
  token: string,
  line: string,
  output: string,
  ended?: { exit: number; gen: number },
) => {
  const mark = markWith(token);
  const end = ended
    ? `${mark(133, `D;${ended.exit}`)}${mark(133, `A;cwd=/;gen=${ended.gen}`)}$ ${mark(133, "B")}`
    : "";
  return `${line}\r\n${mark(133, `C;cl=${escapeValue(line)}`)}${output}${end}`;
};
const rows = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, n) => `row ${from + n}\r\n`).join("");

it.effect("a read names the commands run there, and finds lines in its text or one's output", () =>
  Effect.gen(function* () {
    const terminal = yield* scripted((token) =>
      printing([
        atPrompt(token),
        ran(token, "./build", rows(1, 9), { exit: 0, gen: 2 }),
        ran(token, "./deploy", "up\r\nquota exceeded\r\n", { exit: 3, gen: 3 }),
        ran(token, "./watch", "watching\r\n"),
      ]),
    );
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* until(terminal, ({ blocks }) => blocks.at(-1)?.command?.line === "./watch");
    // What runs has no number yet: only a finished command does.
    const commands = ["1: ./deploy (exit 3)", "2: ./build"];
    expect(yield* readTerminal(terminal, { lines: 1 })).toMatchObject({ commands });
    // A page up names them no more.
    expect(yield* readTerminal(terminal, { lines: 1, before: 1 })).not.toHaveProperty("commands");
    expect(yield* readTerminal(terminal, { command: 1, find: "QUOTA" })).toEqual({
      command: "./deploy",
      state: "ended",
      exit: 3,
      output: "up\nquota exceeded",
    });
    const found = yield* readTerminal(terminal, { find: "watching" });
    expect(found).toEqual({ text: "up\nquota exceeded\n$ ./watch\nwatching" });
    expect(yield* readTerminal(terminal, { find: "panic" })).toMatchObject({
      text: "",
      note: expect.stringMatching(/^None of its \d+ lines holds that\.$/),
    });
  }),
);

it.effect("a full-screen program is read as it shows, and finds only there", () =>
  Effect.gen(function* () {
    const terminal = yield* scripted((token) =>
      printing([
        atPrompt(token),
        ran(token, "less due.txt", "\x1b[?1049h\x1b[HTotal due 8,412.60"),
      ]),
    );
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* until(terminal, ({ blocks }) => blocks.at(-1)?.command !== undefined);
    expect(yield* readTerminal(terminal, {})).toEqual({ text: "Total due 8,412.60" });
    expect(yield* readTerminal(terminal, { find: "total" })).toEqual({
      text: "Total due 8,412.60",
    });
    expect(yield* readTerminal(terminal, { find: "less" })).toMatchObject({ text: "" });
  }),
);

it.effect("a command whose start scrolled away says so, running or ended", () =>
  Effect.gen(function* () {
    const terminal = yield* scripted(
      (token) =>
        printing([atPrompt(token), ran(token, "./long", rows(1, 500), { exit: 0, gen: 2 })]),
      { scrollback: 100 },
    );
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* until(terminal, ({ blocks }) => blocks.at(-2)?.end !== undefined);
    const gone = "Its start scrolled out of the terminal's history.";
    const read = yield* readTerminal(terminal, { command: 1 });
    expect(read).toMatchObject({ state: "ended", exit: 0, note: gone });
    expect("output" in read && read.output?.endsWith("row 499\nrow 500")).toBe(true);
    expect(yield* readTerminal(terminal, { command: 1, find: "row 3\n" })).toMatchObject({
      output: "",
      note: expect.stringContaining(gone),
    });
  }),
);

it.effect("a pasted script longer than an answer is read by its start", () =>
  Effect.gen(function* () {
    const script = `cat <<'E'${"x".repeat(60_000)}`;
    const terminal = yield* scripted((token) => {
      const mark = markWith(token);
      return printing([
        `${mark(6973, "hello;shell=zsh;dispatch=1")}${mark(133, "A;cwd=/;gen=1")}$ ${mark(133, "B")}`,
        mark(133, `C;cl=${escapeValue(script)}`),
        `done\r\n${mark(133, "D;0")}${mark(133, "A;cwd=/;gen=2")}$ ${mark(133, "B")}`,
      ]);
    });
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* until(terminal, ({ blocks }) => blocks[0]?.end !== undefined);
    expect(yield* readTerminal(terminal, { command: 1 })).toEqual({
      command: `${script.slice(0, 2_000)}… (58009 characters more)`,
      state: "ended",
      exit: 0,
      output: "done",
    });
  }),
);
