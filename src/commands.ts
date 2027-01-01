// What a shell's trusted marks do to its terminal: the phase they move, the
// commands they bound, and the dispatched runs they settle. Pure: each mark
// answers the state after it and what to tell whoever waits on a run.

import type { IMarker } from "@xterm/headless";
import * as Deferred from "effect/Deferred";
import type * as Effect from "effect/Effect";
import type { NotRun } from "./dispatch.js";
import { type ShellPhase, stepPhase, UNKNOWN } from "./marks.js";
import { type Agent, BLOCKS_KEPT, type MarkAt } from "./model.js";
import { type Block, drawn } from "./screen.js";
import type { Met } from "./twin.js";

/** The runs whose outcome `read` can still answer. */
const RUNS_KEPT = 200;

/** How a command that started came out: its status, or unknown when the
 * integration lost track of it. */
export type Finish = { kind: "ended"; exit: number } | { kind: "unknown" };

/** What a dispatch did: the shell started the command (`completion` answers
 * as it ends), refused it with nothing run, or never answered, so whether it
 * ran is unknown. */
export type Dispatched =
  | { kind: "started"; completion: Effect.Effect<Finish> }
  | { kind: "refused"; why: NotRun }
  | { kind: "unknown" };

/** One dispatched command, as far as it got. */
export type Run =
  | {
      state: "dispatching";
      by: Agent | undefined;
      taken: Deferred.Deferred<Dispatched>;
      finished: Deferred.Deferred<Finish>;
    }
  | { state: "running"; block: number; finished: Deferred.Deferred<Finish> }
  | { state: "finished"; block?: number; outcome: Finish | { kind: "refused"; why: NotRun } };

/** A running shell, as its integration's marks say. */
export interface Shell {
  /** What its hello said: nothing yet, marks, or dispatched commands too;
   * `silent` when none came within `HELLO_MS`, a shell without integration
   * from then on until one does. */
  readonly integration: "none" | "silent" | "marks" | "dispatch";
  readonly phase: ShellPhase;
  /** A line was entered since its prompt was drawn (`Lane.entered`). */
  readonly entered: boolean;
}

export const FRESH: Shell = { integration: "none", phase: UNKNOWN, entered: false };

/** What marks move: the shell they come from, and what outlives it. */
export interface Marked {
  readonly shell: Shell;
  /** Its last command failed. */
  readonly failed: boolean;
  /** Newest last: the last is the one the shell is at. */
  readonly blocks: readonly Block[];
  /** The highest number a block was given. */
  readonly numbered: number;
  readonly runs: ReadonlyMap<string, Run>;
}

/** A mark's place, sent to panes with the text it came in. */
export interface Placed {
  readonly block: number;
  readonly at: MarkAt["at"];
  readonly marker: NonNullable<Met["marker"]>;
  readonly x: number;
}

export interface Applied {
  readonly state: Marked;
  /** What to tell whoever waits on a run this mark settled. */
  readonly tell: readonly Effect.Effect<unknown>[];
  readonly placed?: Placed;
  /** The block whose line or status this mark changed. */
  readonly changed?: Block;
  /** A command ended, `ms` after it started. */
  readonly ended?: { readonly command: string; readonly exit: number; readonly ms: number };
  /** The mark broke the integration's order. */
  readonly outOfOrder?: true;
  /** Markers no block holds any longer, to dispose. */
  readonly dropped?: readonly IMarker[];
}

/** The markers held by `block`. */
const markersOf = (block: Block): IMarker[] =>
  [block.prompt, block.command?.marker, block.end?.marker].filter(
    (marker): marker is IMarker => marker !== undefined,
  );

/** Drops finished blocks and every block's markers when a terminal is cleared.
 * An open prompt or running command keeps its block so what follows still
 * binds to it (with its cleared markers disposed, so `outputOf` starts at 0). */
