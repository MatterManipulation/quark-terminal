// What an agent reads of a terminal: its text as drawn and the commands run
// there, or one command's state and output, each cut from the start.

import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { agentFits, fitted } from "./budget.js";
import { CommandNotFound, RunNotFound } from "./errors.js";
import { type Asked, excerptOf } from "./excerpt.js";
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

/** The finished commands a read of a terminal names, the latest first. */
const COMMANDS_NAMED = 10;

/** Which part of it: rows of its text (`lines` above `before`), or one command
 * by `run` or `command`; of either, only what holds `find`. */
interface Which extends Asked {
  readonly lines?: number;
  readonly run?: string;
  readonly command?: number;
}

/** A command's state and what it printed, by the run a propose answer named. */
const byRun = (
  state: State,
  printedBy: (block: number) => Printed | undefined,
  run: string,
  asked: Asked,
) =>
  Effect.gen(function* () {
    const found = state.runs.get(run);
    if (!found) return yield* new RunNotFound();
    const outcome = found.state === "finished" ? found.outcome : undefined;
    const block =
      "block" in found ? state.blocks.find((each) => each.id === found.block) : undefined;
    const answer = {
      run,
      ...(block?.command ? { command: shortened(block.command.line) } : {}),
      state: outcome ? outcome.kind : ("running" as const),
      ...(outcome?.kind === "ended" ? { exit: outcome.exit } : {}),
    };
    const printed =
      "block" in found && found.block !== undefined ? printedBy(found.block) : undefined;
    return printed ? { ...answer, ...excerptOf(printed, asked) } : answer;
  });

/** The `nth` finished command from the latest, and what it printed. */
const byCommand = (
  state: State,
  printedBy: (block: number) => Printed | undefined,
  nth: number,
  asked: Asked,
) =>
  Effect.gen(function* () {
    const finished = finishedOf(state.blocks);
    const block = finished[finished.length - nth];
    if (!block) return yield* new CommandNotFound();
    return {
      // A run only when a proposal gave it one: that is what `run` reads.
      ...(block.run ? { run: block.run } : {}),
      command: shortened(block.command),
      state: "ended" as const,
      exit: block.exit,
      ...excerptOf(printedBy(block.id) ?? { output: "", truncated: false }, asked),
    };
  });

/** The most of a command's own text a read answers, in characters: a pasted
 * script can be longer than all an agent may be answered. */
const COMMAND_SHOWN = 2_000;
const shortened = (command: string) =>
  command.length > COMMAND_SHOWN
    ? `${command.slice(0, COMMAND_SHOWN)}… (${command.length - COMMAND_SHOWN} characters more)`
    : command;

/** The latest finished commands as `command` numbers them, with a failure's
 * exit: which one to read, without paging through what they printed. */
function named(state: State) {
  const latest = finishedOf(state.blocks).slice(-COMMANDS_NAMED).reverse();
  const commands = latest.map(
    ({ command, exit }, at) =>
      `${at + 1}: ${oneLine(command, 80)}${exit === 0 ? "" : ` (exit ${exit})`}`,
  );
  return commands.length > 0 ? { commands } : {};
}

export const readTerminal = (terminal: Terminal, input: Which) =>
  Effect.gen(function* () {
    const state = yield* SubscriptionRef.get(terminal.state);
    const { xterm } = terminal.twin;
    const printedBy = (block: number) =>
      outputOf(xterm.buffer.normal, state.blocks, state.numbered, block);
    if (input.run !== undefined) return yield* byRun(state, printedBy, input.run, input);
    if (input.command !== undefined)
      return yield* byCommand(state, printedBy, input.command, input);
    const { active } = xterm.buffer;
    if (input.find !== undefined) {
      const text = joinRows(pageOf(active, active.length, 0).rows);
      const { output, note } = excerptOf({ output: text, truncated: false }, input);
      return { text: output, ...(note ? { note } : {}) };
    }
    const before = input.before ?? 0;
    const { rows, more } = pageOf(active, input.lines ?? READ_LINES, before);
    // Cut from the top to fit, it says how many rows up to read on from.
    return fitted(
      rows.length,
      (start) => ({
        text: joinRows(rows.slice(start)),
        ...(more || start > 0 ? { more: { before: before + rows.length - start } } : {}),
        ...(before === 0 ? named(state) : {}),
      }),
      agentFits,
    );
  });
