// What an agent reads of a terminal: its text as drawn, or one command's
// state and output, each cut from the start to fit what Matter lets it read.

import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { agentFits, fitted, withinBudget } from "./budget.js";
import { CommandNotFound, RunNotFound } from "./errors.js";
import type { Status } from "./model.js";
import { oneLine } from "./model.js";
import { finishedOf, joinRows, outputOf, type Printed, pageOf } from "./screen.js";
import { READ_LINES } from "./service.js";
import type { State } from "./state.js";
import type { Terminal } from "./terminal.js";

/** A terminal's state as an agent's list says it. */
export function listedState(status: Status): string {
  switch (status.state) {
    case "prompt":
      return "at prompt";
    case "running":
      return `running ${oneLine(status.command, 120)}`;
    case "open":
    case "starting":
      return "open";
    case "failed":
      return `couldn't start: ${status.problem.message}`;
    case "ended":
      return "ended";
  }
}

/** Which part of it: rows of its text (`lines` above `before`), or one command by `run` or `command`. */
interface Which {
  readonly lines?: number;
  readonly before?: number;
  readonly run?: string;
  readonly command?: number;
}

const cutOutput = (printed: Printed | undefined, cut: boolean) =>
  cut || printed?.truncated ? { truncated: true as const } : {};

/** A command's state and what it printed, by the run a propose answer named. */
const byRun = (state: State, printedBy: (block: number) => Printed | undefined, run: string) =>
  Effect.gen(function* () {
    const found = state.runs.get(run);
    if (!found) return yield* new RunNotFound();
    const outcome = found.state === "finished" ? found.outcome : undefined;
    const block =
      "block" in found ? state.blocks.find((each) => each.id === found.block) : undefined;
    const answer = {
      run,
      ...(block?.command ? { command: block.command.line } : {}),
      state: outcome ? outcome.kind : ("running" as const),
      ...(outcome?.kind === "ended" ? { exit: outcome.exit } : {}),
    };
    const printed =
      "block" in found && found.block !== undefined ? printedBy(found.block) : undefined;
    if (!printed) return answer;
    return withinBudget(
      printed.output,
      (output, cut) => ({ ...answer, output, ...cutOutput(printed, cut) }),
      agentFits,
    );
  });

/** The `nth` finished command from the latest, and what it printed. */
const byCommand = (state: State, printedBy: (block: number) => Printed | undefined, nth: number) =>
  Effect.gen(function* () {
    const finished = finishedOf(state.blocks);
    const block = finished[finished.length - nth];
    if (!block) return yield* new CommandNotFound();
    const printed = printedBy(block.id);
    return withinBudget(
      printed?.output ?? "",
      (output, cut) => ({
        // A run only when a proposal gave it one: that is what `run` reads.
        ...(block.run ? { run: block.run } : {}),
        command: block.command,
        state: "ended" as const,
        exit: block.exit,
        output,
        ...cutOutput(printed, cut),
      }),
      agentFits,
    );
  });

export const readTerminal = (terminal: Terminal, input: Which) =>
  Effect.gen(function* () {
    const state = yield* SubscriptionRef.get(terminal.state);
    const { xterm } = terminal.twin;
    const printedBy = (block: number) =>
      outputOf(xterm.buffer.normal, state.blocks, state.numbered, block);
    if (input.run !== undefined) return yield* byRun(state, printedBy, input.run);
    if (input.command !== undefined) return yield* byCommand(state, printedBy, input.command);
    const before = input.before ?? 0;
    const { rows, more } = pageOf(xterm.buffer.active, input.lines ?? READ_LINES, before);
    // Cut from the top to fit, it says how many rows up to read on from.
    return fitted(
      rows.length,
      (start) => ({
        text: joinRows(rows.slice(start)),
        ...(more || start > 0 ? { more: { before: before + rows.length - start } } : {}),
      }),
      agentFits,
    );
  });
