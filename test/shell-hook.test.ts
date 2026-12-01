// Run's wait for a new terminal's first prompt, on the test's clock over a
// scripted program: what it completes with, and how it refuses when the shell
// ends or is closed first, or couldn't start; what the block says of a
// dispatch; and Run over Terminal's registry: the shell it checks, and its one
// deadline. Run itself, on a real shell in the built
// quark, is in quark.test.ts.

import { describe, expect, it } from "@effect/vitest";
import type { ShellRefused } from "@matter/sdk/backend";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { NOT_RUN_REASONS } from "../src/dispatch.js";
import { firstPrompt, notRun, READY_MS, runCode, standing } from "../src/shell-hook.js";
import { initial } from "../src/state.js";
import { until } from "./fixtures.js";
import { held, registryOn, staying } from "./registry-on.js";
import { markWith, printing, scripted } from "./scripted.js";

/** A terminal started on a program that prints what the test gives it, as
 * its marks would, with the token they are trusted by. */
const told = Effect.gen(function* () {
  const chunks = yield* Queue.unbounded<string>();
  const token = yield* Deferred.make<string>();
  const terminal = yield* scripted((given) =>
    Stream.concat(Stream.fromEffectDrain(Deferred.succeed(token, given)), Stream.fromQueue(chunks)),
  );
  yield* terminal.restart("/bin/zsh", "/", "");
  const mark = markWith(yield* Deferred.await(token));
  const print = (text: string) => Queue.offer(chunks, text);
  return { terminal, mark, print };
});

/** What the wait ended with: its binding, or the block's words. */
const ending = <A>(fiber: Fiber.Fiber<A, ShellRefused>) =>
  Fiber.join(fiber).pipe(Effect.catch((refused) => Effect.succeed(refused.description)));

it.effect("the wait ends at the first prompt that takes input, with that prompt's binding", () =>
  Effect.gen(function* () {
    const { terminal, mark, print } = yield* told;
    const waiting = yield* Effect.forkChild(firstPrompt(terminal), { startImmediately: true });
    // A prompt drawn that takes no input yet: nothing can run from it.
    yield* print(`${mark(6973, "hello;shell=zsh;dispatch=1")}${mark(133, "A;cwd=/chat;gen=3")}`);
    yield* until(
      terminal,
      ({ life }) => life.state === "live" && life.shell.phase.phase === "prompt",
    );
    yield* print(`${mark(133, "A;cwd=/chat;gen=4")}$ ${mark(133, "B")}`);
    expect(yield* ending(waiting)).toEqual({ start: 1, generation: 4, cwd: "/chat" });
  }),
);

it.effect("a shell that ends before its first prompt refuses: the code didn't run", () =>
  Effect.gen(function* () {
    const terminal = yield* scripted(() => Stream.empty);
    yield* terminal.restart("/bin/zsh", "/", "");
    expect(yield* ending(yield* Effect.forkChild(firstPrompt(terminal)))).toBe(
      "The terminal's shell ended before the code could run.",
    );
  }),
);

it.effect("a terminal closed while the wait waits refuses as ended", () =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const terminal = yield* scripted(() => printing([])).pipe(Scope.provide(scope));
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* until(terminal, ({ life }) => life.state === "live");
    const waiting = yield* Effect.forkChild(firstPrompt(terminal));
    yield* Scope.close(scope, Exit.void);
    expect(yield* ending(waiting)).toBe("The terminal's shell ended before the code could run.");
  }),
);

describe("where a shell stands", () => {
  it("starting, it hasn't reached a prompt yet", () => {
    expect(standing(initial("/bin/zsh", { state: "starting" }))).toBeUndefined();
  });

  it("one that ended, or was closed, won't reach one: the code didn't run", () => {
    for (const how of ["Ended", "Closed"])
      expect(standing(initial("/bin/zsh", { state: "ended", how }))).toMatchObject({
        description: "The terminal's shell ended before the code could run.",
      });
  });

  it("one that couldn't start says why in its own words", () => {
    const failed = initial("/bin/zsh", {
      state: "failed",
      problem: { message: "Matter couldn't start a terminal." },
    });
    expect(standing(failed)).toMatchObject({ description: "Matter couldn't start a terminal." });
  });
});

it("the block says the code didn't run only when nothing was sent, and unknown stays unknown", () => {
  for (const why of NOT_RUN_REASONS)
    expect(notRun({ kind: "refused", why })?.description, why).toMatch(/didn't run|could run/);
  expect(notRun({ kind: "unknown" })?.description).toBe(
    "The terminal didn't say whether the code ran.",
  );
  expect(notRun({ kind: "started", completion: Effect.never })).toBeUndefined();
});

// —— Run over Terminal's registry ——

it.effect("Run's terminal starts the very shell Run checked, whatever is chosen after", () =>
  Effect.gen(function* () {
    // The person chooses sh right after zsh is first read.
    const reads = yield* Ref.make(0);
    const shell = Ref.modify(reads, (n) => [n === 0 ? "/bin/zsh" : "/bin/sh", n + 1] as const);
    const { terminals, home, list } = yield* registryOn(staying, undefined, shell);
    yield* Effect.forkChild(
      runCode({ home, terminals, show: () => Effect.void })({ code: "pwd", folder: "/" }),
    );
    const opened = yield* list.changes.pipe(
      Stream.filter(({ terminals }) => terminals.length > 0),
      Stream.runHead,
    );
    const shells = Option.map(opened, ({ terminals }) => terminals.map((each) => each.shell));
    expect(Option.getOrUndefined(shells)).toEqual(["/bin/zsh"]);
  }),
);

it.effect("a window slow to show counts against Run's one deadline, taken at its start", () =>
  Effect.gen(function* () {
    // A shell that never reaches a prompt, and a window that takes 11 s.
    const { terminals, home } = yield* registryOn(() => printing([]));
    const showing = yield* Deferred.make<void>();
    const show = () => Effect.andThen(Deferred.succeed(showing, undefined), Effect.sleep(11_000));
    const run = yield* Effect.forkChild(
      runCode({ home, terminals, show })({ code: "pwd", folder: "/" }),
    );
    yield* Deferred.await(showing);
    yield* TestClock.adjust(READY_MS - 1);
    expect(run.pollUnsafe()).toBeUndefined();
    yield* TestClock.adjust(1);
    expect(run.pollUnsafe()).toBeDefined();
    expect(yield* ending(run)).toBe(
      "The terminal's shell wasn't ready in time, so the code didn't run.",
    );
  }),
);

it.effect(
  "a slow write of the list counts against Run's deadline, and its terminal still opens",
  () =>
    Effect.gen(function* () {
      const { terminals, home, list, beforeWrite } = yield* registryOn(() => printing([]));
      const writing = yield* held;
      yield* Ref.set(beforeWrite, writing.pass);
      const run = yield* Effect.forkChild(
        runCode({ home, terminals, show: () => Effect.void })({ code: "pwd", folder: "/" }),
      );
      yield* writing.reached;
      yield* TestClock.adjust(READY_MS);
      // Read before the write is let go: a test that fails holding it can't end.
      const answeredInTime = run.pollUnsafe() !== undefined;
      yield* writing.open;
      expect(answeredInTime).toBe(true);
      expect(yield* ending(run)).toBe(
        "The terminal's shell wasn't ready in time, so the code didn't run.",
      );
      // The opening finishes behind it, and its terminal stays for the person.
      const listed = yield* list.changes.pipe(
        Stream.filter(({ terminals }) => terminals.length === 1),
        Stream.runHead,
      );
      expect(Option.isSome(listed)).toBe(true);
    }),
);
