// What one terminal is made of. Each part of its life (its shell's run, its
// panes, a dispatch) is a function of these, so none holds state of its own.

import type { Processes } from "@matter/sdk/backend";
import type * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import type * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Log } from "./log.js";
import type { Settings } from "./model.js";
import type { Launch } from "./shells.js";
import type { State } from "./state.js";
import type { Twin } from "./twin.js";

/** What a terminal needs of Terminal as a whole. */
export interface TerminalContext {
  /** Where each terminal's shell keeps its private folder. */
  readonly runs: string;
  /** How a shell starts with its integration, its private folder at `dir`. */
  readonly launch: (program: string, dir: string) => Launch;
  readonly settings: Effect.Effect<Settings>;
  /** A long command ended while no pane showed the terminal. */
  readonly endedUnseen: (command: string, exit: number) => Effect.Effect<void>;
}

export interface Parts {
  readonly id: string;
  readonly context: TerminalContext;
  readonly processes: (typeof Processes)["Service"];
  /** The scope it lives in; each shell it runs lives in a scope under it. */
  readonly scope: Scope.Scope;
  readonly twin: Twin;
  /** Everything of it others watch. */
  readonly state: SubscriptionRef.SubscriptionRef<State>;
  readonly log: SubscriptionRef.SubscriptionRef<Log>;
  /** The pane that sizes it, until its feed is let go or its shell ends. */
  readonly owner: SubscriptionRef.SubscriptionRef<string | undefined>;
  /** How many feeds of it are open: one a run's readers share, two only
   * while one is being let go as the next opens. It is shown while any is. */
  readonly feeds: Ref.Ref<number>;
  /** One at a time on the twin, in the order asked. */
  readonly serial: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  /** The shell takes one write at a time, in the order made. */
  readonly writing: Semaphore.Semaphore;
  /** One dispatch at a time: no payload replaces another. */
  readonly sending: Semaphore.Semaphore;
  /** Done once a pane has sized it. */
  readonly sized: Deferred.Deferred<void>;
}

/** Changes a terminal's state, telling its watchers only when it did change. */
export const change = ({ state }: Parts, to: (state: State) => State) =>
  SubscriptionRef.updateSome(state, (was) => {
    const next = to(was);
    return next === was ? Option.none() : Option.some(next);
  });

/** Its running shell, when it has one. */
export const liveOf = ({ state }: Parts) =>
  Effect.map(SubscriptionRef.get(state), ({ life }) => (life.state === "live" ? life : undefined));
