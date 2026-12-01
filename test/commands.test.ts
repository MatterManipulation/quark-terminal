// What a shell's trusted marks do to its terminal's commands and runs. Pure:
// each mark is applied to a state and read back.

import type { IMarker } from "@xterm/headless";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect, test } from "vitest";
import {
  type Applied,
  applyMark,
  type Dispatched,
  type Finish,
  FRESH,
  type Marked,
  type Run,
  recorded,
  settled,
} from "../src/commands.js";
import type { Mark } from "../src/marks.js";
import type { Met } from "../src/twin.js";

/** A place in the scrollback, which scrolls away when the test says. */
const marker = (line: number): IMarker & { gone(): void } => {
  let disposed = false;
  return {
    id: line,
    line,
    get isDisposed() {
      return disposed;
    },
    gone: () => {
      disposed = true;
    },
    dispose: () => undefined,
    onDispose: () => ({ dispose: () => undefined }),
  };
};

const at = (mark: Mark, line?: number, x = 0): Met => ({
  mark,
  marker: line === undefined ? undefined : marker(line),
  x,
});
const START: Marked = { shell: FRESH, failed: false, blocks: [], numbered: 0, runs: new Map() };

/** Applies marks in order, each a second after the last, and answers each result. */
function run(from: Marked, ...marks: Met[]): Applied[] {
  const out: Applied[] = [];
  let state = from;
  for (const [index, met] of marks.entries()) {
    const applied = applyMark(state, met, 1_000 * (index + 1));
    out.push(applied);
    state = applied.state;
  }
  return out;
}
const last = (applied: Applied[]) => applied[applied.length - 1] as Applied;
const told = (applied: Applied) => Effect.runSync(Effect.all(applied.tell, { discard: true }));

const prompt = (generation: number, cwd = "/work"): Mark => ({ kind: "prompt", cwd, generation });
const input: Mark = { kind: "input" };
const command = (line: string, id?: string): Mark => ({
  kind: "command",
  line,
  ...(id ? { run: id } : {}),
});
const end = (exit: number): Mark => ({ kind: "end", exit });

/** What whoever waits on `deferred` has heard, if anything yet. */
const heard = <A>(deferred: Deferred.Deferred<A>): A | undefined =>
  Option.getOrUndefined(Option.map(Effect.runSync(Deferred.poll(deferred)), Effect.runSync));

/** A run being dispatched, and what whoever waits on it hears. */
function dispatching(by?: { name: string }) {
  const taken = Effect.runSync(Deferred.make<Dispatched>());
  const finished = Effect.runSync(Deferred.make<Finish>());
  const waiting: Run = { state: "dispatching", by, taken, finished };
  return { waiting, taken: () => heard(taken), finished: () => heard(finished) };
}

describe("a command the person typed", () => {
  test("is a block from its prompt, with its line, its end and how long it ran", () => {
    const applied = run(
      START,
      at(prompt(1), 4),
      at(input),
      at(command("make"), 4, 2),
      at(end(2), 9),
    );
    const { state, ended, changed, placed } = last(applied);
    expect(state.blocks).toHaveLength(1);
    expect(state.blocks[0]).toMatchObject({
      id: 1,
      cwd: "/work",
      command: { line: "make", x: 2, at: 3_000 },
      end: { exit: 2, at: 4_000 },
    });
    expect(state.failed).toBe(true);
    expect(ended).toEqual({ command: "make", exit: 2, ms: 1_000 });
    expect(changed).toBe(state.blocks[0]);
    expect(placed).toMatchObject({ block: 1, at: "end" });
    expect(state.shell.phase).toEqual({ phase: "unknown" });
  });

  test("that succeeds clears the failure of the one before", () => {
    const failed = last(
      run(START, at(prompt(1), 0), at(input), at(command("false"), 0), at(end(1), 1)),
    );
    const next = last(
      run(failed.state, at(prompt(2), 1), at(input), at(command("true"), 1), at(end(0), 2)),
    );
    expect(next.state.failed).toBe(false);
    expect(next.state.blocks.map((block) => block.id)).toEqual([1, 2]);
  });

  test("in a full-screen program's screen keeps no place, and still ends", () => {
    const applied = run(START, at(prompt(1)), at(input), at(command("vim")), at(end(0)));
    expect(applied.every((each) => each.placed === undefined)).toBe(true);
    expect(last(applied).ended).toMatchObject({ command: "vim", exit: 0 });
    expect(last(applied).state.blocks[0]).not.toHaveProperty("command");
  });
});

