// The rules a proposed command meets before it reaches a shell: what text can
// be a command, how deceptive text is shown, and the clean prompt it runs
// from. No Node, so the window shows the same text the backend checks.

import type { Refusal, ShellPhase } from "./marks.js";

/** The longest command Terminal puts to the person, as JSON: the card under
 * the agent's call keeps it twice, as proposed and as run, so a quarter of
 * what a card keeps (`QUARK_LIMITS.cardDataBytes`) each leaves half of it for
 * the output. Written out because the card's schema (ui/views.ts) takes it
 * too, and the views may import only `@matter/sdk/window`, which no longer
 * carries `QUARK_LIMITS`; a test holds it to the kit's. */
export const COMMAND_BYTES = 8_192;

/** Why text can't be a command: nothing but blanks, longer than
 * `COMMAND_BYTES`, or a control character the terminal would act on. */
export type CommandFault =
  | { readonly kind: "empty" }
  | { readonly kind: "long" }
  | { readonly kind: "control"; readonly code: number };

/**
 * Why `text` can't be a command, or undefined when it can. Every control
 * character but a newline and a tab is refused (an escape sequence could
 * redraw what the person reads, a carriage return could hide a line), and so
 * is the C1 range a terminal also reads as controls.
 */
export function commandFault(text: string): CommandFault | undefined {
  if (!text.trim()) return { kind: "empty" };
  if (encoder.encode(JSON.stringify(text)).length > COMMAND_BYTES) return { kind: "long" };
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    if (char === "\n" || char === "\t") continue;
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f))
      return { kind: "control", code };
  }
  return undefined;
}

/** Why `text` can't be a command, as a proposal's card and its agent read it. */
export function commandProblem(text: string): string | undefined {
  const fault = commandFault(text);
  if (fault?.kind === "empty") return "The command is empty.";
  if (fault?.kind === "long") return `The command is longer than ${COMMAND_BYTES / 1_024} KB.`;
  if (fault?.kind === "control")
    return `The command has a control character (U+${hex(fault.code)}) the terminal would act on. Delete it to run.`;
  return undefined;
}

const encoder = new TextEncoder();
const hex = (code: number) => code.toString(16).toUpperCase().padStart(4, "0");

/** One run of a command as the person reads it: plain text, or a character
 * drawn as its code because it hides or changes what is read. */
export type Shown =
  | { kind: "text"; text: string }
  | { kind: "hidden" | "bidi" | "lookalike"; char: string; code: string };

/** Code point ranges, inclusive, that change the order text is shown in. */
const BIDI: readonly [number, number][] = [
  [0x061c, 0x061c],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
];
/** Code point ranges that show nothing, or only space where none is
 * expected: no-break and other spaces, joiners, fillers, variation selectors,
 * tags. */
const HIDDEN: readonly [number, number][] = [
  [0x00a0, 0x00a0],
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x2000, 0x200d],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x2064],
  [0x206a, 0x206f],
  [0x3000, 0x3000],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff9, 0xfffb],
  [0xe0000, 0xe007f],
  [0xe0100, 0xe01ef],
];
const within = (char: string, ranges: readonly [number, number][]) => {
  const code = char.codePointAt(0) as number;
  return ranges.some(([from, to]) => code >= from && code <= to);
};
/**
 * Letters from other scripts drawn like Latin ones (Cyrillic а, Greek ο,
 * fullwidth ａ…), which can make a command read as another. In a run of
 * letters with Latin ones in it, any letter of another script is shown; a run
 * wholly in another script (a file named in Russian) is a name, left as it is.
 */
const LETTERS = /(\p{L}+)/u;
const LATIN = /\p{Script=Latin}/u;
const ASCII_LETTER = /[A-Za-z]/;

/** Why one character is drawn as its code, when it is. */
function suspect(char: string, inLatinRun: boolean): Exclude<Shown["kind"], "text"> | undefined {
  if (within(char, BIDI)) return "bidi";
  if (within(char, HIDDEN)) return "hidden";
  if (inLatinRun && !LATIN.test(char)) return "lookalike";
  // Fullwidth and other compatibility forms of Latin letters.
  const plain = char.normalize("NFKC");
  if (plain !== char && ASCII_LETTER.test(plain)) return "lookalike";
  return undefined;
}

/**
 * `text` split into what the person reads: invisible and order-changing
 * characters, and lookalike letters among Latin ones, each drawn as its code.
 */
