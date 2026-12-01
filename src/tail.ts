// What a proposed command has printed so far, as the card under its call
// shows it while it runs: its line and the last rows of its output, read
// from the terminal's twin, the same screen its window draws. Followed only
// while a card reads it.

import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Tail } from "./model.js";
import { outputOf } from "./screen.js";
import type { Terminal } from "./terminal.js";

/** How many rows of a running command's output its card shows. */
export const TAIL_ROWS = 12;
/** The least time between two changes of a tail: a card is read, not
 * watched frame by frame as a pane is. */
export const TAIL_PACE_MS = 250;

/** Run `run`'s line and last rows now: nothing before its command starts. */
export const tailOf = (terminal: Terminal, run: string): Effect.Effect<Tail> =>
  Effect.map(SubscriptionRef.get(terminal.state), (state) => {
    const found = state.runs.get(run);
    const id = found && "block" in found ? found.block : undefined;
    const block = id === undefined ? undefined : state.blocks.find((each) => each.id === id);
    if (id === undefined || !block?.command) return { output: "" };
    const printed = outputOf(
      terminal.twin.xterm.buffer.normal,
      state.blocks,
      state.numbered,
      id,
      TAIL_ROWS,
    );
    return { command: block.command.line, output: printed?.output ?? "" };
  });

/** A tail's work: `publish` hears each change of what run `run` printed, the
 * newest a pace apart at most. */
export const tailing = <E>(
  terminal: Terminal,
  run: string,
  publish: (tail: Tail) => Effect.Effect<void, E>,
) =>
  SubscriptionRef.changes(terminal.log).pipe(
    // The newest only: what it printed meanwhile is read with it.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.mapEffect(() => tailOf(terminal, run)),
    Stream.changesWith((was, now) => was.command === now.command && was.output === now.output),
    Stream.runForEach((tail) => Effect.andThen(publish(tail), Effect.sleep(TAIL_PACE_MS))),
  );
