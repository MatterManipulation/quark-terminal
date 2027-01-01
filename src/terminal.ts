// One terminal: its shell on a pseudo-terminal Matter owns, the twin that
// holds its screen and answers the program, the commands its integration
// marks, the one lane input reaches the shell through, and the log panes draw
// from. It lives in the scope it is made in, and each shell it runs in a scope
// under that; nothing here knows of a window.

import type { ProcessFailed } from "@matter/sdk";
import { Processes } from "@matter/sdk/backend";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Dispatched } from "./commands.js";
import { clearBlocks } from "./commands.js";
import type { Binding } from "./dispatch.js";
import { TerminalEnded, type TooManyTerminals } from "./errors.js";
import { appended, EMPTY, type Log } from "./log.js";
import type { Agent, Feed, Pull } from "./model.js";
import { drawn, feeding, feedNow, feedOpen, mayOwn, owns, pull, screen, shown } from "./panes.js";
import { change, liveOf, type Parts, type TerminalContext } from "./parts.js";
import { resizeTo } from "./resizing.js";
import { print, send, settle, spawn } from "./running.js";
import type { Drawn } from "./screen.js";
import { dispatch } from "./sending.js";
import { initial, type Life, type State } from "./state.js";
import { makeTwin, type Twin } from "./twin.js";

/** How long a new terminal waits for a pane to size it before its shell starts. */
const FIRST_SIZE_MS = 1_500;

type StartFailure = TooManyTerminals | ProcessFailed;

export interface Terminal {
  readonly id: string;
  readonly twin: Twin;
  /** Everything of it others watch. */
  readonly state: SubscriptionRef.SubscriptionRef<State>;
  readonly log: SubscriptionRef.SubscriptionRef<Log>;
  /** Writes text into the twin and the log, as if the terminal printed it. */
  readonly print: (data: string) => Effect.Effect<void>;
  /** Starts a new terminal's shell once a pane has sized it, or soon after:
   * a shell drawn at one size and shown at another leaves marks of its first
   * prompt on screen. */
  readonly start: (cwd: string) => Effect.Effect<void, StartFailure>;
  /** Starts an ended terminal's shell again under its old screen, with
   * `banner` between; a terminal whose shell still runs is left as it is. */
  readonly restart: (
    program: string,
    cwd: string,
    banner: string,
  ) => Effect.Effect<void, StartFailure>;
  /** The person's keys, or a dropped path, from the pane that then sizes it. */
  readonly input: (
    pane: string,
    data: string,
  ) => Effect.Effect<void, TerminalEnded | ProcessFailed>;
  /** The pane the person works in sizes the terminal from now on. */
  readonly claim: (pane: string) => Effect.Effect<void>;
  /** A pane's size; `false` while another pane sizes it. */
  readonly resize: (
    pane: string,
    cols: number,
    rows: number,
  ) => Effect.Effect<boolean, ProcessFailed>;
  /** Clears the scrollback, as the terminal's menu does, and redraws the prompt. */
  readonly clear: Effect.Effect<void>;
  /** Puts the person's approved command to the shell (`sending.ts`). */
  readonly dispatch: (
    run: string,
    command: string,
    binding: Binding,
    by?: Agent,
  ) => Effect.Effect<Dispatched>;
  /** Answers a pane catching up with the screen or the steps since (`panes.ts`). */
  readonly pull: (after: number | undefined) => Effect.Effect<Pull>;
  /** Its feed as it is now: how far its stream has gone, and who sizes it. */
  readonly feed: Effect.Effect<Feed>;
  /** A feed of it open for the scope: it is shown meanwhile (`panes.ts`). */
  readonly feedOpen: Effect.Effect<void, never, Scope.Scope>;
  /** A feed's work: `publish` hears each change (`panes.ts`). */
  readonly feeding: <E>(publish: (feed: Feed) => Effect.Effect<void, E>) => Effect.Effect<void, E>;
  /** Whether a pane shows it now: a feed of it is open. */
  readonly shown: Effect.Effect<boolean>;
  /** Does `work` between two writes, its twin and log at the same step. */
  readonly between: <A>(work: Effect.Effect<A>) => Effect.Effect<A>;
  /** Its screen to send; undefined while it is too large to. */
  readonly screen: Effect.Effect<string | undefined>;
  /** Its screen to keep; undefined while it is too large to. */
  readonly drawn: Effect.Effect<Drawn | undefined>;
}

/** A terminal of `cols` by `rows` whose shell is `program`: a new one, about
 * to start, or one whose shell ended in an earlier run of Terminal. */
