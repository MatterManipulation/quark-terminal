// Terminal's registry for tests, over a scripted program on the test's clock,
// with a store and a screens folder in memory and the moments a test may hold
// open: a PTY being acquired or released, a write of the list, a screen being
// kept.

import { Person, Processes } from "@matter/sdk/backend";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { TerminalsContext } from "../src/held.js";
import { DEFAULT_SETTINGS, type TerminalsView } from "../src/model.js";
import type { Screens } from "../src/screens.js";
import type { List } from "../src/stored.js";
import type { Terminal } from "../src/terminal.js";
import { makeTerminals } from "../src/terminals.js";
import { atInput, homeWith, until } from "./fixtures.js";
import { atPrompt, printing, type Script, scriptedProcesses } from "./scripted.js";

/** A moment the test holds open: `reached` is done as work arrives at it, and
 * the work goes on once `open` is. */
export const held = Effect.gen(function* () {
  const reached = yield* Deferred.make<void>();
  const open = yield* Deferred.make<void>();
  const pass = Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(open));
  return { reached: Deferred.await(reached), open: Deferred.succeed(open, undefined), pass };
});

export interface Hooks {
  /** Before a PTY is made. */
  readonly starting?: Effect.Effect<unknown>;
  /** Once it is made, before it is handed to Terminal. */
  readonly acquired?: Effect.Effect<unknown>;
  /** As a PTY is released. */
  readonly released?: Effect.Effect<unknown>;
}

/** Matter's processes running `script`, each PTY acquired and released as
 * Matter's are, the test in between when it says. */
export const processesOf = (script: Script, hooks: Hooks = {}): (typeof Processes)["Service"] => {
  const scripted = scriptedProcesses(script);
  return {
    ...scripted,
    pty: (...asked) =>
      Effect.acquireRelease(
        Effect.andThen(hooks.starting ?? Effect.void, scripted.pty(...asked)).pipe(
          Effect.tap(() => hooks.acquired ?? Effect.void),
        ),
        () => Effect.asVoid(hooks.released ?? Effect.void),
      ),
  };
};

/** A shell at its prompt, which stays. */
export const staying: Script = (token) => printing([atPrompt(token)]);
/** A shell that says it is at its prompt, and ends. */
export const leaving: Script = (token) => Stream.make(atPrompt(token));

/** A store in memory, written as Matter writes one: whole, whoever asked
 * going away or not. `before` each write, the test may hold it. */
export const storeOf = <A extends object>(initial: A, before: Ref.Ref<Effect.Effect<unknown>>) =>
  Effect.gen(function* () {
    const value = yield* SubscriptionRef.make(initial);
    const write = (to: (was: A) => A) =>
      Effect.flatten(Ref.get(before)).pipe(
        Effect.andThen(SubscriptionRef.update(value, to)),
        Effect.uninterruptible,
      );
    return {
      get: SubscriptionRef.get(value),
      set: (next: A) => write(() => next),
      change: (change: (draft: A) => void) =>
        write((was) => {
          const draft = structuredClone(was);
          change(draft);
          return draft;
        }),
      changes: SubscriptionRef.changes(value),
    };
  });

/** A screens folder that keeps nothing, reads as `read` says, and counts who
 * writes a terminal's screen at once. `keeping` each one, the test may hold
 * it; a keeping held says when it is asked to stop, and goes on to the end of
 * its write. */
export const screensOf = (keeping: Ref.Ref<Effect.Effect<unknown>>, read: Screens["read"]) =>
  Effect.gen(function* () {
    const writing = yield* Ref.make(0);
    const most = yield* Ref.make(0);
    const kept = yield* Ref.make<readonly (string | undefined)[]>([]);
    const removed = yield* Ref.make<readonly string[]>([]);
    const stopAsked = yield* Deferred.make<void>();
    const twoAtOnce = yield* Deferred.make<void>();
    const hold = Effect.flatten(Ref.get(keeping));
    const keep = (_id: string, screen: string | undefined) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const now = yield* Ref.updateAndGet(writing, (n) => n + 1);
          yield* Ref.update(most, (n) => Math.max(n, now));
          if (now > 1) yield* Deferred.succeed(twoAtOnce, undefined);
          if (Exit.hasInterrupts(yield* Effect.exit(restore(hold)))) {
            yield* Deferred.succeed(stopAsked, undefined);
            yield* hold;
          }
          yield* Ref.update(kept, (was) => [...was, screen]);
          yield* Ref.update(writing, (n) => n - 1);
          return true;
        }),
      );
    const screens: Screens = {
      read,
      keep,
      remove: (id) => Ref.update(removed, (was) => [...was, id]),
    };
    return {
      screens,
      most: Ref.get(most),
      kept: Ref.get(kept),
      removed: Ref.get(removed),
      /** A keeping held was asked to stop, or another came while it was. */
      stoppedOrJoined: Effect.raceFirst(Deferred.await(stopAsked), Deferred.await(twoAtOnce)),
    };
  });

const EMPTY_VIEW: TerminalsView = {
  terminals: [],
  tabs: [],
  proposals: [],
  home: "/",
  shells: [],
};

/** Terminal's registry over `script`, in a scope the test closes, with the
 * moments it may hold: a write of the list, and a screen being kept. */
export const registryOn = (
  script: Script,
  hooks?: Hooks,
  /** The shell new terminals start, as Terminal's settings say. */
  shell: Effect.Effect<string> = Effect.succeed("/bin/zsh"),
  /** Where screens are kept, when not in memory. */
  kept?: Screens,
  /** The terminals an earlier run left, and how the last screen of one reads. */
  left: { readonly terminals: List["terminals"]; readonly read: Screens["read"] } = {
    terminals: [],
    read: () => Effect.succeed({ kind: "none" }),
  },
) =>
  Effect.gen(function* () {
    const home = yield* homeWith();
    const beforeWrite = yield* Ref.make<Effect.Effect<unknown>>(Effect.void);
    const keeping = yield* Ref.make<Effect.Effect<unknown>>(Effect.void);
    const list = yield* storeOf<List>(
      { format: 1, terminals: left.terminals, tabs: [] },
      beforeWrite,
    );
    const view = yield* storeOf(EMPTY_VIEW, yield* Ref.make<Effect.Effect<unknown>>(Effect.void));
    const screens = yield* screensOf(keeping, left.read);
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
    const terminals = yield* makeTerminals({
      screens: kept ?? screens.screens,
      runs: `${home}/.runs`,
      home,
      launch: (_program, dir) => ({ file: "/bin/sh", args: [], env: { MT_RUN: dir } }),
      shell,
      settings: Effect.succeed(DEFAULT_SETTINGS),
      // The fakes hold what the real ones do, without Matter behind them.
      list: list as unknown as TerminalsContext["list"],
      view: view as unknown as TerminalsContext["view"],
    }).pipe(
      Scope.provide(scope),
      Effect.provideService(Processes, processesOf(script, hooks)),
      Effect.provideService(Person, {
        notify: () => Effect.void,
        confirm: () => Effect.die("Terminal's registry asks the person nothing."),
        ask: () => Effect.die("Terminal's registry asks the person nothing."),
        pick: () => Effect.die("Terminal's registry asks the person nothing."),
      }),
    );
    return { terminals, home, list, view, screens, scope, beforeWrite, keeping };
  });

/** A pane sizes the terminal, which starts its shell: waits for its prompt. */
export const atPromptOf = (terminal: Terminal) =>
  Effect.andThen(terminal.resize("pane-test", 80, 10), until(terminal, atInput));
