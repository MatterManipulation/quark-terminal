// The marks Terminal's shell integration prints, and how they're read: the one
// owner of the protocol the scripts in `shell/` follow. No Node, no DOM.
//
// Every mark the integration prints carries the run's token (`mt=`) first,
// which the shell reads from a file it then deletes and never exports, so a
// program in the terminal can't forge one. A mark without the right token
// first, or with a second, is never read as ours. Marks go to panes as they
// came, with the token: xterm keeps no OSC in its buffer, so screens, saved
// screens and what agents read never hold it, and panes swallow these marks.
//
//   ESC ] 133 ; mt=<token> ; A ; cwd=<value> ; gen=<n> BEL
//                                                     a prompt starts, in this folder,
//                                                     the shell's nth
//   ESC ] 133 ; mt=<token> ; B BEL                    the prompt is drawn; input starts
//   ESC ] 133 ; mt=<token> ; C ; cl=<value> [; run=<id>] BEL
//                                                     a command starts (its line; the
//                                                     proposal it runs, when dispatched)
//   ESC ] 133 ; mt=<token> ; D ; <exit> BEL           the command ended with that status
//   ESC ] 6973 ; mt=<token> ; hello ; shell=<kind> ; dispatch=<0|1> BEL
//                                                     the integration loaded
//   ESC ] 6973 ; mt=<token> ; refused ; run=<id> ; why=<reason> BEL
//                                                     a dispatch found the line unclean,
//                                                     or not the prompt it was for
//
// A dispatch's payload, the run's file `run`: its ID, the prompt's generation
// and folder it was approved at (escaped), then the command, a line each;
// the shell checks all three before it takes the command.
//
// A value escapes `\` as `\\`, `;` as `\x3b` and every control character as
// `\xHH`, so it never ends the sequence.

/** OSC 8, which makes what is printed after it a link. */
export const LINK_OSC = 8;
/** OSC 133, the prompt and command marks other terminals know too. */
export const PROMPT_OSC = 133;
/** Terminal's own marks, which no other program means. */
export const PRIVATE_OSC = 6973;

/** Why the shell refused a dispatch it was sent. */
export const REFUSALS = ["line", "continuation", "drift"] as const;
export type Refusal = (typeof REFUSALS)[number];

export type Mark =
  | { kind: "prompt"; cwd: string; generation: number }
  | { kind: "input" }
  | { kind: "command"; line: string; run?: string }
  | { kind: "end"; exit: number }
  | { kind: "hello"; shell: string; dispatch: boolean }
  | { kind: "refused"; run: string; why: Refusal };

/** A mark read: the integration's, or one printed by something else, which is
 * only drawn. */
export type Read = { trusted: true; mark: Mark } | { trusted: false };

const UNTRUSTED: Read = { trusted: false };
const RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A value as the integration escaped it, or undefined when it isn't one. */
export function unescapeValue(value: string): string | undefined {
  let out = "";
  for (let at = 0; at < value.length; at++) {
    const char = value[at] as string;
    if (char !== "\\") {
      out += char;
      continue;
    }
    const next = value[at + 1];
    if (next === "\\") {
      out += "\\";
      at += 1;
    } else if (next === "x" && /^[0-9a-fA-F]{2}$/.test(value.slice(at + 2, at + 4))) {
      out += String.fromCharCode(Number.parseInt(value.slice(at + 2, at + 4), 16));
      at += 3;
    } else return undefined;
  }
  return out;
}

/** A value escaped as the integration escapes it: what `unescapeValue` reads back. */
export function escapeValue(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) as number;
    if (char === "\\") out += "\\\\";
    else if (char === ";" || code < 0x20 || code === 0x7f)
      out += `\\x${code.toString(16).padStart(2, "0")}`;
    else out += char;
  }
  return out;
}

/** The fields after the kind: a leading positional one (D's exit) and the
 * `key=value` pairs. A key twice makes it no mark of ours. */
function fieldsOf(parts: readonly string[]) {
  const pairs = new Map<string, string>();
  const positional: string[] = [];
  for (const part of parts) {
    const equals = part.indexOf("=");
    if (equals < 0) {
      positional.push(part);
      continue;
    }
    const key = part.slice(0, equals);
    if (pairs.has(key)) return undefined;
    pairs.set(key, part.slice(equals + 1));
  }
  return { pairs, positional };
}

/** Constant-time enough for a token of fixed length: compares every character. */
function sameToken(given: string | undefined, token: string) {
  if (given === undefined || given.length !== token.length) return false;
  let differs = 0;
  for (let at = 0; at < token.length; at++) differs |= given.charCodeAt(at) ^ token.charCodeAt(at);
  return differs === 0;
}

/**
 * Reads the data of an OSC sequence (what follows `ESC ] <ident> ;`) as one
 * of the integration's marks, trusted only with this run's `token`. Anything
 * malformed, unknown or carrying another token is untrusted.
 */
