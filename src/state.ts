// One terminal's state, as everything that watches it reads it, and what
// follows from it: its row's status, its folder, the lane a dispatch checks.

import type { Pty } from "@matter/sdk/backend";
import type { Marked, Shell } from "./commands.js";
import type { Lane } from "./dispatch.js";
import { UNKNOWN } from "./marks.js";
import type { Status } from "./model.js";
import { integrates, shellKind, titledCommand } from "./shells.js";

/** A running shell's ends: its PTY, the private folder its token and
 * dispatched payloads are in, and the token its marks are trusted by. */
export interface Io {
  readonly pty: Pty;
  readonly dir: string;
  readonly token: string;
}

/** Where a terminal's shell is in its life. Only a live one has a shell. */
export type Life =
  | { readonly state: "starting" }
  | { readonly state: "live"; readonly shell: Shell; readonly io: Io }
  | { readonly state: "ended"; readonly how: string }
  | {
      readonly state: "failed";
      readonly problem: { readonly message: string; readonly guidance?: string };
    };

export interface State extends Omit<Marked, "shell"> {
  readonly life: Life;
  /** The program of the shell it runs, or ran last. */
  readonly program: string;
  /** The title a program set, which names what runs in a shell without marks. */
  readonly title: string;
  /** A long command finished while no pane showed it. */
  readonly unseen: boolean;
  /** Its screen was last too large to keep or send. */
  readonly screenTooLarge: boolean;
  /** How many times a shell has gone live in it, the live one being the
   * last: what tells one start's prompts from another's, which each number
   * from 1 again. */
  readonly starts: number;
}

export const initial = (program: string, life: Life): State => ({
  life,
  program,
  title: "",
  unseen: false,
  screenTooLarge: false,
  starts: 0,
  failed: false,
  blocks: [],
  numbered: 0,
  runs: new Map(),
});

/** What it is doing, as its row says: its life, and while it runs, what its
 * marks say, or its title for a shell without them. */
export function statusOf(state: State): Status {
  const { life } = state;
  if (life.state !== "live") return life;
  const { phase, integration } = life.shell;
  if (phase.phase === "running") return { state: "running", command: phase.line };
  if (phase.phase !== "unknown") return { state: "prompt" };
  if (integration === "none" || integration === "silent") {
    if (integration === "none" && integrates(shellKind(state.program)))
      return { state: "starting" };
    const command = titledCommand(state.program, state.title);
    return command ? { state: "running", command } : { state: "open" };
  }
  // Between marks: after a command's end, before its next prompt.
  const block = state.blocks[state.blocks.length - 1];
  if (block?.command && !block.end) return { state: "running", command: block.command.line };
  return block ? { state: "prompt" } : { state: "starting" };
}

/** Its integration loaded: commands are marked. */
export const integratedOf = (state: State) =>
  state.life.state === "live" &&
  state.life.shell.integration !== "none" &&
  state.life.shell.integration !== "silent";

/** A shell Terminal loads nothing into, or one that never said hello: it
 * never says it is at a prompt. */
export const loadsNothing = (state: State) =>
  !integrates(shellKind(state.program)) ||
  (state.life.state === "live" && state.life.shell.integration === "silent");

/** The folder its shell was last at, when its integration says. */
export function cwdOf(state: State): string | undefined {
  const phase = state.life.state === "live" ? state.life.shell.phase : UNKNOWN;
  return phase.phase === "unknown" ? state.blocks[state.blocks.length - 1]?.cwd : phase.cwd;
}

/** The lane as a dispatch checks it. */
export function laneOf(state: State): Lane {
  const { starts: start } = state;
  if (state.life.state !== "live") return { start, takes: false, phase: UNKNOWN, entered: false };
  const { integration, phase, entered } = state.life.shell;
  return { start, takes: integration === "dispatch", phase, entered };
}
