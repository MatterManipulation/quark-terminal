// A terminal's log: numbered steps, kept within bounds, read from where a
// pane left off.

import { expect, test } from "vitest";
import {
  ANSWER_CHARS,
  appended,
  CARRIED_CHARS,
  carried,
  EMPTY,
  LOG_CHARS,
  LOG_STEPS,
  type Log,
  since,
} from "../src/log.js";

const printed = (log: Log, data: string) =>
  appended(log, (seq) => ({ kind: "printed", seq, data, marks: [], blocks: [] }));
const cleared = (log: Log) => appended(log, (seq) => ({ kind: "clear", seq }));

test("each step takes the next number, and a pane reads those after its own", () => {
  const log = cleared(printed(printed(EMPTY, "one"), "two"));
  expect(log.seq).toBe(3);
  expect(since(log, 1)).toEqual([
    { kind: "printed", seq: 2, data: "two", marks: [], blocks: [] },
    { kind: "clear", seq: 3 },
  ]);
  expect(since(log, 3)).toEqual([]);
});

test("a pane ahead of the log, as after Terminal restarts, is told to start again", () => {
  expect(since(printed(EMPTY, "one"), 2)).toBeUndefined();
});

test("past its step bound the oldest go, and a pane that needs them starts again", () => {
  let log = EMPTY;
  for (let n = 0; n < LOG_STEPS + 2; n++) log = cleared(log);
  expect(log.steps).toHaveLength(LOG_STEPS);
  expect(log.steps[0]?.seq).toBe(3);
  // Step 2 is gone: a pane at 1 can't be given what follows it.
  expect(since(log, 1)).toBeUndefined();
  expect(since(log, 2)?.[0]?.seq).toBe(3);
});

test("past its size bound the oldest go, however few steps there are", () => {
  const half = "x".repeat(LOG_CHARS / 2);
  const log = printed(printed(printed(EMPTY, half), half), "y");
  expect(log.steps.map((step) => step.seq)).toEqual([2, 3]);
  expect(since(log, 0)).toBeUndefined();
});

test("a step larger than the log holds is not kept: the pane takes the screen instead", () => {
  const log = printed(EMPTY, "x".repeat(LOG_CHARS + 1));
  expect(log).toMatchObject({ seq: 1, steps: [], chars: 0 });
  expect(since(log, 0)).toBeUndefined();
});

test("one answer carries steps up to its bound, and always at least one", () => {
  const large = "x".repeat(ANSWER_CHARS - 2);
  const log = printed(printed(printed(EMPTY, large), "next"), "last");
  // The second would pass the bound beside the first: it waits for the next answer.
  expect(since(log, 0)?.map((step) => step.seq)).toEqual([1]);
  expect(since(log, 1)?.map((step) => step.seq)).toEqual([2, 3]);
  const huge = printed(EMPTY, "x".repeat(ANSWER_CHARS * 2));
  expect(since(huge, 0)?.map((step) => step.seq)).toEqual([1]);
});

test("a feed carries the steps after a number, all of them or none", () => {
  const log = cleared(printed(printed(EMPTY, "one"), "two"));
  expect(carried(log, 1)).toEqual(since(log, 1));
  expect(carried(log, 3)).toEqual([]);
  expect(carried(printed(log, "x".repeat(CARRIED_CHARS)), 1)).toEqual([]);
  // Many tiny steps are no small feed either.
  let tiny = EMPTY;
  for (let n = 0; n < 20; n++) tiny = printed(tiny, ".");
  expect(carried(tiny, 0)).toEqual([]);
  expect(carried(tiny, 18).map((step) => step.seq)).toEqual([19, 20]);
});