export function reveal(text: string): Shown[] {
  const shown: Shown[] = [];
  let plain = "";
  for (const [index, run] of text.split(LETTERS).entries()) {
    // split keeps the letter runs at odd indexes.
    const latinRun = index % 2 === 1 && ASCII_LETTER.test(run);
    for (const char of run) {
      const kind = suspect(char, latinRun);
      if (!kind) {
        plain += char;
        continue;
      }
      if (plain) shown.push({ kind: "text", text: plain });
      plain = "";
      shown.push({ kind, char, code: `U+${hex(char.codePointAt(0) as number)}` });
    }
  }
  if (plain) shown.push({ kind: "text", text: plain });
  return shown;
}

/** Whether `reveal` found anything the person should look at twice. */
export const deceptive = (shown: readonly Shown[]) => shown.some((part) => part.kind !== "text");

/** What Terminal knows of a terminal's one input lane when it dispatches. */
export interface Lane {
  /** Which start of the terminal's shell it is (`State.starts`). */
  start: number;
  /** Whether the shell's integration takes dispatched commands. */
  takes: boolean;
  phase: ShellPhase;
  /** A line was entered (Enter reached the shell) since its prompt was
   * drawn, and no prompt came after: a continuation, or a command starting.
   * Other keys are the shell's to judge, as it takes the command: a line
   * that isn't empty refuses there and stays as typed. */
  entered: boolean;
}

/** What the person approved a command against: the prompt they saw, of
 * that start of the terminal's shell, and its folder. */
export interface Binding {
  start: number;
  generation: number;
  cwd: string;
}

/** Whether two bindings name the same prompt. */
export const samePrompt = (one: Binding, other: Binding) =>
  one.start === other.start && one.generation === other.generation && one.cwd === other.cwd;

/** Why a command can't be dispatched now. */
export type Drift = "not-integrated" | "busy" | "entered" | "another-prompt" | "moved" | "unknown";

/** Why a dispatched command didn't run: the shell refused it, Terminal's own
 * check before sending did, or the terminal ended. */
export type NotRun = Refusal | Drift | "sending" | "ended";

/** What each reason means: whether the person is asked again at the next
 * clean prompt (their line stays as it was), and what an agent or the person
 * hears when they aren't. */
export const NOT_RUN: Record<NotRun, { askAgain: boolean; message: string }> = {
  line: { askAgain: true, message: "The prompt had something typed on it." },
  drift: { askAgain: true, message: "The terminal moved on before the command could run." },
  "another-prompt": {
    askAgain: true,
    message: "The terminal moved on before the command could run.",
  },
  moved: { askAgain: true, message: "The shell changed folder before the command was sent." },
  entered: {
    askAgain: true,
    message: "Something else was entered first, so the command didn't run.",
  },
  busy: { askAgain: true, message: "Another command was still running." },
  sending: { askAgain: true, message: "Another command was being sent to the terminal." },
  continuation: {
    askAgain: false,
    message: "The terminal was waiting for you to finish a line.",
  },
  unknown: {
    askAgain: false,
    message: "The terminal can't tell whether it's ready for a command.",
  },
  "not-integrated": {
    askAgain: false,
    message: "This terminal's shell can't take proposed commands.",
  },
  ended: { askAgain: false, message: "The terminal ended before the command ran." },
};
/** Every reason, for the failure that carries one. */
export const NOT_RUN_REASONS = Object.keys(NOT_RUN) as [NotRun, ...NotRun[]];

/**
 * Whether the approved command may go to the shell now: only at the very
 * prompt it was approved at, in the folder it was reviewed in, with no line
 * entered since. Anything else refuses, and the person's line is left alone.
 */
export function driftOf(lane: Lane, binding: Binding): Drift | undefined {
  if (!lane.takes) return "not-integrated";
  const { phase } = lane;
  if (phase.phase === "unknown") return "unknown";
  if (phase.phase === "running") return "busy";
  if (phase.phase !== "input") return "busy";
  // A shell started again numbers its prompts from 1 again.
  if (lane.start !== binding.start || phase.generation !== binding.generation)
    return "another-prompt";
  if (phase.cwd !== binding.cwd) return "moved";
  if (lane.entered) return "entered";
  return undefined;
}

/** A prompt the person can be asked at: integrated, at its prompt, with no
 * line entered; its binding, or undefined when it isn't one. */
export function promptOf(lane: Lane): Binding | undefined {
  if (!lane.takes || lane.phase.phase !== "input" || lane.entered) return undefined;
  return { start: lane.start, generation: lane.phase.generation, cwd: lane.phase.cwd };
}
