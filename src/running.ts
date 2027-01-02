// A terminal's shell from its start to its end: its PTY and private folder,
// acquired in a scope of its own; its output through the twin, each write's
// marks moving the terminal's state; the one lane writes reach it through;
// and, once it is gone, every run that waited on it settled.

import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ProcessFailed } from "@matter/sdk";
import type { Pty } from "@matter/sdk/backend";
import type { IMarker } from "@xterm/headless";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { type Applied, applyMark, FRESH, type Placed, settled } from "./commands.js";
import { TooManyTerminals } from "./errors.js";
import { appended } from "./log.js";
import type { MarkAt } from "./model.js";
import { shown } from "./panes.js";
import { change, type Parts } from "./parts.js";
import { piecesOf } from "./pieces.js";
import { type Block, infoOf } from "./screen.js";
import { integrates, shellKind } from "./shells.js";
import type { Io, Life, State } from "./state.js";
import type { Chunk } from "./twin.js";

/** The twin's answers held for a program that isn't reading them; more are dropped. */
const ANSWERS_HELD = 64;

/** Writes to a shell once every earlier write is taken. A paste of megabytes
 * goes a piece at a time, each taken before the next, so none of it waits
 * whole in Matter's helper. */
export const send = ({ writing }: Parts, io: Io, data: string) =>
  Semaphore.withPermits(
    writing,
    1,
  )(Effect.forEach(piecesOf(data, PIECE_UNITS), io.pty.write, { discard: true }));

/** Writes text into the twin and the log, as if the terminal printed it. */
export const print = (parts: Parts, data: string) => parts.serial(parse(parts, data));

/** Parses `data` on the twin; marks in it are trusted with `token`, and the
 * twin's answers to the program go to `answers`. */
const parse = (parts: Parts, data: string, token?: string, answers?: Queue.Queue<string>) =>
  Effect.gen(function* () {
    const { twin, state, log } = parts;
    const chunk = yield* twin.write(data, token);
    const now = yield* Clock.currentTimeMillis;
    // Most text holds no mark: the state and its watchers are left alone.
    const applied =
      chunk.marks.length === 0 && chunk.title === undefined
        ? UNMARKED
        : yield* SubscriptionRef.modify(state, (was) => {
            const [out, next] = marked(was, chunk, now);
            for (const marker of out.dropped) marker.dispose();
            return [out, next];
          });
    yield* Effect.all(applied.tell, { discard: true });
    if (applied.outOfOrder) yield* Effect.logInfo("A shell's marks came out of order");
    for (const each of applied.ended) yield* commandEnded(parts, each);
    if (answers) for (const answer of chunk.answers) yield* Queue.offer(answers, answer);
    const end = twin.xterm.buffer.active;
    const marks = marksAt(applied.placed, end.baseY + end.cursorY);
    const blocks = applied.changed.map(infoOf);
    // Panes get the text as the twin parsed it, marks and all: xterm keeps
    // no OSC in its buffer, and panes swallow the marks.
    yield* SubscriptionRef.update(log, (was) =>
      appended(was, (seq) => ({ kind: "printed", seq, data, marks, blocks })),
    );
  });

/** A command that ran long and ended while no pane showed the terminal marks
 * it, and is told to the person. */
const commandEnded = (parts: Parts, ended: NonNullable<Applied["ended"]>) =>
  Effect.gen(function* () {
    const { notifyAfter } = yield* parts.context.settings;
    if (ended.ms < notifyAfter * 1_000 || (yield* shown(parts))) return;
    yield* change(parts, (was) => ({ ...was, unseen: true }));
    yield* parts.context.endedUnseen(ended.command, ended.exit);
  });

/** A shell's ends, acquired in the scope it runs in: a private folder no
 * shell before it had, and its PTY. */
const opened = ({ id, context, twin, processes }: Parts, program: string, cwd: string) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.andThen(
        Effect.promise(() => mkdir(context.runs, { recursive: true, mode: 0o700 })),
        Effect.promise(() => mkdtemp(join(context.runs, `${id}-`))),
      ),
      (made) => Effect.promise(() => rm(made, { recursive: true, force: true })),
    );
    const token = randomBytes(16).toString("hex");
    if (integrates(shellKind(program)))
      yield* Effect.promise(() =>
        writeFile(join(dir, "token"), token, { mode: 0o600, flag: "wx" }),
      );
    const launch = context.launch(program, dir);
    const { cols, rows } = twin.xterm;
    const pty = yield* processes
      .pty(launch.file, launch.args, { cwd, env: launch.env, cols, rows })
      .pipe(
        // Matter's limit, said as the person can act on it.
        Effect.catchIf(
          (failed) => failed.reason === "PTY_LIMIT",
          () => Effect.fail(new TooManyTerminals()),
        ),
      );
    return { pty, dir, token } satisfies Io;
  });