describe("a prompt", () => {
  test("starts a block in its folder with no line entered", () => {
    const entered: Marked = { ...START, shell: { ...FRESH, entered: true } };
    const { state, placed } = last(run(entered, at(prompt(3, "/tmp"), 7)));
    expect(state.shell).toMatchObject({
      entered: false,
      phase: { phase: "prompt", generation: 3 },
    });
    expect(state.blocks).toMatchObject([{ id: 1, cwd: "/tmp" }]);
    expect(placed).toMatchObject({ block: 1, at: "prompt", x: 0 });
  });

  test("drops commands wholly scrolled away, keeping the one the shell was at", () => {
    const first = at(prompt(1), 0);
    const second = at(prompt(2), 5);
    const before = last(run(START, first, at(input), at(command("a"), 0), at(end(0), 1), second));
    (first.marker as ReturnType<typeof marker>).gone();
    for (const block of before.state.blocks)
      for (const each of [block.command?.marker, block.end?.marker])
        (each as ReturnType<typeof marker> | undefined)?.gone();
    (second.marker as ReturnType<typeof marker>).gone();
    const after = last(run(before.state, at(prompt(3), 9)));
    // Block 1 is gone with its marks; block 2, the last, stays though its mark went.
    expect(after.state.blocks.map((block) => block.id)).toEqual([2, 3]);
    expect(after.state.numbered).toBe(3);
  });

  test("over a command that never ended loses that command, and starts the order again", () => {
    const { waiting, finished } = dispatching();
    const from: Marked = { ...START, runs: new Map([["p1", waiting]]) };
    const applied = run(
      from,
      at(prompt(1), 0),
      at(input),
      at(command("sleep 9", "p1"), 0),
      at(prompt(2), 3),
    );
    const lost = last(applied);
    told(lost);
    expect(lost.outOfOrder).toBe(true);
    expect(finished()).toBeDefined();
    expect(lost.state.runs.get("p1")).toEqual({
      state: "finished",
      block: 1,
      outcome: { kind: "unknown" },
    });
    expect(lost.state.shell.phase).toMatchObject({ phase: "prompt", generation: 2 });
    expect(lost.state.blocks.map((block) => block.id)).toEqual([1, 2]);
  });
});

