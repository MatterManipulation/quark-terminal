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
