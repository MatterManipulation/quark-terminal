// A terminal's panes: what one is answered as it catches up, its feed while a
// pane shows it, and which pane sizes it. No shell runs: time is the test's.

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { CARRIED_CHARS } from "../src/log.js";
import type { Feed } from "../src/model.js";
import { FEED_PACE_MS, PAUSE_MS } from "../src/panes.js";
import { atInput, idle, until } from "./fixtures.js";
import { atPrompt, printing, scripted } from "./scripted.js";

/** A feed of `terminal` open, as Matter keeps one while a pane reads it:
 * what its work publishes, and how to let it go. */
const feeding = (terminal: Effect.Success<ReturnType<typeof idle>>) =>
  Effect.gen(function* () {
    const heard = yield* Queue.unbounded<Feed>();
    const scope = yield* Scope.make();
    yield* Scope.provide(terminal.feedOpen, scope);
    const work = yield* Effect.forkChild(
      terminal.feeding((feed) => Queue.offer(heard, feed)),
      {
        startImmediately: true,
      },
    );
    return { heard, letGo: Effect.andThen(Fiber.interrupt(work), Scope.close(scope, Exit.void)) };
  });

it.effect("a pane's first pull is the whole screen, and the next the steps since, at once", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    yield* terminal.print("before\r\n");
    const first = yield* terminal.pull(undefined);
    expect(first).toMatchObject({ kind: "snapshot", seq: 1, cols: 100, rows: 30 });
    // Nothing new: answered with no steps, never held open.
    expect(yield* terminal.pull(1)).toEqual({ kind: "steps", steps: [] });
    yield* terminal.print("after");
    expect(yield* terminal.pull(1)).toEqual({
      kind: "steps",
      steps: [{ kind: "printed", seq: 2, data: "after", marks: [], blocks: [] }],
    });
  }),
);

it.effect("a pane asking past what the log holds starts again from the whole screen", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    yield* terminal.print("kept");
    expect((yield* terminal.pull(7)).kind).toBe("snapshot");
  }),
);

it.effect("a snapshot taken partway through a sequence ends with that sequence's start", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    yield* terminal.print("text\x1b]133;mt=");
    const snapshot = yield* terminal.pull(undefined);
    expect(snapshot.kind === "snapshot" && snapshot.data?.endsWith("\x1b]133;mt=")).toBe(true);
  }),
);

it.effect("a terminal is shown while a feed of it is open, and not once the last is let go", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    expect(yield* terminal.shown).toBe(false);
    const one = yield* feeding(terminal);
    // Two only while one is let go as the next opens.
    const two = yield* feeding(terminal);
    expect(yield* terminal.shown).toBe(true);
    yield* one.letGo;
    expect(yield* terminal.shown).toBe(true);
    yield* two.letGo;
    expect(yield* terminal.shown).toBe(false);
  }),
);

it.effect("a pane that shows a terminal has seen what finished there", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    yield* SubscriptionRef.update(terminal.state, (was) => ({ ...was, unseen: true }));
    yield* feeding(terminal);
    expect((yield* SubscriptionRef.get(terminal.state)).unseen).toBe(false);
  }),
);

const printed = (seq: number, data: string) => ({
  kind: "printed",
  seq,
  data,
  marks: [],
  blocks: [],
});

it.effect("a feed says how far the stream has gone, the newest a frame apart at most", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    const { heard } = yield* feeding(terminal);
    expect(yield* Queue.take(heard)).toEqual({ seq: 0, owner: null, steps: [] });
    // A burst of output within one frame: one change, with every step of it.
    yield* terminal.print("a");
    yield* terminal.print("b");
    yield* terminal.print("c");
    yield* TestClock.adjust(FEED_PACE_MS - 1);
    expect(yield* Queue.size(heard)).toBe(0);
    yield* TestClock.adjust(1);
    expect(yield* Queue.take(heard)).toEqual({
      seq: 3,
      owner: null,
      steps: [printed(1, "a"), printed(2, "b"), printed(3, "c")],
    });
    yield* TestClock.adjust(FEED_PACE_MS * 4);
    expect(yield* Queue.size(heard)).toBe(0);
  }),
);

