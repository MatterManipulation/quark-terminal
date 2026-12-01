// A dispatch the shell never takes: its outcome is unknown after
// DISPATCH_START_MS, its payload is taken back so no later key can run it,
// and the terminal is that dispatch's until then. One whose shell ends or is
// closed after its key went is unknown too, never "didn't run". And one the
// disk gets in the way of: a fault is said as a fault, never as a command that
// didn't run.
// On the test's clock, over a program that says it takes dispatches and then
// never presses on.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { DISPATCH_KEY, DISPATCH_START_MS } from "../src/sending.js";
import { atInput, promptOf, until } from "./fixtures.js";
import { atPrompt, printing, scripted } from "./scripted.js";

const binding = { start: 1, generation: 1, cwd: "/" };

it.effect(
  "a dispatch never taken settles unknown, its payload gone, the terminal its until then",
  () =>
    Effect.gen(function* () {
      const writes = yield* Queue.unbounded<string>();
      const terminal = yield* scripted((token) => printing([atPrompt(token)]), {
        wrote: (data) => Queue.offer(writes, data).pipe(Effect.asVoid),
      });
      yield* terminal.restart("/bin/zsh", "/", "");
      const { life } = yield* until(terminal, atInput);
      if (life.state !== "live") throw new Error("Not live");
      const payload = join(life.io.dir, "run");

      const first = yield* Effect.forkChild(terminal.dispatch("p-1", "echo first", binding));
      // The payload is in place before its key reaches the shell.
      expect(yield* Queue.take(writes)).toBe(DISPATCH_KEY);
      expect(readFileSync(payload, "utf8")).toContain("echo first");

      yield* TestClock.adjust(DISPATCH_START_MS - 1);
      expect(first.pollUnsafe()).toBeUndefined();
      // Until its outcome is known, no other payload may replace it.
      expect(yield* terminal.dispatch("p-2", "echo second", binding)).toEqual({
        kind: "refused",
        why: "sending",
      });
      expect(readFileSync(payload, "utf8")).toContain("echo first");

      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(first)).toEqual({ kind: "unknown" });
      expect(existsSync(payload)).toBe(false);
      expect((yield* SubscriptionRef.get(terminal.state)).runs.get("p-1")).toEqual({
        state: "finished",
        outcome: { kind: "unknown" },
      });

      // The next dispatch's payload is its own: the first's cleanup is over.
      yield* Effect.forkChild(terminal.dispatch("p-3", "echo third", binding));
      expect(yield* Queue.take(writes)).toBe(DISPATCH_KEY);
      expect(readFileSync(payload, "utf8")).toContain("echo third");
    }),
);

it.effect("a payload that can't be written is a fault, and nothing is kept as sent", () =>
  Effect.gen(function* () {
    const terminal = yield* scripted((token) => printing([atPrompt(token)]));
    yield* terminal.restart("/bin/zsh", "/", "");
    const { life } = yield* until(terminal, atInput);
    if (life.state !== "live") throw new Error("Not live");
    rmSync(life.io.dir, { recursive: true });

    const exit = yield* Effect.exit(terminal.dispatch("p-1", "echo first", binding));
    // Its shell still runs: this is no terminal that ended before the command ran.
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    const state = yield* SubscriptionRef.get(terminal.state);
    expect(state.runs.has("p-1")).toBe(false);
    expect(state.life.state).toBe("live");
  }),
);

it.effect("a payload that can't be taken back still settles its run as unknown", () =>
  Effect.gen(function* () {
    const writes = yield* Queue.unbounded<string>();
    const terminal = yield* scripted((token) => printing([atPrompt(token)]), {
      wrote: (data) => Queue.offer(writes, data).pipe(Effect.asVoid),
    });
    yield* terminal.restart("/bin/zsh", "/", "");
    const { life } = yield* until(terminal, atInput);
    if (life.state !== "live") throw new Error("Not live");
    const payload = join(life.io.dir, "run");

    const sent = yield* Effect.forkChild(terminal.dispatch("p-1", "echo first", binding));
    expect(yield* Queue.take(writes)).toBe(DISPATCH_KEY);
    // In the payload's place, something removing a file can't remove.
    rmSync(payload);
    mkdirSync(payload);
    writeFileSync(join(payload, "kept"), "");

    yield* TestClock.adjust(DISPATCH_START_MS);
    expect(yield* Fiber.join(sent)).toEqual({ kind: "unknown" });
    expect((yield* SubscriptionRef.get(terminal.state)).runs.get("p-1")).toEqual({
      state: "finished",
      outcome: { kind: "unknown" },
    });
  }),
);

