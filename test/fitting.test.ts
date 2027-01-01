// How much of a long history a kept or sent screen holds: as much as fits,
// found without drawing much more than that, and drawn as one screen.

import { expect, it } from "@effect/vitest";
import { QUARK_LIMITS } from "@matter/sdk";
import * as Effect from "effect/Effect";
import { screenWithin } from "../src/screen.js";
import { makeTwin, type Twin } from "../src/twin.js";

const MOST = (QUARK_LIMITS.resultBytes * 3) / 4;
const bytes = (data: string) => Buffer.byteLength(JSON.stringify(data));

/** Halved until it fits, from all of it: the least to compare with. */
const halved = ({ serializer, xterm }: Twin) => {
  for (let kept = xterm.buffer.normal.baseY; ; kept = Math.floor(kept / 2)) {
    const data = serializer.serialize({ scrollback: kept });
    if (bytes(data) <= MOST) return kept;
    if (kept === 0) return undefined;
  }
};

/** What is kept of `twin`: its text, its lines above the screen, and the
 * lines drawn to find it, in so many drawings but the one measured. */
const fitted = (twin: Twin) => {
  const { serializer, xterm } = twin;
  const { baseY } = xterm.buffer.normal;
  let drawn = 0;
  let kept = 0;
  let times = 0;
  const serialize: typeof serializer.serialize = (options) => {
    const { range, scrollback = baseY } = options ?? {};
    if (range) drawn += Number(range.end) - Number(range.start) + 1;
    else {
      kept = Math.min(scrollback, baseY);
      times++;
      drawn += kept + xterm.rows;
    }
    return serializer.serialize(options);
  };
  const data = screenWithin({
    xterm,
    serializer: Object.assign(Object.create(serializer), { serialize }),
  });
  return { data, kept, drawn, times };
};

interface Shape {
  readonly cols?: number;
  readonly rows?: number;
  readonly scrollback?: number;
}

const holding = (text: string, { cols = 100, rows = 30, scrollback = 20_000 }: Shape = {}) =>
  Effect.tap(makeTwin(cols, rows, scrollback), (twin) => twin.write(text));

const lines = (count: number, line: (at: number) => string) =>
  Array.from({ length: count }, (_, at) => `${line(at)}\r\n`).join("");

