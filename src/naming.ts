// What the person's Quick answers model names a terminal from, for Name it
// for me: its folder, its program and the commands it last ran. The kit's one
// rule names it (`Generate.nameFor`); the window keeps it with `rename`.
import { Generate } from "@matter/sdk/backend";
import type { Log } from "./log.js";
import type { TerminalRow } from "./model.js";

/** How many of its latest commands the model reads. */
const COMMANDS = 8;

/** A terminal as the model reads it. */
export function terminalWords(row: TerminalRow, log: Log): string {
  // A command's block is said again as it changes: its last word stands.
  const ran = new Map<number, string>();
  for (const step of log.steps)
    if (step.kind === "printed")
      for (const block of step.blocks) if (block.command) ran.set(block.id, block.command);
  const latest = [...ran.entries()]
    .sort(([a], [b]) => a - b)
    .slice(-COMMANDS)
    .map(([, line]) => line);
  const folder = row.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? row.cwd;
  return [
    `Its folder: ${folder}`,
    `Its shell: ${row.shell.split(/[\\/]/).at(-1) ?? row.shell}`,
    ...(row.status.state === "running" ? [`Running now: ${row.status.command}`] : []),
    ...(latest.length > 0 ? [`What it last ran:\n${latest.join("\n")}`] : []),
  ].join("\n");
}

export const nameTerminal = (row: TerminalRow, log: Log) =>
  Generate.nameFor({ kind: "terminal", from: terminalWords(row, log), purpose: "Name a terminal" });