export function clearBlocks(blocks: readonly Block[]): {
  readonly blocks: readonly Block[];
  readonly dropped: readonly IMarker[];
} {
  const dropped = blocks.flatMap(markersOf);
  const last = blocks[blocks.length - 1];
  if (!last || last.end) return { blocks: [], dropped };
  const { prompt: _, ...rest } = last;
  return { blocks: [rest], dropped };
}

/** `runs` with `id` as `run`, its newest; past `RUNS_KEPT`, the oldest
 * finished ones go. */
export function recorded(runs: ReadonlyMap<string, Run>, id: string, run: Run) {
  const next = new Map(runs);
  next.delete(id);
  next.set(id, run);
  for (const [old, each] of next) {
    if (next.size <= RUNS_KEPT) break;
    if (each.state === "finished") next.delete(old);
  }
  return next;
}

/** The state after a trusted mark, met at `now`. */
export function applyMark(was: Marked, met: Met, now: number): Applied {
  const { mark } = met;
  if (mark.kind === "hello") {
    const integration = mark.dispatch ? "dispatch" : "marks";
    return { state: { ...was, shell: { ...was.shell, integration } }, tell: [] };
  }
  if (mark.kind === "refused") return refused(was, mark.run, mark.why);
  const step = stepPhase(was.shell.phase, mark);
  const lost = step.ok ? undefined : step.lost?.run;
  const moved = losing({ ...was, shell: { ...was.shell, phase: step.phase } }, lost);
  // A prompt starts the order again, even over a command whose end went missing.
  if (mark.kind === "prompt")
    return { ...atPrompt(moved.state, mark.cwd, met), tell: moved.tell, ...unordered(step.ok) };
  if (!step.ok)
    return {
      ...moved,
      outOfOrder: true,
      ...(met.marker ? { dropped: [met.marker] } : {}),
    };
  if (mark.kind === "command") return started(moved.state, mark, met, now);
  if (mark.kind === "end" && step.ended) return ended(moved.state, step.ended, met, now);
  return moved;
}

const unordered = (ok: boolean) => (ok ? {} : { outOfOrder: true as const });

/** The shell refused the dispatch Terminal is sending: nothing ran. */
function refused(was: Marked, id: string, why: NotRun): Applied {
  const run = was.runs.get(id);
  if (run?.state !== "dispatching") return { state: was, tell: [] };
  const outcome = { kind: "refused" as const, why };
  return {
    state: { ...was, runs: recorded(was.runs, id, { state: "finished", outcome }) },
    tell: [Deferred.succeed(run.taken, outcome)],
  };
}

/** A command whose end went missing: its outcome is unknown. */
const losing = (was: Marked, id: string | undefined) => finishing(was, id, { kind: "unknown" });

/** A prompt begins a command's block. A command is kept while any of its
 * marks is in the scrollback: past its prompt, the output above its end is
 * still there to read. Wholly scrolled away, it goes, its run's outcome kept
 * on its own. */
function atPrompt(was: Marked, cwd: string, met: Met): Omit<Applied, "tell"> {
  const id = was.numbered + 1;
  const block: Block = { id, cwd, ...(met.marker ? { prompt: met.marker } : {}) };
  const last = was.blocks[was.blocks.length - 1];
  const kept = was.blocks.filter((each) => each === last || drawn(each));
  const all = [...kept, block];
  const cut = Math.max(0, all.length - BLOCKS_KEPT);
  const dropped = cut > 0 ? all.slice(0, cut).flatMap(markersOf) : [];
  return {
    state: {
      ...was,
      shell: { ...was.shell, entered: false },
      blocks: cut > 0 ? all.slice(cut) : all,
      numbered: id,
    },
    ...(met.marker ? { placed: { block: id, at: "prompt", marker: met.marker, x: met.x } } : {}),
    ...(dropped.length > 0 ? { dropped } : {}),
  };
}

