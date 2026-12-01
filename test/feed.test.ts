// A terminal's feed as Matter keeps it: a state with the terminal's id as its
// input, open from the first pane reading it to the last, shared by every
// pane of that terminal. Terminal in the test's process over a scripted
// shell, on the test's clock; each reader is a scope, its end the pane going.

import { expect, it } from "@effect/vitest";
import { Processes } from "@matter/sdk/backend";
import { startQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import definition from "../src/index.js";
import { Machine } from "../src/machine.js";
import { FEED_PACE_MS } from "../src/panes.js";
import { terminalsService } from "../src/service.js";
import { homeWith, launchIn, noPalette } from "./fixtures.js";
import { atPrompt, printing, scriptedProcesses } from "./scripted.js";

const PANE = "pane-one";
const OTHER = "pane-two";

/** Terminal, its shells at their prompt, and one terminal opened. */
const withTerminal = Effect.gen(function* () {
  const home = yield* homeWith();
  const machine = Layer.succeed(Machine, {
    home,
    login: "/bin/zsh",
    shells: [{ program: "/bin/zsh", login: true }],
    symbols: "",
    launch: launchIn(home),
  });
  const processes = Layer.succeed(
    Processes,
    scriptedProcesses((token, _run, cwd) => printing([atPrompt(token, 1, cwd)])),
  );
  const quark = yield* startQuark(definition, {
    provide: Layer.mergeAll(machine, processes, noPalette),
  });
  const { id } = yield* quark.call(terminalsService.create, {});
  return { quark, id };
});

it.effect("two panes of a terminal read one feed, and its last reader leaving lets it go", () =>
  Effect.gen(function* () {
    const { quark, id } = yield* withTerminal;
    const resize = (pane: string) =>
      quark.call(terminalsService.resize, { id, pane, cols: 90, rows: 20 });
    yield* Effect.scoped(
      Effect.gen(function* () {
        const one = yield* quark.follow(terminalsService.feed, { id });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const two = yield* quark.follow(terminalsService.feed, { id });
            expect(yield* resize(PANE)).toBe(true);
            // The feed says so within a frame.
            yield* TestClock.adjust(FEED_PACE_MS);
            // One value, which both read: pane one sizes it.
            yield* one.until(({ owner }) => owner === PANE);
            yield* two.until(({ owner }) => owner === PANE);
          }),
        );
        // One reader left; the feed it shared is still open, still sized by pane one.
        expect(yield* resize(OTHER)).toBe(false);
      }),
    );
    // The last left: a pane that comes now opens it anew once it has been let
    // go, nobody sizing it, and that pane does.
    yield* Effect.scoped(
      Effect.gen(function* () {
        const next = yield* quark.follow(terminalsService.feed, { id });
        expect((yield* next.until(() => true)).owner).toBe(null);
        expect(yield* resize(OTHER)).toBe(true);
      }),
    );
  }),
);

it.effect("a feed of a terminal that isn't there fails every reader with that", () =>
  Effect.gen(function* () {
    const { quark } = yield* withTerminal;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const one = yield* quark.follow(terminalsService.feed, { id: "t0nothere" });
        const two = yield* quark.follow(terminalsService.feed, { id: "t0nothere" });
        for (const reader of [one, two])
          expect((yield* Effect.flip(reader.until(() => true)))._tag).toBe("TERMINAL_NOT_FOUND");
      }),
    );
  }),
);

it.effect("Terminal stopping ends every feed", () =>
  Effect.gen(function* () {
    const { quark, id } = yield* withTerminal;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const feed = yield* quark.follow(terminalsService.feed, { id });
        yield* feed.until(() => true);
        yield* quark.stop;
        expect((yield* Effect.flip(feed.until(() => false)))._tag).toBe("QUARK_NOT_RUNNING");
      }),
    );
  }),
);
