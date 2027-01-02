// The last rows of a terminal's screen as a phone's list draws them: read from
// the terminal's twin with their colours, and followed a second apart at
// most. No shell runs: time is the test's.

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import { GLIMPSE_CELLS, GLIMPSE_PACE_MS, glimpseOf, glimpsing } from "../src/glimpse.js";
import type { Glimpse } from "../src/model.js";
import { idle } from "./fixtures.js";

/** What the list draws of a terminal, 100 by 30, that printed `text`. */
const printed = (text: string) =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    if (text) yield* terminal.print(text);
    return glimpseOf(terminal);
  });
const textOf = ({ rows }: Glimpse) => rows.map((row) => row.map(({ text }) => text).join(""));

it.effect("the last three rows with something on them, blank ones left out", () =>
  Effect.gen(function* () {
    const glimpse = yield* printed("one\r\ntwo\r\n\r\n   \r\nthree\r\n\r\nfour\r\n\r\n");
    expect(textOf(glimpse)).toEqual(["two", "three", "four"]);
  }),
);

it.effect("a bare prompt is that one row, and a terminal with nothing on it none", () =>
  Effect.gen(function* () {
    expect(textOf(yield* printed("~ $ "))).toEqual(["~ $"]);
    const cleared = "old\r\n\x1b[2J\x1b[H~ $ ";
    expect(textOf(yield* printed(cleared))).toEqual(["~ $"]);
    expect(yield* printed("")).toEqual({ rows: [] });
  }),
);

it.effect("each run of a row has its program's colours and strokes", () =>
  Effect.gen(function* () {
    const text =
      "\x1b[32mok\x1b[0m plain \x1b[1;4;38;5;208mloud\x1b[0m\x1b[38;2;1;2;255;48;5;4mrgb\x1b[0m\x1b[7;2mbar \x1b[0m  ";
    const { rows } = yield* printed(text);
    expect(rows).toEqual([
      [
        { text: "ok", fg: 2 },
        { text: " plain " },
        { text: "loud", fg: 208, bold: true, underline: true },
        { text: "rgb", fg: "#0102ff", bg: 4 },
        // Its last space is the bar's; the plain ones after it are nothing.
        { text: "bar ", dim: true, inverse: true },
      ],
    ]);
  }),
);

it.effect("wide letters stay whole, what a program hides isn't sent, a long row is cut", () =>
  Effect.gen(function* () {
    const wide = "日本語 🚀 done";
    const hidden = "key \x1b[8msecret\x1b[0m.";
    const terminal = yield* idle();
    yield* terminal.resize("pane-one", GLIMPSE_CELLS + 60, 30);
    yield* terminal.print(`${wide}\r\n${hidden}\r\n${"x".repeat(GLIMPSE_CELLS + 40)}`);
    expect(textOf(glimpseOf(terminal))).toEqual([wide, "key       .", "x".repeat(GLIMPSE_CELLS)]);
  }),
);

it.effect("a full-screen program's last rows are its own screen's, not what is under it", () =>
  Effect.gen(function* () {
    const vim = "shell\r\n\x1b[?1049h\x1b[Hone\r\ntwo\r\n~\x1b[30;1H\x1b[7m NORMAL \x1b[0m";
    expect(textOf(yield* printed(vim))).toEqual(["two", "~", " NORMAL "]);
  }),
);

it.effect("followed, it changes a second apart at most, to the newest", () =>
  Effect.gen(function* () {
    const terminal = yield* idle();
    yield* terminal.print("$ ");
    const heard = yield* Queue.unbounded<string[]>();
    yield* Effect.forkChild(
      glimpsing(terminal, (now) => Queue.offer(heard, textOf(now))),
      { startImmediately: true },
    );
    yield* TestClock.adjust(0);
    expect(yield* Queue.takeAll(heard)).toEqual([["$"]]);
    // Printed within the second: nothing until it is over, then the newest alone.
    yield* terminal.print("\r\none");
    yield* terminal.print("\r\ntwo");
    yield* TestClock.adjust(GLIMPSE_PACE_MS - 1);
    expect(yield* Queue.size(heard)).toBe(0);
    yield* TestClock.adjust(1);
    expect(yield* Queue.takeAll(heard)).toEqual([["$", "one", "two"]]);
  }),
);
