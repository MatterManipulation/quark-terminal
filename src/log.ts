// A terminal's stream as panes catch up on it: its steps, numbered, the newest
// kept within bounds. A pane asking for steps the log no longer holds starts
// again from a snapshot, so one that falls behind costs a redraw, never memory.

import type { Step } from "./model.js";

/** What one terminal's log keeps for panes catching up. */
export const LOG_CHARS = 2 * 1024 * 1024;
export const LOG_STEPS = 4_096;
/** The most one answer to a pane carries, in characters. */
export const ANSWER_CHARS = 512 * 1024;

export interface Log {
  /** The last step's number: a pane holding it is up to date. */
  readonly seq: number;
  readonly steps: readonly Step[];
  readonly chars: number;
}

export const EMPTY: Log = { seq: 0, steps: [], chars: 0 };

const sizeOf = (step: Step) =>
  step.kind === "printed" ? step.data.length + 64 * (step.marks.length + step.blocks.length) : 64;

/** `log` with the step `numbered` makes as its newest, and its oldest
 * dropped past the bounds. */
export function appended(log: Log, numbered: (seq: number) => Step): Log {
  const step = numbered(log.seq + 1);
  const steps = [...log.steps, step];
  let chars = log.chars + sizeOf(step);
  let from = 0;
  while (steps.length - from > LOG_STEPS || chars > LOG_CHARS)
    chars -= sizeOf(steps[from++] as Step);
  return { seq: step.seq, steps: from ? steps.slice(from) : steps, chars };
}

/** The steps after `after`, within an answer's bounds; undefined when some
 * of them are gone and the pane must start again from a snapshot. */
export function since(log: Log, after: number): Step[] | undefined {
  if (after > log.seq) return undefined;
  if (after === log.seq) return [];
  const first = log.steps[0];
  if (!first || first.seq > after + 1) return undefined;
  const out: Step[] = [];
  let chars = 0;
  for (const step of log.steps.slice(after + 1 - first.seq)) {
    if (out.length > 0 && chars + sizeOf(step) > ANSWER_CHARS) break;
    out.push(step);
    chars += sizeOf(step);
  }
  return out;
}

/** The most feeds carry of the stream itself between two pauses, in
 * characters, each step counting `STEP_CHARS` more: a key's echo or a prompt,
 * never output that runs on. */
export const CARRIED_CHARS = 512;
const STEP_CHARS = 64;

/** The steps after `after` when feeds can carry them all, else none. */
export function carried({ steps }: Log, after: number): readonly Step[] {
  let from = steps.length;
  let chars = 0;
  for (; from > 0; from--) {
    const step = steps[from - 1] as Step;
    if (step.seq <= after) break;
    chars += STEP_CHARS + sizeOf(step);
    if (chars > CARRIED_CHARS) return [];
  }
  return steps.slice(from);
}