describe("a dispatched run", () => {
  test("starts with its command's mark, and whoever sent it hears", () => {
    const { waiting, taken } = dispatching({ name: "Claude" });
    const from: Marked = { ...START, runs: new Map([["p1", waiting]]) };
    const started = last(run(from, at(prompt(1), 0), at(input), at(command("ls", "p1"), 0, 2)));
    expect(taken()).toBeUndefined();
    told(started);
    expect(taken()).toMatchObject({ kind: "started" });
    expect(started.state.runs.get("p1")).toMatchObject({ state: "running", block: 1 });
    expect(started.state.blocks[0]).toMatchObject({ run: "p1", by: { name: "Claude" } });
  });

  test("finishes with its end's status", () => {
    const { waiting, finished } = dispatching();
    const from: Marked = { ...START, runs: new Map([["p1", waiting]]) };
    const applied = run(
      from,
      at(prompt(1), 0),
      at(input),
      at(command("ls", "p1"), 0),
      at(end(3), 1),
    );
    for (const each of applied) told(each);
    expect(finished()).toEqual({ kind: "ended", exit: 3 });
    expect(last(applied).state.runs.get("p1")).toEqual({
      state: "finished",
      block: 1,
      outcome: { kind: "ended", exit: 3 },
    });
  });

  test("the shell refuses is finished with nothing run", () => {
    const { waiting, taken } = dispatching();
    const from: Marked = { ...START, runs: new Map([["p1", waiting]]) };
    const refused = applyMark(from, at({ kind: "refused", run: "p1", why: "line" }), 0);
    told(refused);
    expect(taken()).toEqual({ kind: "refused", why: "line" });
    expect(refused.state.runs.get("p1")).toEqual({
      state: "finished",
      outcome: { kind: "refused", why: "line" },
    });
  });

  test("Terminal never sent, or that already runs, is left as it is by a refusal", () => {
    const stray = applyMark(START, at({ kind: "refused", run: "p9", why: "drift" }), 0);
    expect(stray.state).toBe(START);
    const finished = Effect.runSync(Deferred.make<Finish>());
    const running: Run = { state: "running", block: 1, finished };
    const from: Marked = { ...START, runs: new Map([["p1", running]]) };
    const refused = applyMark(from, at({ kind: "refused", run: "p1", why: "line" }), 0);
    told(refused);
    expect(refused.state).toBe(from);
    expect(heard(finished)).toBeUndefined();
  });

  test("of another command's mark isn't started by it", () => {
    const { waiting, taken } = dispatching();
    const from: Marked = { ...START, runs: new Map([["p1", waiting]]) };
    const typed = last(run(from, at(prompt(1), 0), at(input), at(command("ls"), 0)));
    told(typed);
    expect(taken()).toBeUndefined();
    expect(typed.state.runs.get("p1")).toBe(waiting);
    expect(typed.state.blocks[0]).not.toHaveProperty("run");
  });
});

test("a hello says what the integration takes, and moves nothing else", () => {
  const marks = applyMark(START, at({ kind: "hello", shell: "zsh", dispatch: false }), 0);
  expect(marks.state).toEqual({ ...START, shell: { ...FRESH, integration: "marks" } });
  const all = applyMark(START, at({ kind: "hello", shell: "zsh", dispatch: true }), 0);
  expect(all.state.shell.integration).toBe("dispatch");
  // One that comes after its time was up still counts.
  const silent: Marked = { ...START, shell: { ...FRESH, integration: "silent" } };
  const late = applyMark(silent, at({ kind: "hello", shell: "zsh", dispatch: true }), 0);
  expect(late.state.shell.integration).toBe("dispatch");
});

test("a mark out of order breaks the phase until the next prompt, and places nothing", () => {
  const broken = applyMark(START, at(end(0), 3), 0);
  expect(broken).toMatchObject({
    outOfOrder: true,
    state: { shell: { phase: { phase: "unknown" } } },
  });
  expect(broken.placed).toBeUndefined();
  expect(broken.state.blocks).toEqual([]);
});

test("when a shell is gone, what it was sent or ran is unknown, and what finished stays", () => {
  const sending = dispatching();
  const ran = Effect.runSync(Deferred.make<Finish>());
  const done: Run = { state: "finished", outcome: { kind: "ended", exit: 0 } };
  const runs = new Map<string, Run>([
    ["waiting", sending.waiting],
    ["running", { state: "running", block: 4, finished: ran }],
    ["done", done],
  ]);
  const after = settled(runs);
  Effect.runSync(Effect.all(after.tell, { discard: true }));
  expect(sending.taken()).toEqual({ kind: "unknown" });
  expect(heard(ran)).toEqual({ kind: "unknown" });
  expect(Object.fromEntries(after.runs)).toEqual({
    waiting: { state: "finished", outcome: { kind: "unknown" } },
    running: { state: "finished", block: 4, outcome: { kind: "unknown" } },
    done,
  });
});

test("only so many runs are remembered: the oldest finished go first", () => {
  let runs: ReadonlyMap<string, Run> = new Map();
  const { waiting } = dispatching();
  runs = recorded(runs, "kept-waiting", waiting);
  for (let n = 0; n < 205; n++)
    runs = recorded(runs, `r${n}`, { state: "finished", outcome: { kind: "unknown" } });
  expect(runs.size).toBe(200);
  expect(runs.has("kept-waiting")).toBe(true);
  expect(runs.has("r0")).toBe(false);
  expect(runs.has("r204")).toBe(true);
});
