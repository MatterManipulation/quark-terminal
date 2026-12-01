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
import type { Feed } from "../src/model.js";
import { FEED_PACE_MS } from "../src/panes.js";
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

it.effect("a feed says how far the stream has gone, the newest a frame apart at most", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    const { heard } = yield* feeding(terminal);
    expect(yield* Queue.take(heard)).toEqual({ seq: 0, owner: null });
    // A burst of output within one frame: one change, the newest.
    yield* terminal.print("a");
    yield* terminal.print("b");
    yield* terminal.print("c");
    yield* TestClock.adjust(FEED_PACE_MS - 1);
    expect(yield* Queue.size(heard)).toBe(0);
    yield* TestClock.adjust(1);
    expect(yield* Queue.take(heard)).toEqual({ seq: 3, owner: null });
    yield* TestClock.adjust(FEED_PACE_MS * 4);
    expect(yield* Queue.size(heard)).toBe(0);
  }),
);

it.effect("another pane sizes a terminal only once no pane does, as its feed says", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    const feed = yield* feeding(terminal);
    yield* Queue.take(feed.heard);
    expect(yield* terminal.resize("pane-one", 90, 20)).toBe(true);
    yield* TestClock.adjust(FEED_PACE_MS);
    expect(yield* Queue.take(feed.heard)).toEqual({ seq: 1, owner: "pane-one" });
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