export function readMark(ident: number, data: string, token: string): Read {
  // The token comes first, where the integration puts it, and only there.
  const [first = "", kind = "", ...rest] = data.split(";");
  if (!first.startsWith("mt=") || !sameToken(first.slice(3), token)) return UNTRUSTED;
  const fields = fieldsOf(rest);
  if (!fields || fields.pairs.has("mt")) return UNTRUSTED;
  const { pairs, positional } = fields;
  const value = (key: string) => {
    const raw = pairs.get(key);
    return raw === undefined ? undefined : unescapeValue(raw);
  };
  const mark = ((): Mark | undefined => {
    if (ident === PROMPT_OSC) {
      if (kind === "A") {
        const cwd = value("cwd");
        const generation = pairs.get("gen");
        if (!cwd || !generation || !/^\d{1,12}$/.test(generation)) return undefined;
        return { kind: "prompt", cwd, generation: Number(generation) };
      }
      if (kind === "B") return { kind: "input" };
      if (kind === "C") {
        const line = value("cl");
        const run = pairs.get("run");
        if (line === undefined || (run !== undefined && !RUN_ID.test(run))) return undefined;
        return run ? { kind: "command", line, run } : { kind: "command", line };
      }
      if (kind === "D") {
        const exit = positional[0];
        if (exit === undefined || !/^-?\d{1,10}$/.test(exit)) return undefined;
        return { kind: "end", exit: Number(exit) };
      }
      return undefined;
    }
    if (ident !== PRIVATE_OSC) return undefined;
    if (kind === "hello") {
      const shell = pairs.get("shell");
      const dispatch = pairs.get("dispatch");
      if (!shell || (dispatch !== "0" && dispatch !== "1")) return undefined;
      return { kind: "hello", shell, dispatch: dispatch === "1" };
    }
    if (kind === "refused") {
      const run = pairs.get("run");
      const why = pairs.get("why") as Refusal | undefined;
      if (!run || !RUN_ID.test(run) || !why || !REFUSALS.includes(why)) return undefined;
      return { kind: "refused", run, why };
    }
    return undefined;
  })();
  return mark ? { trusted: true, mark } : UNTRUSTED;
}

/** Where the shell is, as its trusted marks say. `unknown` until the first
 * prompt and after any mark out of order, until the next prompt. */
export type ShellPhase =
  | { phase: "unknown" }
  | { phase: "prompt"; generation: number; cwd: string }
  | { phase: "input"; generation: number; cwd: string }
  | { phase: "running"; generation: number; cwd: string; line: string; run?: string };

export const UNKNOWN: ShellPhase = { phase: "unknown" };

/** What a mark did to the shell's phase: moved it on, or broke the order,
 * which leaves the outcome of whatever ran unknown. */
export type Step =
  | { ok: true; phase: ShellPhase; ended?: { exit: number; line: string; run?: string } }
  | { ok: false; phase: ShellPhase; lost?: { line: string; run?: string } };

/**
 * The strict order the integration keeps: prompt → input → command → end →
 * prompt. A prompt may start again without a command (an empty line, Ctrl+C
 * at the prompt), and input may be marked again as the prompt redraws. Any
 * other order breaks the phase until the next prompt, where it starts again,
 * and a command that was running is then lost: its outcome is unknown, never
 * guessed.
 */
export function stepPhase(phase: ShellPhase, mark: Mark): Step {
  const lost =
    phase.phase === "running"
      ? { line: phase.line, ...(phase.run ? { run: phase.run } : {}) }
      : undefined;
  const broken = (): Step => ({ ok: false, phase: UNKNOWN, ...(lost ? { lost } : {}) });
  switch (mark.kind) {
    case "prompt": {
      // A prompt is where the order starts again, even over a command that
      // never ended: its end mark went missing, so its outcome is lost.
      const next: ShellPhase = { phase: "prompt", generation: mark.generation, cwd: mark.cwd };
      return lost ? { ok: false, phase: next, lost } : { ok: true, phase: next };
    }
    case "input":
      if (phase.phase === "prompt" || phase.phase === "input")
        return { ok: true, phase: { ...phase, phase: "input" } };
      return broken();
    case "command":
      if (phase.phase !== "input") return broken();
      return {
        ok: true,
        phase: {
          phase: "running",
          generation: phase.generation,
          cwd: phase.cwd,
          line: mark.line,
          ...(mark.run ? { run: mark.run } : {}),
        },
      };
    case "end":
      if (phase.phase !== "running") return broken();
      return {
        ok: true,
        phase: UNKNOWN,
        ended: { exit: mark.exit, line: phase.line, ...(phase.run ? { run: phase.run } : {}) },
      };
    default:
      // hello and refused don't move the phase.
      return { ok: true, phase };
  }
}

/** The payload a dispatch writes for the shell to take. */
export const payloadOf = (run: string, generation: number, cwd: string, command: string) =>
  `${run}\n${generation}\n${escapeValue(cwd)}\n${command}`;

/** The OSCs a pane leaves to the twin: the shell's marks, the integration's
 * with its token, which draw nothing; its gutter comes from what the twin says. */
export const SWALLOWED_OSCS = [7, PROMPT_OSC, PRIVATE_OSC] as const;

/** Has a pane's parser swallow `SWALLOWED_OSCS`. */
export function swallowMarks(parser: {
  registerOscHandler(ident: number, handler: (data: string) => boolean): unknown;
}): void {
  for (const ident of SWALLOWED_OSCS) parser.registerOscHandler(ident, () => true);
}
