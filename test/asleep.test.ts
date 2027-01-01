// The terminals an earlier run left: listed as Terminal starts, and each one's
// last screen read only as someone first needs it, once, whole, whoever asked
// going away or the terminal closing meanwhile.

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { CHECKPOINT_MS, ENDED_KEPT } from "../src/held.js";
import type { Saved } from "../src/stored.js";
import { textOf } from "./fixtures.js";
import { held, registryOn, staying } from "./registry-on.js";

const savedOnes = (count: number): Saved[] =>
  Array.from({ length: count }, (_, n) => ({
    id: `tleft${n}`,
    name: `Left ${n}`,
    named: true,
    cwd: "/",
    shell: "/bin/bash",
    cols: 80,
    rows: 24,
  }));

/** More than the twin parses in one go: found early, it lacks its end. */
const SCREEN = `${"a line of its last screen\r\n".repeat(20_000)}the end`;

/** The registry over `count` terminals left, saying whose screens were read,
 * `before` each read done first. */
const leftOn = (count: number, before: Effect.Effect<unknown> = Effect.void) =>
  Effect.gen(function* () {
    const read = yield* Ref.make<readonly string[]>([]);
    const registry = yield* registryOn(staying, {}, undefined, undefined, {
      terminals: savedOnes(count),
      read: (id) =>
        Ref.update(read, (was) => [...was, id]).pipe(
          Effect.andThen(before),
          Effect.as({ kind: "screen", data: SCREEN }),
        ),
    });
    return { ...registry, read: Ref.get(read) };
  });

it.effect("listing, renaming, closing and clearing the terminals left reads no screen", () =>
  Effect.gen(function* () {
    const { terminals, list, view, screens, read } = yield* leftOn(ENDED_KEPT + 1);
    // The oldest opened is past the bound.
    expect(yield* screens.removed).toEqual(["tleft0"]);
    yield* terminals.rename("tleft1", "api");
    yield* terminals.close("tleft2");
    const rows = (yield* view.get).terminals;
    expect(rows).toHaveLength(ENDED_KEPT - 1);
    expect(rows[0]).toEqual({
      id: "tleft1",
      name: "api",
      cwd: "/",
      shell: "/bin/bash",
      status: { state: "ended", how: "Ended when Terminal stopped" },
      integrated: false,
      failed: false,
      unseen: false,
      screenTooLarge: false,
    });
    yield* terminals.clearEnded;
    expect((yield* list.get).terminals).toEqual([]);
    expect((yield* view.get).terminals).toEqual([]);
    expect(yield* read).toEqual([]);
  }),
);

it.effect("one needed by several at once is read once, and none finds it without its screen", () =>
  Effect.gen(function* () {
    const reading = yield* held;
    const { terminals, list, view, screens, read } = yield* leftOn(2, reading.pass);
    const before = { list: yield* list.get, view: yield* view.get };
    const first = yield* Effect.forkChild(terminals.need("tleft0"), { startImmediately: true });
    yield* reading.reached;
    // Whoever asked first goes away; the next still finds it.
    const gone = yield* Effect.forkChild(Fiber.interrupt(first), { startImmediately: true });
    yield* reading.open;
    // By now its screen is being drawn.
    yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
    const terminal = yield* terminals.need("tleft0");
    expect(textOf(terminal, 1)).toBe("the end");
    yield* Fiber.join(gone);
    expect(yield* terminals.need("tleft0")).toBe(terminal);
    expect(yield* read).toEqual(["tleft0"]);
    // Read, it is as it was: nothing is kept again, nothing listed anew.
    yield* TestClock.adjust(CHECKPOINT_MS);
    expect(yield* screens.kept).toEqual([]);
    expect({ list: yield* list.get, view: yield* view.get }).toEqual(before);
  }),
);

it.effect("one closed as its screen is read is gone, never left held", () =>
  Effect.gen(function* () {
    const reading = yield* held;
    const { terminals, view } = yield* leftOn(1, reading.pass);
    const needed = yield* Effect.forkChild(terminals.need("tleft0"), { startImmediately: true });
    yield* reading.reached;
    const closing = yield* Effect.forkChild(terminals.close("tleft0"), { startImmediately: true });
    yield* reading.open;
    const terminal = yield* Fiber.join(needed);
    yield* Fiber.join(closing);
    expect((yield* SubscriptionRef.get(terminal.state)).life).toEqual({
      state: "ended",
      how: "Closed",
    });
    expect(yield* terminals.get("tleft0")).toBeUndefined();
    expect((yield* view.get).terminals).toEqual([]);
  }),
);

it.effect("one read as Terminal stops is never held, and its last screen stays as it was", () =>
  Effect.gen(function* () {
    const reading = yield* held;
    const { terminals, screens, scope } = yield* leftOn(1, reading.pass);
    const needed = yield* Effect.forkChild(terminals.need("tleft0"), { startImmediately: true });
    yield* reading.reached;
    yield* Scope.close(scope, Exit.void);
    yield* reading.open;
    const found = yield* Fiber.await(needed);
    expect(Exit.isFailure(found)).toBe(true);
    expect(yield* screens.kept).toEqual([]);
  }),
);
