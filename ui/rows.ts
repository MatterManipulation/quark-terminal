// How the sidebar orders and words terminals. Pure, for the window and its tests.

import {
  agentLabel,
  oneLine,
  type ProposalView,
  shortPath,
  type TerminalRow,
} from "../src/model.js";

/** Whether a terminal's shell is gone. */
export const isEnded = (row: TerminalRow) =>
  row.status.state === "ended" || row.status.state === "failed";

/** Running terminals first, then ended ones, each in the order they were
 * opened; only those whose name, folder or command holds `query`. */
export function ordered(rows: readonly TerminalRow[], query: string): TerminalRow[] {
  const words = query.trim().toLowerCase();
  const matches = (row: TerminalRow) =>
    !words ||
    [row.name, row.cwd, row.status.state === "running" ? row.status.command : ""].some((text) =>
      text.toLowerCase().includes(words),
    );
  const found = rows.filter(matches);
  return [...found.filter((row) => !isEnded(row)), ...found.filter(isEnded)];
}

/** Where a terminal is, or what runs there: its row's tooltip under its name. */
export function subtitle(row: TerminalRow, home: string): string {
  switch (row.status.state) {
    case "running":
      return row.status.command;
    case "failed":
      return row.status.problem.message;
    case "starting":
      return "Starting…";
    default:
      return shortPath(row.cwd, home);
  }
}

/** A terminal's line under its name in the hand: what waits there for the
 * person, else its folder and what runs in it. */
export function lineOf(row: TerminalRow, waiting: readonly ProposalView[], home: string): string {
  const first = waiting.find(({ state }) => state.state !== "running");
  if (first) return `${agentLabel(first.agent)} wants to run ${oneLine(first.command)}`;
  if (row.status.state === "failed") return row.status.problem.message;
  const folder = shortPath(row.cwd, home);
  return row.status.state === "running" ? `${folder} · ${oneLine(row.status.command)}` : folder;
}

/** The program a command line runs, as its tab and row name it: the last
 * command of a `&&`, `||` or `;` chain, a pipe's first, its first word after
 * any `NAME=value` settings, without its folder. A label read from free text:
 * a separator inside quotes can name the wrong word, never a wrong action. */
export function programOf(line: string): string | undefined {
  const last =
    line
      .split(/&&|\|\||;/)
      .filter((part) => part.trim())
      .pop() ?? "";
  const words = (last.split("|")[0] ?? "").trim().split(/\s+/);
  const first = words.find((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word));
  return first?.split(/[\\/]/).pop() || undefined;
}

/** What a terminal's row marks: a proposal waiting comes first, then a
 * failure, then output nobody saw. */
export function markOf(
  row: TerminalRow,
  proposals: readonly ProposalView[],
): "proposal" | "failed" | "unseen" | undefined {
  if (proposals.some((each) => each.terminal === row.id)) return "proposal";
  if (row.status.state === "failed" || (row.failed && !isEnded(row))) return "failed";
  if (row.unseen) return "unseen";
  return undefined;
}

/** What the × asks before ending a terminal: the program it would stop, as it
 * was typed, or nothing when only its shell waits at the prompt. */
export function closingAsks(row: TerminalRow): string | undefined {
  if (row.status.state === "running") return row.status.command;
  if (row.status.state === "open") return "Its shell";
  return undefined;
}

/** "2 more from Claude", "3 more from Claude and Codex" under the card shown. */
export function moreLine(rest: readonly ProposalView[]): string | undefined {
  if (rest.length === 0) return undefined;
  const names = [...new Set(rest.map((each) => agentLabel(each.agent)))];
  const who =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] as string}`;
  return `${rest.length} more from ${who}`;
}

/** What a window starts as it arrives: a new terminal when it was asked to
 * (`new`, as Matter's palette asks), a first one when there are none, as a
 * terminal app opens, else none. */
export function startsOnArrival(
  params: { new?: true; terminal?: string },
  terminals: number,
): "new" | "first" | undefined {
  if (params.new) return "new";
  return terminals === 0 ? "first" : undefined;
}
