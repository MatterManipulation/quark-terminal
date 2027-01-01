// How a pane catches up with its terminal: the terminal's feed (a state Matter
// keeps open while a pane in sight reads it) says how far its stream has gone,
// and the pane pulls what it hasn't drawn, one answer at a time, each drawn
// before the next is asked. A few small steps come with the feed: a pane that
// drew those before them draws them as an answer, and asks nothing. A pane
// that was out of sight goes on from the step it drew, so nothing is lost or
// drawn twice. A pane that stops reading never does so silently: a pull that
// failed, one refused, or a draw that threw is said on the pane, which asks
// for the whole screen at the feed's next change or when the person reads
// again.

import { type Ran, useCall } from "@matter/sdk/window";
import { useEffect, useEffectEvent, useState } from "react";
import type { Feed, Pull, Step } from "../src/model.js";
import { terminalsService } from "../src/service.js";
import type { PaneScreen } from "./pane-screen.js";

export interface Shown {
  readonly message: string;
  readonly guidance?: string | undefined;
}

/** What a pane hears after each pull: drawn, or why it stopped reading, with
 * the error a draw threw for the quark's log. */
export type Heard =
  | { readonly kind: "drawn"; readonly unavailable: boolean }
  | { readonly kind: "failed"; readonly problem: Shown; readonly cause?: unknown };

/** A pull refused because another of the pane's was still out, whose answer
 * goes to no one: the pane can't tell when that ends, so it stops and says so. */
export const STOPPED_READING: Shown = {
  message: "This terminal stopped updating.",
};

/** What an error says, in its own words. */
const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** A draw that threw. */
const couldNotDraw = (): Shown => ({
  message: "This terminal couldn't be shown.",
});

/** The newest step an answer brings, or undefined when it brings none. */
const reachedBy = (answer: Pull) =>
  answer.kind === "snapshot" ? answer.seq : answer.steps.at(-1)?.seq;

/** The most steps a pane goes on by on a screen kept from before it: as many
 * as its terminal holds. */
export const STEPS_BACK = 4_096;

/** A pane's pulls: `want` the step its feed says the stream has reached, with
 * the steps it carries, and it pulls until it is drawn to that step, or an
 * answer brings nothing and no other step was wanted meanwhile; `want` with
 * no step (its feed unread, the pane out of sight) and it asks nothing after
 * the answer under way; `again` reads the whole screen anew, as the person
 * asks; `stop` once the pane leaves. */
export function catchUp<E extends Shown>(pane: {
  readonly ask: (after: number | undefined) => Promise<Ran<Pull, E>>;
  readonly screen: Pick<PaneScreen, "cursor" | "draw" | "startOver" | "unavailable">;
  readonly heard: (heard: Heard) => void;
}) {
  const { ask, screen, heard } = pane;
  let wanted: number | undefined;
  let carried: readonly Step[] = [];
  let pulling = false;
  let stopped = false;
  /** It has drawn an answer: what its screen shows is no longer another's. */
  let begun = false;
  /** The step to ask from: undefined for the whole screen, as when a screen
   * kept from before this pane is far behind. */
  const askFrom = async () => {
    const at = await screen.cursor();
    const far = !begun && at !== undefined && wanted !== undefined && wanted - at > STEPS_BACK;
    return far ? undefined : at;
  };
  /** Stops reading, said on the pane; the next asks for the whole screen. */
  const stopsWith = (problem: Shown, cause?: unknown) => {
    heard({ kind: "failed", problem, ...(cause === undefined ? {} : { cause }) });
    screen.startOver();
  };
  /** What the feeds carried, as an answer, when it goes on from `from` with
   * no step missing; else the pane asks. */
  const goingOn = (from: number | undefined) => {
    if (from === undefined) return undefined;
    carried = carried.filter((step) => step.seq > from);
    const whole = carried.length > 0 && carried.every((step, n) => step.seq === from + 1 + n);
    if (!whole) return undefined;
    const steps = carried;
    // Answered once: a pane that can't draw them asks for the screen instead.
    carried = [];
    return { ok: true as const, value: { kind: "steps" as const, steps } };
  };
  const pullToWanted = async () => {
    pulling = true;
    try {
      while (!stopped && wanted !== undefined) {
        const from = await askFrom();
        // Said again, as when only who sizes the terminal changed.
        if (from === wanted) return;
        const asked = wanted;
        const answer = goingOn(from) ?? (await ask(from));
        if (stopped) return;
        if (!answer.ok) {
          if (answer.problem) return stopsWith(answer.problem);
          // Taken away while this pane still reads: a pull only reads, so it
          // is asked again from where the pane drew.
          if (answer.reason === "interrupted") continue;
          return stopsWith(STOPPED_READING);
        }
        // Steps carried before a whole screen may be another run's.
        if (answer.value.kind === "snapshot") carried = [];
        await screen.draw(answer.value);
        begun = true;
        heard({ kind: "drawn", unavailable: screen.unavailable() });
        // Caught up: drawn as far as the feed has said, or nothing new, unless
        // the feed moved while it was asked. A pane that must start over (`at`
        // undefined) asks for the screen.
        const at = await screen.cursor();
        if (at === undefined) continue;
        if (wanted === undefined || at >= wanted) return;
        if (reachedBy(answer.value) === undefined && wanted === asked) return;
      }
    } catch (cause) {
      // A draw that threw: never swallowed.
      if (!stopped) stopsWith(couldNotDraw(), cause);
    } finally {
      pulling = false;
    }
  };
  return {
    want(seq: number | undefined, steps: readonly Step[] = []) {
      wanted = seq;
      carried = pulling ? [...carried, ...steps] : steps;
      if (seq !== undefined && !pulling) void pullToWanted();
    },
    again() {
      if (pulling) return;
      screen.startOver();
      if (wanted !== undefined) void pullToWanted();
    },
    stop() {
      stopped = true;
    },
  };
}

/** A pane in sight reading its terminal's feed, and catching up with it:
 * what the feed says of who sizes the terminal, and what went wrong. Its
 * pulls take one handle, whose newest takes the place of one still out (a
 * pane that came again, or shows another terminal), so none is refused for
 * the last; a draw that threw goes to Terminal's log too. Answers `again`,
 * which reads the whole screen anew. */
export function useCatchUp(
  id: string,
  screen: PaneScreen | undefined,
  feed: Pick<Feed, "seq" | "steps"> | undefined,
  onHeard: (heard: Heard) => void,
) {
  const { run } = useCall(terminalsService.pull, { latest: true });
  const { run: report } = useCall(terminalsService.drawFailed);
  const heard = useEffectEvent((said: Heard) => {
    if (said.kind === "failed" && said.cause !== undefined)
      void report({ id, message: messageOf(said.cause).slice(0, 2_000) });
    onHeard(said);
  });
  const [pane, setPane] = useState<ReturnType<typeof catchUp>>();
  useEffect(() => {
    if (!screen) return;
    const made = catchUp({
      ask: (after) => run({ id, ...(after === undefined ? {} : { after }) }),
      screen,
      heard: (said) => heard(said),
    });
    setPane(made);
    return () => made.stop();
  }, [run, id, screen]);
  const seq = feed?.seq;
  const steps = feed?.steps;
  useEffect(() => {
    pane?.want(seq, steps);
  }, [pane, seq, steps]);
  return { again: () => pane?.again() };
}