it.effect("a dispatch whose caller goes away is the terminal's to settle", () =>
  Effect.gen(function* () {
    const writes = yield* Queue.unbounded<string>();
    const terminal = yield* scripted((token) => printing([atPrompt(token)]), {
      wrote: (data) => Queue.offer(writes, data).pipe(Effect.asVoid),
    });
    yield* terminal.restart("/bin/zsh", "/", "");
    const { life } = yield* until(terminal, atInput);
    if (life.state !== "live") throw new Error("Not live");
    const payload = join(life.io.dir, "run");

    const sent = yield* Effect.forkChild(terminal.dispatch("p-1", "echo first", binding));
    expect(yield* Queue.take(writes)).toBe(DISPATCH_KEY);
    yield* Fiber.interrupt(sent);
    // It is still being sent: another dispatch is refused, where one let in
    // would write its own key.
    expect(
      yield* Effect.raceFirst(terminal.dispatch("p-2", "echo second", binding), Queue.take(writes)),
    ).toEqual({ kind: "refused", why: "sending" });

    yield* TestClock.adjust(DISPATCH_START_MS);
    const { runs } = yield* until(terminal, (state) => state.runs.get("p-1")?.state === "finished");
    expect(runs.get("p-1")).toEqual({ state: "finished", outcome: { kind: "unknown" } });
    expect(existsSync(payload)).toBe(false);
  }),
);

/** A shell at its prompt that hears the dispatch key, and `then`. */
const keyed = Effect.gen(function* () {
  const heard = yield* Deferred.make<void>();
  const wrote = (data: string) =>
    data === DISPATCH_KEY ? Deferred.succeed(heard, undefined).pipe(Effect.asVoid) : Effect.void;
  return { heard: Deferred.await(heard), wrote };
});

it.effect("a dispatch whose shell ends once its key went may have run: unknown", () =>
  Effect.gen(function* () {
    const key = yield* keyed;
    // It takes the key, says nothing, and ends.
    const terminal = yield* scripted(
      (token) => Stream.concat(Stream.make(atPrompt(token)), Stream.fromEffectDrain(key.heard)),
      { wrote: key.wrote },
    );
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* until(terminal, atInput);
    expect(yield* terminal.dispatch("p-1", "touch made", binding)).toEqual({ kind: "unknown" });
    expect((yield* SubscriptionRef.get(terminal.state)).runs.get("p-1")).toEqual({
      state: "finished",
      outcome: { kind: "unknown" },
    });
  }),
);

it.effect("a dispatch whose terminal is closed once its key went may have run: unknown", () =>
  Effect.gen(function* () {
    const key = yield* keyed;
    const scope = yield* Scope.make();
    const terminal = yield* scripted((token) => printing([atPrompt(token)]), {
      wrote: key.wrote,
    }).pipe(Scope.provide(scope));
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* until(terminal, atInput);
    const sent = yield* Effect.forkChild(terminal.dispatch("p-1", "touch made", binding));
    yield* key.heard;
    yield* Scope.close(scope, Exit.void);
    expect(yield* Fiber.join(sent)).toEqual({ kind: "unknown" });
  }),
);

it.effect(
  "a prompt of a shell that was started again is another prompt, however it is numbered",
  () =>
    Effect.gen(function* () {
      const writes = yield* Queue.unbounded<string>();
      const endFirst = yield* Deferred.make<void>();
      // Each shell's integration numbers its prompts from 1, in the same folder.
      const terminal = yield* scripted(
        (token, run) =>
          run === 1
            ? Stream.concat(
                Stream.make(atPrompt(token)),
                Stream.fromEffectDrain(Deferred.await(endFirst)),
              )
            : printing([atPrompt(token)]),
        { wrote: (data) => Queue.offer(writes, data).pipe(Effect.asVoid) },
      );
      yield* terminal.restart("/bin/zsh", "/", "");
      yield* until(terminal, atInput);
      const seen = yield* promptOf(terminal);
      yield* Deferred.succeed(endFirst, undefined);
      yield* until(terminal, ({ life }) => life.state === "ended");
      yield* terminal.restart("/bin/bash", "/", "");
      yield* until(terminal, atInput);
      yield* Queue.clear(writes);
      // Refused before anything reaches the new shell, where one let through writes its key.
      expect(
        yield* Effect.raceFirst(terminal.dispatch("p-1", "rm -rf build", seen), Queue.take(writes)),
      ).toEqual({ kind: "refused", why: "another-prompt" });
    }),
);