/** Runs `program` in `cwd` under what the twin shows, with `banner` between.
 * A sequence the last shell left unfinished is cancelled first, so the twin
 * and its panes read the new one from ground. One that can't start says why
 * as its life. */
export const spawn = (parts: Parts, program: string, cwd: string, banner: string) =>
  Effect.gen(function* () {
    const cancel = parts.twin.unfinished() ? "\x18" : "";
    if (cancel || banner) yield* print(parts, cancel + banner);
    const scope = yield* Scope.fork(parts.scope);
    const io = yield* opened(parts, program, cwd).pipe(
      Scope.provide(scope),
      Effect.tapCause((cause) =>
        Effect.gen(function* () {
          yield* Scope.close(scope, Exit.void);
          yield* change(parts, (was) => ({ ...was, life: failedLife(cause) }));
          yield* Effect.logWarning("A terminal's shell couldn't start", cause);
        }),
      ),
    );
    // Its hello has its time from now, in the shell's own scope.
    if (integrates(shellKind(program)))
      yield* Effect.sleep(HELLO_MS).pipe(
        Effect.andThen(silent(parts, io)),
        Effect.forkIn(scope, { startImmediately: true }),
      );
    yield* change(parts, (was) => ({
      ...was,
      starts: was.starts + 1,
      life: { state: "live", shell: FRESH, io },
    }));
    yield* running(parts, io).pipe(
      Scope.provide(scope),
      // Its PTY and folder are gone before it says it ended: the shell
      // started next finds nothing of this one's still going.
      Effect.onExit(() => Scope.close(scope, Exit.void)),
      Effect.exit,
      Effect.flatMap((ran) => ended(parts, ran)),
      Effect.forkIn(parts.scope),
    );
  });

/** How long a shell Terminal integrates has to say hello, as long as Run
 * waits for a prompt: one whose startup files hand over to another shell
 * (`exec fish`) never does, and is a shell without integration from then on. */
export const HELLO_MS = 20_000;

/** No hello came within `HELLO_MS`: the shell is one without integration,
 * and the token its integration would have taken is removed. */
const silent = (parts: Parts, io: Io) =>
  Effect.andThen(
    // One small file, gone before anyone hears the shell is silent.
    Effect.sync(() => rmSync(join(io.dir, "token"), { force: true })),
    change(parts, (was) =>
      was.life.state === "live" && was.life.io === io && was.life.shell.integration === "none"
        ? { ...was, life: { ...was.life, shell: { ...was.life.shell, integration: "silent" } } }
        : was,
    ),
  );

const STOPPED: Life = {
  state: "failed",
  problem: { message: "This terminal stopped working.", guidance: "Start it again." },
};

/** Its shell's run is over: the terminal says how it ended. A fault in
 * Terminal's own reading of it is logged, and the terminal says it stopped;
 * interrupted, its terminal is closing, which says so itself. */
const ended = (parts: Parts, ran: Exit.Exit<Life>) => {
  if (Exit.isSuccess(ran)) return parts.serial(settle(parts, ran.value));
  if (Cause.hasInterruptsOnly(ran.cause)) return Effect.void;
  return Effect.andThen(
    Effect.logError("A terminal's shell was left on a fault", ran.cause),
    parts.serial(settle(parts, STOPPED)),
  );
};

/** A shell's life once it runs: its output through the twin, then how it ended. */
const running = (parts: Parts, io: Io) =>
  Effect.gen(function* () {
    const answers = yield* Queue.dropping<string>(ANSWERS_HELD);
    // The twin's answers go on their own: reading the shell's output never
    // waits for the shell to read.
    yield* Stream.fromQueue(answers).pipe(
      Stream.runForEach((answer) => send(parts, io, answer)),
      Effect.catch((failed) =>
        Effect.logInfo("A terminal's answer to its program didn't reach it", failed.message),
      ),
      Effect.forkScoped,
    );
    // Not reading the next chunk until the twin has parsed this one pauses
    // the program when the twin falls behind.
    yield* io.pty.output.pipe(
      Stream.runForEach((chunk) => parts.serial(parse(parts, chunk, io.token, answers))),
      Effect.catch((failed) => Effect.logInfo("A terminal's output stopped", failed.message)),
    );
    return lifeAfter(yield* Effect.exit(io.pty.exited));
  });

