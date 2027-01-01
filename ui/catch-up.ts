// How a pane catches up with its terminal: the terminal's feed (a state Matter
// keeps open while a pane in sight reads it) says how far its stream has gone,
// and the pane pulls what it hasn't drawn, one answer at a time, each drawn
// before the next is asked. A pane that was out of sight asks from the step it
// drew, so nothing is lost or drawn twice. A pane that stops reading never
// does so silently: a pull that failed, one refused, or a draw that threw is
// said on the pane, which asks for the whole screen at the feed's next change
// or when the person reads again.

import { type Ran, useCall } from "@matter/sdk/window";
import { useEffect, useEffectEvent, useState } from "react";
import type { Pull } from "../src/model.js";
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

/** The most steps a pane goes on by on a screen kept from before it: each
 * takes a timer, 5 ms or so, and past these the whole screen is there sooner. */
export const STEPS_BACK = 8;

/** A pane's pulls: `want` the step its feed says the stream has reached, and
 * it pulls until an answer brings nothing or reaches that step; `want` with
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
  const pullToWanted = async () => {
    pulling = true;
    try {
      while (!stopped && wanted !== undefined) {
        const answer = await ask(await askFrom());
        if (stopped) return;
        if (!answer.ok) {
          if (answer.problem) return stopsWith(answer.problem);
          // Taken away while this pane still reads: a pull only reads, so it
          // is asked again from where the pane drew.
          if (answer.reason === "interrupted") continue;
          return stopsWith(STOPPED_READING);
        }
        await screen.draw(answer.value);
        begun = true;
        heard({ kind: "drawn", unavailable: screen.unavailable() });
        // Caught up: nothing new, or drawn as far as the feed has said. A
        // pane that must start over (`at` undefined) asks for the screen.
        const at = await screen.cursor();
        if (at === undefined) continue;
        if (reachedBy(answer.value) === undefined || wanted === undefined || at >= wanted) return;
      }
    } catch (cause) {
      // A draw that threw: never swallowed.
      if (!stopped) stopsWith(couldNotDraw(), cause);
    } finally {
      pulling = false;
    }
  };
  return {
    want(seq: number | undefined) {
      wanted = seq;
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
  feed: { readonly seq: number } | undefined,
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
  useEffect(() => {
    pane?.want(seq);
  }, [pane, seq]);
  return { again: () => pane?.again() };
}
