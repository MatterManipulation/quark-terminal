import { beforeEach, describe, expect, test } from "vitest";
import {
  escapeValue,
  type Mark,
  PRIVATE_OSC,
  PROMPT_OSC,
  readMark,
  type ShellPhase,
  stepPhase,
  UNKNOWN,
  unescapeValue,
} from "../src/marks.js";

const TOKEN = "0123456789abcdef0123456789abcdef";
const OTHER = "fedcba9876543210fedcba9876543210";

describe("reading marks", () => {
  test("each kind, trusted with the run's token", () => {
    expect(readMark(PROMPT_OSC, `mt=${TOKEN};A;cwd=/home/sam;gen=4`, TOKEN)).toEqual({
      trusted: true,
      mark: { kind: "prompt", cwd: "/home/sam", generation: 4 },
    });
    expect(readMark(PROMPT_OSC, `mt=${TOKEN};B`, TOKEN)).toEqual({
      trusted: true,
      mark: { kind: "input" },
    });
    expect(readMark(PROMPT_OSC, `mt=${TOKEN};C;cl=ls -la;run=p-7`, TOKEN)).toEqual({
      trusted: true,
      mark: { kind: "command", line: "ls -la", run: "p-7" },
    });
    expect(readMark(PROMPT_OSC, `mt=${TOKEN};D;130`, TOKEN)).toEqual({
      trusted: true,
      mark: { kind: "end", exit: 130 },
    });
    expect(readMark(PRIVATE_OSC, `mt=${TOKEN};hello;shell=bash;dispatch=0`, TOKEN)).toEqual({
      trusted: true,
      mark: { kind: "hello", shell: "bash", dispatch: false },
    });
    expect(readMark(PRIVATE_OSC, `mt=${TOKEN};refused;run=p-7;why=line`, TOKEN)).toEqual({
      trusted: true,
      mark: { kind: "refused", run: "p-7", why: "line" },
    });
  });

  test("a forged mark is never ours: no token, another token, or a token twice", () => {
    expect(readMark(PROMPT_OSC, "D;0", TOKEN)).toEqual({ trusted: false });
    expect(readMark(PROMPT_OSC, `mt=${OTHER};D;0`, TOKEN)).toEqual({ trusted: false });
    expect(readMark(PROMPT_OSC, `mt=${TOKEN.slice(1)};D;0`, TOKEN)).toEqual({ trusted: false });
    expect(readMark(PROMPT_OSC, `mt=${OTHER};D;0;mt=${TOKEN}`, TOKEN)).toEqual({
      trusted: false,
    });
    expect(readMark(PROMPT_OSC, `mt=${TOKEN};D;0;mt=${TOKEN}`, TOKEN)).toEqual({
      trusted: false,
    });
  });

  test("the token counts only first, where the integration puts it", () => {
    expect(readMark(PROMPT_OSC, `D;0;mt=${TOKEN}`, TOKEN)).toEqual({ trusted: false });
    expect(readMark(PROMPT_OSC, `A;mt=${TOKEN};cwd=/;gen=1`, TOKEN)).toEqual({ trusted: false });
  });

  test("malformed fields make no mark, token or not", () => {
    expect(readMark(PROMPT_OSC, `mt=${TOKEN};D;zero`, TOKEN).trusted).toBe(false);
    expect(readMark(PROMPT_OSC, `mt=${TOKEN};A`, TOKEN).trusted).toBe(false);
    expect(readMark(PROMPT_OSC, `mt=${TOKEN};C;cl=ls;run=a b`, TOKEN).trusted).toBe(false);
    expect(readMark(PROMPT_OSC, `mt=${TOKEN};C;cl=bad\\q`, TOKEN).trusted).toBe(false);
    expect(readMark(PRIVATE_OSC, `mt=${TOKEN};refused;run=p;why=bored`, TOKEN).trusted).toBe(false);
    expect(readMark(PROMPT_OSC, `mt=${TOKEN};Z`, TOKEN).trusted).toBe(false);
    expect(readMark(7, `mt=${TOKEN};A;cwd=/`, TOKEN).trusted).toBe(false);
  });

  test("values round-trip whatever they hold", () => {
    const line = "printf 'a;b\\n' | grep \x1b\x07 ; echo \\x41 é";
    const escaped = [...escapeValue(line)];
    expect(escaped.filter((char) => char === ";" || char < " " || char === "\x7f")).toEqual([]);
    expect(unescapeValue(escapeValue(line))).toBe(line);
    const read = readMark(PROMPT_OSC, `mt=${TOKEN};C;cl=${escapeValue(line)}`, TOKEN);
    expect(read).toEqual({ trusted: true, mark: { kind: "command", line } });
  });
});

describe("the order marks keep", () => {
  let shellGeneration = 0;
  beforeEach(() => {
    shellGeneration = 0;
  });
  const prompt = (cwd = "/a"): Mark => ({ kind: "prompt", cwd, generation: ++shellGeneration });
  const input: Mark = { kind: "input" };
  const command = (line: string, run?: string): Mark =>
    run ? { kind: "command", line, run } : { kind: "command", line };
  const end = (exit: number): Mark => ({ kind: "end", exit });

  /** The phase after `marks`, numbering prompts as a terminal does. */
  function walk(marks: Mark[], from: ShellPhase = UNKNOWN) {
    let phase = from;
    const steps = [];
    for (const mark of marks) {
      const step = stepPhase(phase, mark);
      steps.push(step);
      phase = step.phase;
    }
    return { phase, steps };
  }

  test("prompt, input, command, end: a command with its line and status", () => {
    const { phase, steps } = walk([prompt(), input, command("make", "r1"), end(2), prompt("/b")]);
    expect(steps.every((step) => step.ok)).toBe(true);
    expect(steps[3]).toMatchObject({ ended: { exit: 2, line: "make", run: "r1" } });
    expect(phase).toEqual({ phase: "prompt", generation: 2, cwd: "/b" });
  });

  test("a prompt may start again with no command, and input may be marked again", () => {
    const { phase, steps } = walk([prompt(), input, input, prompt(), input]);
    expect(steps.every((step) => step.ok)).toBe(true);
    expect(phase).toEqual({ phase: "input", generation: 2, cwd: "/a" });
  });

  test("an end with no command breaks the order until the next prompt", () => {
    const { steps, phase } = walk([prompt(), input, end(0), input, prompt(), input]);
    expect(steps.map((step) => step.ok)).toEqual([true, true, false, false, true, true]);
    expect(phase.phase).toBe("input");
  });

  test("a prompt over a running command loses it: its outcome is unknown", () => {
    const { steps } = walk([prompt(), input, command("sleep 9", "r2"), prompt()]);
    expect(steps[3]).toEqual({
      ok: false,
      phase: { phase: "prompt", generation: 2, cwd: "/a" },
      lost: { line: "sleep 9", run: "r2" },
    });
  });

  test("a second command mark while one runs breaks the order", () => {
    const { steps } = walk([prompt(), input, command("vim"), command("ls")]);
    expect(steps[3]).toMatchObject({ ok: false, lost: { line: "vim" } });
  });
});