/** Its shell is gone: every run waiting on it settles, and no pane sizes it. */
export const settle = (parts: Parts, life: Life) =>
  Effect.gen(function* () {
    const tell = yield* SubscriptionRef.modify(parts.state, (was) => {
      const runs = settled(was.runs);
      return [runs.tell, { ...was, life, runs: runs.runs }];
    });
    yield* Effect.all(tell, { discard: true });
    yield* SubscriptionRef.set(parts.owner, undefined);
  });

/** What a write's marks did beside changing the state. */
interface Marks {
  readonly tell: Effect.Effect<unknown>[];
  readonly placed: Placed[];
  readonly changed: Block[];
  readonly ended: NonNullable<Applied["ended"]>[];
  readonly dropped: IMarker[];
  outOfOrder: boolean;
}
const UNMARKED: Marks = {
  tell: [],
  placed: [],
  changed: [],
  ended: [],
  dropped: [],
  outOfOrder: false,
};

/** The state after everything one write's marks did, and what follows from them. */
function marked(was: State, chunk: Chunk, now: number): readonly [Marks, State] {
  const out: Marks = {
    tell: [],
    placed: [],
    changed: [],
    ended: [],
    dropped: [],
    outOfOrder: false,
  };
  let next =
    chunk.title === undefined || chunk.title === was.title ? was : { ...was, title: chunk.title };
  for (const met of chunk.marks) {
    // Marks are trusted with a live shell's token: no other state has any.
    if (next.life.state !== "live") {
      if (met.marker) out.dropped.push(met.marker);
      continue;
    }
    const { life } = next;
    const { failed, blocks, numbered, runs } = next;
    const applied = applyMark({ shell: life.shell, failed, blocks, numbered, runs }, met, now);
    const { shell, ...rest } = applied.state;
    next = { ...next, ...rest, life: { ...life, shell } };
    out.tell.push(...applied.tell);
    if (applied.placed) out.placed.push(applied.placed);
    if (applied.changed) out.changed.push(applied.changed);
    if (applied.ended) out.ended.push(applied.ended);
    if (applied.dropped) out.dropped.push(...applied.dropped);
    if (applied.outOfOrder) out.outOfOrder = true;
  }
  return [out, next];
}

/** Each mark's place as lines from the cursor at `cursor`, once its text is written. */
const marksAt = (placed: readonly Placed[], cursor: number): MarkAt[] =>
  placed.flatMap(({ block, at, marker, x }) =>
    marker.isDisposed ? [] : [{ block, at, offset: marker.line - cursor, x }],
  );

/** Why a shell didn't start, as its row says: a failure's own words, and for
 * a bug only that it didn't. */
function failedLife(cause: Cause.Cause<TooManyTerminals | ProcessFailed>) {
  const failed = Cause.findErrorOption(cause);
  const problem =
    Option.isSome(failed) && !Cause.hasDies(cause)
      ? {
          message: failed.value.message,
          ...(failed.value.guidance ? { guidance: failed.value.guidance } : {}),
        }
      : { message: "This terminal's shell couldn't start." };
  return { state: "failed" as const, problem };
}

/** How a shell that ran ended. */
function lifeAfter(exit: Exit.Exit<Effect.Success<Pty["exited"]>, ProcessFailed>): Life {
  if (Exit.isSuccess(exit)) {
    const ended = exit.value;
    if (ended.kind === "signalled") return { state: "ended", how: `Ended by ${ended.signal}` };
    return { state: "ended", how: ended.code === 0 ? "Ended" : `Failed (code ${ended.code})` };
  }
  const failed = Cause.findErrorOption(exit.cause);
  return Option.isSome(failed)
    ? { state: "failed", problem: { message: failed.value.message } }
    : { state: "ended", how: "Ended" };
}

/** The most of one write in UTF-16 units: at three bytes each in UTF-8 at
 * most, a piece is within 64 KB. */
const PIECE_UNITS = Math.floor(65_536 / 3);