export const makeTerminal = (
  id: string,
  context: TerminalContext,
  made: { cols: number; rows: number; program: string; life: Life },
): Effect.Effect<Terminal, never, Scope.Scope | Processes> =>
  Effect.gen(function* () {
    const { scrollback } = yield* context.settings;
    const parts: Parts = {
      id,
      context,
      processes: yield* Processes,
      scope: yield* Effect.scope,
      twin: yield* makeTwin(made.cols, made.rows, scrollback),
      state: yield* SubscriptionRef.make(initial(made.program, made.life)),
      log: yield* SubscriptionRef.make(EMPTY),
      owner: yield* SubscriptionRef.make<string | undefined>(undefined),
      feeds: yield* Ref.make(0),
      serial: Semaphore.withPermits(yield* Semaphore.make(1), 1),
      writing: yield* Semaphore.make(1),
      sending: yield* Semaphore.make(1),
      sized: yield* Deferred.make<void>(),
    };
    // Closed with its scope: whoever waits on it hears before its twin goes.
    yield* Effect.addFinalizer(() => settle(parts, { state: "ended", how: "Closed" }));
    return {
      id,
      twin: parts.twin,
      state: parts.state,
      log: parts.log,
      print: (data) => print(parts, data),
      shown: shown(parts),
      between: parts.serial,
      screen: screen(parts),
      drawn: drawn(parts),
      start: (cwd) =>
        Deferred.await(parts.sized).pipe(
          Effect.timeoutOption(FIRST_SIZE_MS),
          Effect.andThen(spawn(parts, made.program, cwd, "")),
          owned(parts),
        ),
      restart: (program, cwd, banner) => owned(parts)(restart(parts, program, cwd, banner)),
      input: (pane, data) => input(parts, pane, data),
      claim: (pane) => owns(parts, pane),
      resize: (pane, cols, rows) => resize(parts, pane, cols, rows),
      clear: clear(parts),
      dispatch: (run, command, binding, by) => dispatch(parts, run, command, binding, by),
      pull: (after) => pull(parts, after),
      feed: feedNow(parts),
      feedOpen: feedOpen(parts),
      feeding: (publish) => feeding(parts, publish),
    };
  });

/** Starting a shell is the terminal's own work, done in its scope: whoever
 * asked may go away, and it still starts or says why it couldn't. */
const owned =
  (parts: Parts) =>
  <A, E>(startup: Effect.Effect<A, E>) =>
    Effect.flatMap(Effect.forkIn(startup, parts.scope), Fiber.join);

const restart = (parts: Parts, program: string, cwd: string, banner: string) =>
  Effect.gen(function* () {
    const again = yield* SubscriptionRef.modify(parts.state, (was) =>
      was.life.state === "ended" || was.life.state === "failed"
        ? [true, { ...was, program, life: { state: "starting" as const } }]
        : [false, was],
    );
    if (again) yield* spawn(parts, program, cwd, banner);
  });

const input = (parts: Parts, pane: string, data: string) =>
  Effect.gen(function* () {
    const life = yield* liveOf(parts);
    if (!life) return yield* new TerminalEnded();
    yield* owns(parts, pane);
    if (/[\r\n]/.test(data)) yield* change(parts, entered);
    yield* send(parts, life.io, data);
  });

/** An Enter at a prompt with no line entered yet enters one. */
function entered(was: State): State {
  if (was.life.state !== "live") return was;
  const { shell } = was.life;
  if (shell.phase.phase === "running" || shell.entered) return was;
  return { ...was, life: { ...was.life, shell: { ...shell, entered: true } } };
}

const resize = (parts: Parts, pane: string, cols: number, rows: number) =>
  Effect.gen(function* () {
    const { xterm } = parts.twin;
    yield* Deferred.succeed(parts.sized, undefined);
    if (!(yield* mayOwn(parts, pane))) return false;
    yield* owns(parts, pane);
    if (cols === xterm.cols && rows === xterm.rows) return true;
    yield* parts.serial(
      Effect.gen(function* () {
        const life = yield* liveOf(parts);
        if (life) yield* life.io.pty.resize(cols, rows);
        resizeTo(xterm, cols, rows);
        yield* SubscriptionRef.update(parts.log, (was) =>
          appended(was, (seq) => ({ kind: "resize", seq, cols, rows })),
        );
      }),
    );
    return true;
  });

const clear = (parts: Parts) =>
  Effect.gen(function* () {
    yield* parts.serial(
      Effect.gen(function* () {
        // Under a full-screen program only its own screen is cleared: the
        // commands' lines stay, and with them their markers.
        const under = parts.twin.xterm.buffer.active.type === "alternate";
        parts.twin.clear();
        if (!under)
          yield* SubscriptionRef.update(parts.state, (was) => {
            const { blocks, dropped } = clearBlocks(was.blocks);
            for (const marker of dropped) marker.dispose();
            return { ...was, blocks };
          });
        yield* SubscriptionRef.update(parts.log, (was) =>
          appended(was, (seq) => ({ kind: "clear", seq })),
        );
      }),
    );
    // At a clean prompt, the shell draws it again. Not sent on the twin's
    // lane, which parses what the shell prints meanwhile.
    const life = yield* liveOf(parts);
    if (life?.shell.phase.phase === "input" && !life.shell.entered)
      yield* send(parts, life.io, "\x0c").pipe(
        Effect.catch((failed) =>
          Effect.logInfo("A cleared terminal's prompt wasn't drawn again", failed.message),
        ),
      );
  });
