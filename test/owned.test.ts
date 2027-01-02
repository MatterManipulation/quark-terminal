// Work that is Terminal's own once it has begun, whoever asked for it going
// away meanwhile: a shell being started, a terminal being listed or closed, a
// screen being kept. On the test's clock, over a scripted program, with a
// store and a screens folder the test holds open at the moment that matters.

import { expect, it } from "@effect/vitest";
import { Processes } from "@matter/sdk/backend";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { CHECKPOINT_MS } from "../src/held.js";
import { DEFAULT_SETTINGS } from "../src/model.js";
import { makeTerminal } from "../src/terminal.js";
import { homeWith, until } from "./fixtures.js";
import {
  atPromptOf,
  type Hooks,
  held,
  leaving,
  processesOf,
  registryOn,
  staying,
} from "./registry-on.js";
import { atPrompt, type Script } from "./scripted.js";

/** An ended terminal whose shells run `script`. */
const terminalOn = (script: Script, hooks?: Hooks) =>
  Effect.gen(function* () {
    return yield* makeTerminal(
      "t0owned",
      {
        runs: yield* homeWith(),
        launch: (_program, dir) => ({ file: "/bin/sh", args: [], env: { MT_RUN: dir } }),
        settings: Effect.succeed(DEFAULT_SETTINGS),
        endedUnseen: () => Effect.void,
      },
      { cols: 80, rows: 10, program: "/bin/zsh", life: { state: "ended", how: "Ended" } },
    ).pipe(Effect.provideService(Processes, processesOf(script, hooks)));
  });

it.effect("a shell being started still starts when whoever asked goes away", () =>
  Effect.gen(function* () {
    const starting = yield* held;
    const acquired = yield* Deferred.make<void>();
    const terminal = yield* terminalOn(staying, {
      starting: starting.pass,
      acquired: Deferred.succeed(acquired, undefined),
    });
    const asked = yield* Effect.forkChild(terminal.restart("/bin/zsh", "/", ""));
    yield* starting.reached;
    // Its PTY is being acquired, which nothing interrupts: the asker's going
    // away can end only once it has been.
    const gone = yield* Effect.forkChild(Fiber.interrupt(asked), { startImmediately: true });
    expect((yield* SubscriptionRef.get(terminal.state)).life.state).toBe("starting");
    yield* starting.open;
    yield* Deferred.await(acquired);
    yield* Fiber.join(gone);
    // Nothing is left to wait for but the shell saying it is live.
    yield* TestClock.adjust(0);
    expect((yield* SubscriptionRef.get(terminal.state)).life.state).toBe("live");
  }),
);

it.effect("a shell whose asker goes away once its PTY is acquired still goes live", () =>
  Effect.gen(function* () {
    // The terminal's state is held once the PTY is acquired: its shell, given
    // the PTY, waits to say it is live.
    const acquiring = yield* Deferred.make<void>();
    const holding = yield* Deferred.make<void>();
    const letGo = yield* Deferred.make<void>();
    const terminal = yield* terminalOn(staying, {
      acquired: Effect.andThen(Deferred.succeed(acquiring, undefined), Deferred.await(holding)),
    });
    const asked = yield* Effect.forkChild(terminal.restart("/bin/zsh", "/", ""));
    yield* Deferred.await(acquiring);
    yield* Effect.forkChild(
      SubscriptionRef.modifyEffect(terminal.state, (state) =>
        Effect.andThen(Deferred.succeed(holding, undefined), Deferred.await(letGo)).pipe(
          Effect.as([undefined, state] as const),
        ),
      ),
      { startImmediately: true },
    );
    yield* Fiber.interrupt(asked);
    yield* Deferred.succeed(letGo, undefined);
    yield* TestClock.adjust(0);
    expect((yield* SubscriptionRef.get(terminal.state)).life.state).toBe("live");
  }),
);

it.effect("a shell has ended only once its PTY and folder are released", () =>
  Effect.gen(function* () {
    const releasing = yield* held;
    const terminal = yield* terminalOn(leaving, { released: releasing.pass });
    yield* terminal.restart("/bin/zsh", "/", "");
    yield* releasing.reached;
    // Start again does nothing yet: nothing of this shell is in the next one's way.
    const releasingIn = (yield* SubscriptionRef.get(terminal.state)).life.state;
    yield* releasing.open;
    expect(releasingIn).toBe("live");
    const { life } = yield* until(terminal, (state) => state.life.state !== "live");
    expect(life).toEqual({ state: "ended", how: "Ended" });
  }),
);

it.effect(
  "a fault in reading a shell leaves its terminal saying it stopped, never running on",
  () =>
    Effect.gen(function* () {
      const terminal = yield* terminalOn((token) =>
        Stream.concat(Stream.make(atPrompt(token)), Stream.die(new Error("The test's fault"))),
      );
      yield* terminal.restart("/bin/zsh", "/", "");
      const { life, runs } = yield* until(terminal, (state) => state.life.state === "failed");
      expect(life).toMatchObject({ problem: { message: "This terminal stopped working." } });
      expect(runs.size).toBe(0);
      // Started again, a shell runs in it once more.
      yield* terminal.restart("/bin/zsh", "/", "");
      yield* until(terminal, (state) => state.life.state === "failed" && state.numbered === 2);
    }),
);

