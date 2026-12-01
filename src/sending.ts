// A dispatch: the person's approved command put to the shell as one payload
// its integration takes, from the very prompt it was approved at; the shell
// checks that prompt, its folder and an empty line again as it takes it. Keys
// typed meanwhile reach the shell in their order: before the payload's key
// they make the line not empty and the shell refuses, after it they reach
// what runs. Nothing is ever sent twice.

import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { type Dispatched, type Finish, type Run, recorded } from "./commands.js";
import { type Binding, driftOf, type NotRun } from "./dispatch.js";
import { payloadOf } from "./marks.js";
import type { Agent } from "./model.js";
import { change, liveOf, type Parts } from "./parts.js";
import { send } from "./running.js";
import { type Io, laneOf } from "./state.js";

/** The key the integration takes a dispatched command on: Ctrl+Alt+Shift+F12. */
export const DISPATCH_KEY = "\x1b[24;8~";
/** How long a dispatched command has to start before its outcome is unknown. */
export const DISPATCH_START_MS = 5_000;

const record = (parts: Parts, run: string, as: Run) =>
  change(parts, (was) => ({ ...was, runs: recorded(was.runs, run, as) }));

const refuse = (parts: Parts, run: string, why: NotRun) =>
  Effect.as(record(parts, run, { state: "finished", outcome: { kind: "refused", why } }), {
    kind: "refused" as const,
    why,
  });

/** Sends `command` to a shell that may take it, and answers how it was taken. */
const sent = (parts: Parts, io: Io, run: string, command: string, binding: Binding, by?: Agent) =>
  Effect.gen(function* () {
    const file = join(io.dir, "run");
    const staged = join(io.dir, `run-${run}`);
    const payload = payloadOf(run, binding.generation, binding.cwd, command);
    // Whole in the shell's folder or not there: nothing reads half a payload.
    yield* Effect.andThen(
      Effect.promise(() => writeFile(staged, payload, { mode: 0o600 })),
      Effect.promise(() => rename(staged, file)),
    ).pipe(Effect.uninterruptible);
    const taken = yield* Deferred.make<Dispatched>();
    const finished = yield* Deferred.make<Finish>();
    yield* record(parts, run, { state: "dispatching", by, taken, finished });
    // Taken or not, its run settles: an unanswered key leaves it unknown.
    const answered = yield* send(parts, io, DISPATCH_KEY).pipe(
      Effect.catch((failed) =>
        Effect.logInfo("A dispatch's key didn't reach the shell", failed.message),
      ),
      Effect.andThen(Deferred.await(taken)),
      Effect.timeoutOption(DISPATCH_START_MS),
    );
    if (Option.isSome(answered)) return answered.value;
    // Never taken: take the payload back so no later key can run it, and say
    // the outcome is unknown rather than send it again. The terminal is this
    // dispatch's until then: another's payload can't be removed.
    // One that can't be taken back changes nothing said: the outcome is
    // unknown either way, and the shell checks its prompt again as it takes one.
    yield* Effect.tryPromise({
      try: () => rm(file, { force: true }),
      catch: (cause) => new Cause.UnknownError(cause, "An error occurred in Effect.tryPromise"),
    }).pipe(
      Effect.catch((failed) => Effect.logWarning("A dispatch's payload wasn't taken back", failed)),
    );
    const unknown: Dispatched = { kind: "unknown" };
    const lost = yield* SubscriptionRef.modify(parts.state, (was) =>
      was.runs.get(run)?.state === "dispatching"
        ? [true, { ...was, runs: recorded(was.runs, run, { state: "finished", outcome: unknown }) }]
        : [false, was],
    );
    // Taken by the shell meanwhile: its marks said so.
    return lost ? unknown : yield* Deferred.await(taken);
  });

/** Dispatches `command` as the run `run`, from the prompt `binding` names.
 * Once it is being sent it is the terminal's to finish, whoever asked: a
 * caller that goes away leaves it to settle. */
export const dispatch = (
  parts: Parts,
  run: string,
  command: string,
  binding: Binding,
  by?: Agent,
): Effect.Effect<Dispatched> =>
  Effect.gen(function* () {
    const life = yield* liveOf(parts);
    if (!life) return yield* refuse(parts, run, "ended");
    const drift = driftOf(laneOf(yield* SubscriptionRef.get(parts.state)), binding);
    if (drift) return yield* refuse(parts, run, drift);
    const sending = yield* Semaphore.withPermitsIfAvailable(
      parts.sending,
      1,
    )(sent(parts, life.io, run, command, binding, by)).pipe(Effect.forkIn(parts.scope));
    const taken = yield* Fiber.await(sending);
    if (Exit.isSuccess(taken))
      return Option.isSome(taken.value) ? taken.value.value : yield* refuse(parts, run, "sending");
    // Its terminal was closed as it was sent: its key may have been taken.
    // Anything else that stopped it is a fault, and is said as one.
    return Cause.hasInterruptsOnly(taken.cause)
      ? { kind: "unknown" }
      : yield* Effect.failCause(taken.cause);
  });