const short = (at: number) => `${at} short`;
/** Every cell a colour of its own. */
const dense = (at: number) =>
  `${Array.from({ length: 90 }, (_, x) => `\x1b[38;2;${x};${at % 256};9mx`).join("")}\x1b[0m`;
const coloured = (at: number) =>
  `${at} ${Array.from({ length: 12 }, (_, x) => `\x1b[3${(at + x) % 8}mwords\x1b[0m`).join(" ")}`;

/** Colours a diff or a prompt leaves on: long to set, and set once. */
const HELD = "\x1b[38;2;210;255;210;48;2;118;148;118;1;3;4m";

/** It fits, is what one drawing of its lines gives, and took little more:
 * `most` times what is kept, and the screen for each drawing. */
const expectFitted = (twin: Twin, most = 1.15) => {
  const { data, kept, drawn } = fitted(twin);
  if (data === undefined) throw new Error("Nothing was kept");
  expect(bytes(data)).toBeLessThanOrEqual(MOST);
  expect(data).toBe(twin.serializer.serialize({ scrollback: kept }));
  expect(drawn).toBeLessThanOrEqual(most * kept + 4 * twin.xterm.rows + 20);
  return kept;
};

it.effect.each([
  ["coloured lines", lines(20_000, coloured)],
  ["short lines, then dense ones", lines(19_500, short) + lines(500, dense)],
  ["dense lines, then short ones", lines(8_000, dense) + lines(500, short)],
  ["a dense line in every ten", lines(20_000, (at) => (at % 10 === 0 ? dense(at) : short(at)))],
  ["pictures between short lines", lines(20_000, (at) => (at % 500 < 40 ? dense(at) : short(at)))],
  ["one line that never ends", '{"id":1,"name":"abc"},'.repeat(150_000)],
  ["wide characters", lines(20_000, () => "漢字かな交じり文".repeat(6))],
] as const)("%s: as much history as fits is kept, and little more drawn", ([name, text]) =>
  Effect.gen(function* () {
    const twin = yield* holding(text);
    // Of large pictures too many lines are taken, now and then: drawn twice.
    expect(
      expectFitted(twin, name.startsWith("pictures") ? 2.6 : undefined),
    ).toBeGreaterThanOrEqual(0.85 * (halved(twin) ?? 0));
  }),
);

it.effect.each([
  ["short lines", lines(20_000, short)],
  ["empty lines", lines(20_000, () => "")],
  ["less than a screen", "$ "],
  [
    "colours held over many lines",
    lines(20_000, (at) => `${at % 100 ? "" : HELD}  const value = ${at};`),
  ],
  [
    "a coloured prompt under short lines",
    `${lines(20_000, (at) => short(at).padEnd(95, "."))}${HELD}$ `,
  ],
] as const)("%s: a history that fits is kept whole", ([, text]) =>
  Effect.gen(function* () {
    const twin = yield* holding(text);
    expect(expectFitted(twin)).toBe(twin.xterm.buffer.normal.baseY);
  }),
);

it.effect.each([
  [20, 1],
  [20, 2],
  [100, 1],
  [100, 10],
] as const)(
  "output that repeats every %i lines, %i of them dense, keeps as much",
  ([every, many]) =>
    Effect.gen(function* () {
      for (let place = 0; place < every; place += every / 10) {
        const text = lines(20_000, (at) =>
          (at + place) % every < many ? dense(at) : coloured(at),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const twin = yield* holding(text);
            // Now and then drawn once more, a little less of it.
            const kept = expectFitted(twin, 2.6);
            expect(kept, `at ${place}`).toBeGreaterThanOrEqual(0.85 * (halved(twin) ?? 0));
          }),
        );
      }
    }),
);

it.effect("random histories keep 85% of what halving keeps, or more", () =>
  Effect.gen(function* () {
    let seed = 11;
    const below = (most: number) => {
      seed = (seed * 16_807) % 2_147_483_647;
      return seed % most;
    };
    const kinds = [
      () => "",
      () => "a".repeat(below(200)),
      () => "漢字".repeat(below(60)),
      () => `\x1b[4${below(8)}m\x1b[Kfilled\x1b[0m`,
      () => `\x1b[3${below(8)}m${"b".repeat(below(100))}`,
      () => "c".repeat(below(10_000)),
      coloured,
      dense,
    ];
    for (let history = 0; history < 12; history++) {
      const run = 1 + below(600);
      let text = "";
      while (text.length < 8_000_000) {
        const kind = kinds[below(kinds.length)] ?? short;
        text += lines(1 + below(run), kind);
      }
      yield* Effect.scoped(
        Effect.gen(function* () {
          const size = { cols: 40 + below(200), rows: 20 + below(40) };
          const twin = yield* holding(text, { ...size, scrollback: 3_000 + below(17_000) });
          const least = 0.85 * (halved(twin) ?? 0);
          expect(expectFitted(twin), `history ${history}`).toBeGreaterThanOrEqual(least);
        }),
      );
    }
  }),
);

it.effect("a full-screen program's screen takes its room from the history", () =>
  Effect.gen(function* () {
    const screen = lines(99, dense);
    const text = `${lines(20_000, coloured)}\x1b[?1049h${screen}`;
    const twin = yield* holding(text, { rows: 100 });
    const kept = expectFitted(twin);
    expect(kept).toBeGreaterThan(0);
    yield* twin.write("\x1b[?1049l");
    expect(expectFitted(twin)).toBeGreaterThan(kept);
  }),
);

it.effect("with no scrollback the screen alone is kept", () =>
  Effect.gen(function* () {
    const twin = yield* holding(lines(1_000, coloured), { scrollback: 0 });
    expect(expectFitted(twin)).toBe(0);
    expect(fitted(twin).data).toContain("999 ");
  }),
);

it.effect("a screen too large by itself is found out without drawing its history", () =>
  Effect.gen(function* () {
    const wide = (at: number) =>
      Array.from({ length: 1_000 }, (_, x) => `\x1b[38;2;${x % 256};${at % 256};9mx`).join("");
    const twin = yield* holding(lines(1_000, wide), { cols: 1_000, rows: 200 });
    const { data, drawn } = fitted(twin);
    expect(data).toBeUndefined();
    expect(drawn).toBeLessThanOrEqual(2 * 200 + 20);
  }),
);

it.effect("a screen that leaves little room has what fits in it", () =>
  Effect.gen(function* () {
    const wide = (at: number) =>
      Array.from({ length: 690 }, (_, x) => `\x1b[38;2;${x % 256};${at % 256};9mx`).join("");
    const twin = yield* holding(lines(1_000, short) + lines(199, wide), { cols: 1_000, rows: 200 });
    const { data, kept } = fitted(twin);
    expect(bytes(data ?? "")).toBeGreaterThan(0.9 * MOST);
    expect(kept).toBe(twin.xterm.buffer.normal.baseY);
  }),
);

it.effect("heavy lines the measuring missed take a few drawings, not one for every few lines", () =>
  Effect.gen(function* () {
    // One line that nearly fills the limit, accents on one cell, near the end.
    const heavy = `${"a".padEnd(1 + MOST / 2.02, "\u0301")}\r\n`;
    const text = `${lines(19_000, short)}${heavy}${lines(38, short)}`;
    const twin = yield* holding(text);
    expect(fitted(twin).times).toBeLessThanOrEqual(17);
  }),
);