it.effect("a terminal listed is held and shown, though whoever opened it went away", () =>
  Effect.gen(function* () {
    const { terminals, home, list, view, beforeWrite } = yield* registryOn(staying);
    const writing = yield* held;
    yield* Ref.set(beforeWrite, writing.pass);
    const opening = yield* Effect.forkChild(terminals.create(home), { startImmediately: true });
    yield* writing.reached;
    // Asked to stop before the write is let go: only finishing what it began
    // leaves the terminal held. Its asker is gone at once; the opening is
    // Terminal's, and goes on until its terminal is shown.
    yield* Fiber.interrupt(opening);
    yield* writing.open;
    yield* view.changes.pipe(
      Stream.filter(({ terminals: shown }) => shown.length > 0),
      Stream.runHead,
    );
    const [saved] = (yield* list.get).terminals;
    expect(saved).toBeDefined();
    const terminal = yield* terminals.get(saved?.id ?? "");
    expect(terminal).toBeDefined();
    expect((yield* view.get).terminals.map((each) => each.id)).toEqual([saved?.id]);
    // And its shell starts, as any opened one's does.
    if (terminal) expect((yield* atPromptOf(terminal)).life.state).toBe("live");
  }),
);

it.effect("an opening whose asker leaves before its turn opens nothing", () =>
  Effect.gen(function* () {
    const { terminals, home, list, beforeWrite } = yield* registryOn(staying);
    // Another opening has the turn, its write held.
    const writing = yield* held;
    yield* Ref.set(beforeWrite, writing.pass);
    const first = yield* Effect.forkChild(terminals.create(home), { startImmediately: true });
    yield* writing.reached;
    yield* Ref.set(beforeWrite, Effect.void);
    const asked = yield* Effect.forkChild(terminals.create(home), { startImmediately: true });
    yield* Fiber.interrupt(asked);
    yield* writing.open;
    yield* Fiber.join(first);
    // One asked for after it has its turn after the one that left.
    yield* terminals.create(home);
    expect((yield* list.get).terminals).toHaveLength(2);
  }),
);

it.effect(
  "a terminal taken off the list is ended, its screen gone, though whoever closed it went away",
  () =>
    Effect.gen(function* () {
      const released = yield* Deferred.make<void>();
      const { terminals, home, list, view, screens, beforeWrite } = yield* registryOn(staying, {
        released: Deferred.succeed(released, undefined),
      });
      const { id } = yield* terminals.create(home);
      yield* atPromptOf(yield* terminals.need(id));
      // Its shell's folder is kept first: the write held next is the close's own.
      yield* list.changes.pipe(
        Stream.filter(({ terminals: kept }) => kept[0]?.cwd === "/"),
        Stream.runHead,
      );
      const writing = yield* held;
      yield* Ref.set(beforeWrite, writing.pass);
      const closing = yield* Effect.forkChild(terminals.close(id), { startImmediately: true });
      yield* writing.reached;
      const gone = yield* Effect.forkChild(Fiber.interrupt(closing), { startImmediately: true });
      yield* writing.open;
      yield* Fiber.join(gone);
      expect((yield* list.get).terminals).toEqual([]);
      expect(yield* terminals.get(id)).toBeUndefined();
      expect(yield* Deferred.isDone(released)).toBe(true);
      expect(yield* screens.removed).toEqual([id]);
      expect((yield* view.get).terminals).toEqual([]);
    }),
);

it.effect("as Terminal stops, a terminal's last screen is kept after any keeping under way", () =>
  Effect.gen(function* () {
    const { terminals, home, screens, scope, keeping } = yield* registryOn(staying);
    const { id } = yield* terminals.create(home);
    const terminal = yield* terminals.need(id);
    yield* atPromptOf(terminal);
    // Its prompt is kept a while after it printed, and the test holds that.
    const under = yield* held;
    yield* Ref.set(keeping, under.pass);
    yield* TestClock.adjust(CHECKPOINT_MS);
    yield* under.reached;
    yield* terminal.print("printed as it was being kept");
    // The stop goes as far as it can while that keeping is held.
    const stopping = yield* Effect.forkChild(Scope.close(scope, Exit.void), {
      startImmediately: true,
    });
    // The stop asks that keeping to stop first, or keeps beside it.
    yield* screens.stoppedOrJoined;
    yield* under.open;
    yield* Fiber.join(stopping);
    expect(yield* screens.most).toBe(1);
    const kept = yield* screens.kept;
    expect(kept).toHaveLength(2);
    expect(kept[1]).toContain("printed as it was being kept");
  }),
);

it.effect("what is being kept as Terminal stops is there once", () =>
  Effect.gen(function* () {
    const { terminals, home, screens, scope, keeping } = yield* registryOn(staying);
    const { id } = yield* terminals.create(home);
    const terminal = yield* terminals.need(id);
    yield* atPromptOf(terminal);
    yield* TestClock.adjust(CHECKPOINT_MS);
    const under = yield* held;
    yield* Ref.set(keeping, under.pass);
    yield* terminal.print("added");
    yield* TestClock.adjust(CHECKPOINT_MS);
    yield* under.reached;
    const stopping = yield* Effect.forkChild(Scope.close(scope, Exit.void), {
      startImmediately: true,
    });
    yield* screens.stoppedOrJoined;
    yield* under.open;
    yield* Fiber.join(stopping);
    // Whether it was is not known: the screen is kept whole after it.
    const [first, added, last] = yield* screens.kept;
    expect(first).not.toContain("added");
    expect(added).toContain("added");
    expect(last?.split("added")).toHaveLength(2);
    expect(last).toContain("$");
  }),
);