/** `was` with its last block replaced by `block`. */
const withLast = (was: Marked, block: Block): Marked => ({
  ...was,
  blocks: [...was.blocks.slice(0, -1), block],
});

/** A command starts in the block the shell is at; one dispatched starts its run. */
function started(
  was: Marked,
  mark: { line: string; run?: string },
  met: Met,
  now: number,
): Applied {
  const at = was.blocks[was.blocks.length - 1];
  if (!at) return { state: was, tell: [], ...(met.marker ? { dropped: [met.marker] } : {}) };
  const run = mark.run === undefined ? undefined : was.runs.get(mark.run);
  const dispatched = mark.run !== undefined && run?.state === "dispatching" ? run : undefined;
  const block: Block = {
    ...at,
    ...(met.marker ? { command: { marker: met.marker, x: met.x, line: mark.line, at: now } } : {}),
    ...(dispatched && mark.run ? { run: mark.run } : {}),
    ...(dispatched?.by ? { by: dispatched.by } : {}),
  };
  const state = withLast(was, block);
  const placed = met.marker
    ? { placed: { block: block.id, at: "command" as const, marker: met.marker, x: met.x } }
    : {};
  if (!dispatched || mark.run === undefined) return { state, tell: [], changed: block, ...placed };
  const { finished } = dispatched;
  return {
    state: {
      ...state,
      runs: recorded(state.runs, mark.run, { state: "running", block: block.id, finished }),
    },
    tell: [
      Deferred.succeed(dispatched.taken, {
        kind: "started",
        completion: Deferred.await(finished),
      }),
    ],
    changed: block,
    ...placed,
  };
}

/** A command ended with `exit`; its run, when it was dispatched, with it. */
function ended(
  was: Marked,
  end: { exit: number; line: string; run?: string },
  met: Met,
  now: number,
): Applied {
  const at = was.blocks[was.blocks.length - 1];
  if (!at) return { state: was, tell: [], ...(met.marker ? { dropped: [met.marker] } : {}) };
  const block: Block = {
    ...at,
    ...(met.marker ? { end: { marker: met.marker, x: met.x, exit: end.exit, at: now } } : {}),
  };
  const state = { ...withLast(was, block), failed: end.exit !== 0 };
  const outcome: Finish = { kind: "ended", exit: end.exit };
  const finished = finishing(state, end.run, outcome);
  return {
    ...finished,
    changed: block,
    ended: { command: end.line, exit: end.exit, ms: now - (at.command?.at ?? now) },
    ...(met.marker ? { placed: { block: block.id, at: "end", marker: met.marker, x: met.x } } : {}),
  };
}

/** `was` with the run `id` finished as `outcome`, when it is one that runs. */
function finishing(was: Marked, id: string | undefined, outcome: Finish) {
  const run = id === undefined ? undefined : was.runs.get(id);
  if (id === undefined || run?.state !== "running") return { state: was, tell: [] };
  return {
    state: {
      ...was,
      runs: recorded(was.runs, id, { state: "finished", block: run.block, outcome }),
    },
    tell: [Deferred.succeed(run.finished, outcome)],
  };
}

/** Every run waiting on a shell that is gone settles, its outcome unknown:
 * one being dispatched may have had its key taken, and run unmarked. */
export function settled(runs: ReadonlyMap<string, Run>) {
  let next = runs;
  const tell: Effect.Effect<unknown>[] = [];
  for (const [id, run] of runs) {
    if (run.state === "dispatching") {
      const outcome = { kind: "unknown" as const };
      next = recorded(next, id, { state: "finished", outcome });
      tell.push(Deferred.succeed(run.taken, outcome));
    } else if (run.state === "running") {
      const outcome: Finish = { kind: "unknown" };
      next = recorded(next, id, { state: "finished", block: run.block, outcome });
      tell.push(Deferred.succeed(run.finished, outcome));
    }
  }
  return { runs: next, tell };
}
