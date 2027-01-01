// What a pane draws: its xterm, the marks beside its commands, and how far
// along its terminal's stream its buffer is. One answer is drawn at a time, in
// the order they came, so the step it is drawn to is always true of it.

import type { Pull, Step } from "../src/model.js";
import { PaneMarks } from "./pane-marks.js";
import type { Drawn } from "./xterm.js";

export type PullPlan =
  /** Draw the snapshot afresh, then follow on from `after`. */
  | { kind: "draw"; after: number }
  /** Write the steps, following on from each. */
  | { kind: "apply" }
  /** Show the screen as unavailable, and wait from `after` for it to change. */
  | { kind: "unavailable"; after: number }
  /** It changed while unavailable: ask for the whole screen again. */
  | { kind: "resync" };

/** What a pane does with an answer of its terminal's stream. A screen too
 * large to send is unavailable, never drawn as an empty one: the pane shows
 * that, takes no keys, and asks for the screen again once it changes. */
export function planOf(answer: Pull, unavailable: boolean): PullPlan {
  if (answer.kind === "snapshot")
    return answer.data === null
      ? { kind: "unavailable", after: answer.seq }
      : { kind: "draw", after: answer.seq };
  // Nothing new yet: there is nothing to apply, and nothing to ask again for.
  return unavailable && answer.steps.length > 0 ? { kind: "resync" } : { kind: "apply" };
}

export interface PaneScreen extends Drawn {
  readonly marks: PaneMarks;
  /** Its terminal's screen is too large to show here: it takes no keys. */
  readonly unavailable: () => boolean;
  /** The step its buffer is drawn to, once what is being drawn is; undefined
   * to start from a snapshot. */
  readonly cursor: () => Promise<number | undefined>;
  /** Draws an answer of its terminal's stream after those before it. */
  readonly draw: (answer: Pull) => Promise<void>;
  /** Forgets how far it is: what it asks for next is the whole screen. */
  readonly startOver: () => void;
  /** Kept from a pane that left, it is another's now: what it asked of the
   * one it asks of the other. */
  readonly goOn: (cwd: () => string, openMark: OpenMark) => void;
}
type OpenMark = ConstructorParameters<typeof PaneMarks>[2];

export function paneScreen(
  drawn: Drawn,
  /** The folder a command whose prompt scrolled away ran in. */
  cwd: () => string,
  openMark: OpenMark,
): PaneScreen {
  const { term } = drawn;
  let pane = { cwd, openMark };
  const marks = new PaneMarks(
    term,
    () => pane.cwd(),
    (block, mark) => pane.openMark(block, mark),
  );
  let at: number | undefined;
  let unavailable = false;
  let drawing: Promise<void> = Promise.resolve();
  const written = (data: string) => new Promise<void>((done) => term.write(data, done));

  const apply = async (step: Step) => {
    if (step.kind === "resize") {
      term.resize(step.cols, step.rows);
      marks.redraw();
    } else if (step.kind === "clear") {
      term.clear();
      marks.clear();
    } else {
      await written(step.data);
      marks.learn(step.blocks);
      marks.place(step.marks);
    }
    at = step.seq;
  };
  const start = async (snapshot: Extract<Pull, { kind: "snapshot" }>) => {
    marks.clear();
    term.reset();
    term.resize(snapshot.cols, snapshot.rows);
    await written(snapshot.data ?? "");
    marks.learn(snapshot.blocks);
    marks.place(snapshot.marks);
  };
  const draw = async (answer: Pull) => {
    const plan = planOf(answer, unavailable);
    if (plan.kind === "resync") at = undefined;
    else if (plan.kind === "unavailable") {
      marks.clear();
      term.reset();
      unavailable = true;
      at = plan.after;
    } else if (plan.kind === "draw" && answer.kind === "snapshot") {
      await start(answer);
      unavailable = false;
      at = plan.after;
    } else if (answer.kind === "steps") for (const step of answer.steps) await apply(step);
  };

  return {
    ...drawn,
    marks,
    unavailable: () => unavailable,
    cursor: () => drawing.then(() => at),
    // Each draw's own failure goes to its caller; the chain after it goes on,
    // so one draw that threw never poisons every cursor and draw after it. It
    // left an answer drawn in part: what is asked for next is the whole screen.
    draw: (answer) => {
      const done = drawing.then(() => draw(answer));
      drawing = done.catch(() => {
        at = undefined;
      });
      return done;
    },
    startOver: () => {
      drawing = drawing.then(() => {
        at = undefined;
      });
    },
    goOn: (nextCwd, nextOpenMark) => {
      pane = { cwd: nextCwd, openMark: nextOpenMark };
    },
    dispose: () => {
      marks.clear();
      drawn.dispose();
    },
  };
}