it.effect("a feed carries the steps since the one before it, and a large one is left to pull", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    yield* terminal.print("before");
    const { heard } = yield* feeding(terminal);
    // Its first says only where the stream is: a pane that comes pulls.
    expect(yield* Queue.take(heard)).toEqual({ seq: 1, owner: null, steps: [] });
    const next = Effect.andThen(TestClock.adjust(PAUSE_MS), Queue.take(heard));
    yield* terminal.print("l");
    expect(yield* next).toEqual({ seq: 2, owner: null, steps: [printed(2, "l")] });
    yield* terminal.print("x".repeat(CARRIED_CHARS));
    expect(yield* next).toEqual({ seq: 3, owner: null, steps: [] });
    yield* terminal.print("s");
    expect(yield* next).toEqual({ seq: 4, owner: null, steps: [printed(4, "s")] });
    yield* terminal.clear;
    expect(yield* next).toEqual({ seq: 5, owner: null, steps: [{ kind: "clear", seq: 5 }] });
  }),
);

it.effect("output that runs on is carried only at its start, and again after a pause", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    const { heard } = yield* feeding(terminal);
    yield* Queue.take(heard);
    yield* TestClock.adjust(PAUSE_MS);
    const line = "x".repeat(100);
    /** How many steps the feed of one more line carries, a frame after the last. */
    const printing = Effect.gen(function* () {
      yield* terminal.print(line);
      const { steps } = yield* Queue.take(heard);
      yield* TestClock.adjust(FEED_PACE_MS);
      return steps.length;
    });
    const carrying = yield* Effect.replicateEffect(printing, 40);
    expect(carrying).toEqual([1, 1, 1, ...Array(37).fill(0)]);
    yield* TestClock.adjust(PAUSE_MS);
    expect(yield* printing).toBe(1);
  }),
);

it.effect("another pane taking the size ends no pause: what is printed next is carried", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    const { heard } = yield* feeding(terminal);
    yield* Queue.take(heard);
    yield* TestClock.adjust(PAUSE_MS);
    yield* terminal.print("x".repeat(CARRIED_CHARS));
    yield* Queue.take(heard);
    yield* TestClock.adjust(PAUSE_MS / 2);
    yield* terminal.claim("pane-two");
    expect(yield* Queue.take(heard)).toEqual({ seq: 1, owner: "pane-two", steps: [] });
    yield* TestClock.adjust(PAUSE_MS / 2);
    yield* terminal.print("l");
    expect((yield* Queue.take(heard)).steps).toHaveLength(1);
  }),
);

it.effect("another pane sizes a terminal only once no pane does, as its feed says", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    const feed = yield* feeding(terminal);
    yield* Queue.take(feed.heard);
    expect(yield* terminal.resize("pane-one", 90, 20)).toBe(true);
    yield* TestClock.adjust(FEED_PACE_MS);
    expect(yield* Queue.take(feed.heard)).toEqual({
      seq: 1,
      owner: "pane-one",
      steps: [{ kind: "resize", seq: 1, cols: 90, rows: 20 }],
    });
    expect(yield* terminal.resize("pane-two", 70, 10)).toBe(false);
    expect(terminal.twin.xterm.cols).toBe(90);
    // Nobody reads it any more: the next pane to come sizes it.
    yield* feed.letGo;
    expect(yield* terminal.resize("pane-two", 70, 10)).toBe(true);
    expect(terminal.twin.xterm.cols).toBe(70);
    expect(yield* terminal.pull(1)).toMatchObject({
      steps: [{ kind: "resize", seq: 2, cols: 70, rows: 10 }],
    });
  }),
);

it.effect("the pane the person types or clicks in sizes the terminal from then on", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    yield* feeding(terminal);
    expect(yield* terminal.resize("pane-one", 90, 20)).toBe(true);
    yield* terminal.claim("pane-two");
    expect(yield* terminal.resize("pane-one", 80, 20)).toBe(false);
    expect(yield* terminal.resize("pane-two", 70, 10)).toBe(true);
  }),
);

it.effect("the pane the person types in sizes the terminal from then on", () =>
  Effect.gen(function* () {
    const terminal = yield* scripted((token) => printing([atPrompt(token)]));
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* until(terminal, atInput);
    expect(yield* terminal.resize("pane-one", 90, 20)).toBe(true);
    yield* terminal.input("pane-two", "l");
    expect(yield* terminal.resize("pane-one", 80, 20)).toBe(false);
    expect(yield* terminal.resize("pane-two", 70, 10)).toBe(true);
  }),
);

it.effect("typing into a terminal whose shell has ended is refused", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    expect((yield* Effect.flip(terminal.input("pane-one", "ls\r")))._tag).toBe("TERMINAL_ENDED");
  }),
);
