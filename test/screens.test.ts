// The screens folder when a keeping is killed or fails at any of its steps:
// what is read then is the screen as it was before or as it is after, whole,
// and nothing else of it stays on the disk.

import { readdir, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { beforeEach, vi } from "vitest";
import { openScreens } from "../src/screens.js";
import { homeWith } from "./fixtures.js";

/** What the disk does from now on: its `at`th change is not made, or half
 * made, and none after it is when the process was `killed`. */
const disk = vi.hoisted(() => ({
  changes: 0,
  at: Number.POSITIVE_INFINITY,
  half: false,
  killed: false,
  /** What was written and is only promised to the disk. */
  unflushed: [] as string[],
}));

vi.mock("node:fs/promises", async (importActual) => {
  const real = await importActual<typeof import("node:fs/promises")>();
  const stopping =
    <A extends unknown[], B>(work: (...args: A) => Promise<B>, half?: (...args: A) => Promise<B>) =>
    async (...args: A) => {
      const n = ++disk.changes;
      if (n < disk.at || (n > disk.at && !disk.killed)) return work(...args);
      if (n === disk.at && disk.half) await half?.(...args);
      throw new Error("The disk took no more.");
    };
  type Write = (
    path: string,
    data: string | Buffer,
    options?: { flush?: boolean },
  ) => Promise<void>;
  const noted =
    (write: Write): Write =>
    (path, data, options) => {
      if (!options?.flush) disk.unflushed.push(path);
      return write(path, data, options);
    };
  const halved =
    (write: Write): Write =>
    (path, data, options) =>
      write(path, Buffer.from(data).subarray(0, Buffer.byteLength(data) / 2), options);
  const [write, append] = [real.writeFile as Write, real.appendFile as Write];
  return {
    ...real,
    writeFile: stopping(noted(write), halved(write)),
    appendFile: stopping(noted(append), halved(append)),
    truncate: stopping(real.truncate),
    rename: stopping(real.rename),
    rm: stopping(real.rm),
  };
});

const works = { changes: 0, at: Number.POSITIVE_INFINITY, half: false, killed: false };
beforeEach(() => {
  Object.assign(disk, works);
});

const LINES = "line 日本\r\n".repeat(40);
const BEFORE = `${LINES}$ typed secret`;
/** How a screen is kept over that one: its text, over how much, and then. */
const SAVES = {
  "its new lines and screen": [`${LINES}new\r\n$ 日本`, Buffer.byteLength(LINES)],
  "the whole of it": [`${"other\r\n".repeat(50)}$ 日本`, 0],
} as const;
const AGAIN = `${"again\r\n".repeat(45)}$ `;

const textOf = (bytes: string, over: number) => Buffer.from(bytes).subarray(over).toString("utf8");

/** Everything in `folder`, and its files' names. */
const everythingIn = (folder: string) =>
  Effect.promise(async () => {
    const names = await readdir(folder);
    const texts = await Promise.all(names.map((name) => readFile(join(folder, name), "utf8")));
    return { names, text: texts.join("") };
  });

/** A screen kept over BEFORE, the disk stopping as `stop` says, then `next`.
 * Answers what Matter reads when it starts again, and how many changes the
 * keeping took. */
const keptThrough = (
  [after, over]: readonly [string, number],
  stop: Partial<typeof disk>,
  next?: Partial<typeof disk>,
) =>
  Effect.gen(function* () {
    Object.assign(disk, works);
    const folder = yield* homeWith();
    const screens = yield* openScreens(folder);
    yield* screens.keep("t0", BEFORE, 0);
    Object.assign(disk, works, stop);
    const done = yield* screens.keep("t0", textOf(after, over), over);
    let changes = disk.changes;
    if (next) {
      Object.assign(disk, works, next);
      yield* screens.keep("t0", AGAIN, 0);
      changes = disk.changes;
    }
    Object.assign(disk, works);
    const read = yield* (yield* openScreens(folder)).read("t0");
    return { done, changes, read, ...(yield* everythingIn(folder)) };
  });

const ways = [false, true].flatMap((killed) => [false, true].map((half) => ({ killed, half })));

it.effect.each(Object.entries(SAVES))("killed or failed at any step of keeping %s", ([, save]) =>
  Effect.gen(function* () {
    const [after] = save;
    const whole = yield* keptThrough(save, {});
    expect(whole).toMatchObject({ done: true, names: ["t0.ans"], text: after });
    for (const way of ways)
      for (let at = 1; at <= whole.changes; at++) {
        const { read, names, text } = yield* keptThrough(save, { at, ...way });
        expect([BEFORE, after], `${at} of ${whole.changes}`).toContain(
          read.kind === "screen" ? read.data : read.kind,
        );
        // Only that one is there: no part of a file, nothing erased since.
        expect(names).toEqual(["t0.ans"]);
        expect(text).toBe(read.kind === "screen" ? read.data : "");
      }
  }),
);

it.effect.each(Object.entries(SAVES))(
  "%s failed at any step, and the whole screen kept after it killed at any of its",
  ([, save]) =>
    Effect.gen(function* () {
      const { changes } = yield* keptThrough(save, {});
      for (let at = 1; at <= changes; at++)
        for (const half of [false, true]) {
          const next = yield* keptThrough(save, { at, half }, {});
          expect(next).toMatchObject({ names: ["t0.ans"], text: AGAIN });
          for (let then = 1; then <= next.changes; then++) {
            const stop = { at: then, half, killed: true };
            const { read, names } = yield* keptThrough(save, { at, half }, stop);
            expect([BEFORE, save[0], AGAIN], `${at}, then ${then}`).toContain(
              read.kind === "screen" ? read.data : read.kind,
            );
            expect(names).toEqual(["t0.ans"]);
          }
        }
    }),
);

it.effect("a change that still can't be finished as Terminal starts is read all the same", () =>
  Effect.gen(function* () {
    const folder = yield* homeWith();
    const [after, over] = SAVES["its new lines and screen"];
    const screens = yield* openScreens(folder);
    yield* screens.keep("t0", BEFORE, 0);
    // The disk fills as the screen is added to its file, and stays full.
    Object.assign(disk, works, { at: 4, half: true, killed: true });
    expect(yield* screens.keep("t0", textOf(after, over), over)).toBe(false);
    Object.assign(disk, works, { at: 2, killed: true });
    const again = yield* openScreens(folder);
    Object.assign(disk, works);
    expect(yield* again.read("t0")).toEqual({ kind: "screen", data: after });
  }),
);

it.effect("all a screen's keeping writes is on the disk before the next step counts on it", () =>
  Effect.gen(function* () {
    for (const save of Object.values(SAVES)) {
      disk.unflushed = [];
      yield* keptThrough(save, {});
      expect(disk.unflushed).toEqual([]);
    }
  }),
);

it.effect("a screen's file cut short or gone is never filled up with what it didn't hold", () =>
  Effect.gen(function* () {
    const [after, over] = SAVES["its new lines and screen"];
    const data = textOf(after, over);
    const half = "line 日本\r\n".repeat(20);
    for (const left of [half, undefined])
      for (const diskDies of [false, true]) {
        const folder = yield* homeWith();
        const file = join(folder, "t0.ans");
        const screens = yield* openScreens(folder);
        yield* screens.keep("t0", BEFORE, 0);
        yield* Effect.promise(() =>
          left === undefined ? rm(file) : truncate(file, Buffer.byteLength(left)),
        );
        const damaged = yield* everythingIn(folder);
        // As Terminal runs nothing is added to it: the terminal has all of it.
        expect(yield* screens.keep("t0", data, over)).toBe(false);
        expect(yield* everythingIn(folder)).toEqual(damaged);
        // As it starts, what is really there and the change are all there is.
        yield* Effect.promise(() =>
          writeFile(join(folder, "t0.change"), `${over} ${Buffer.byteLength(data)}\n${data}`),
        );
        Object.assign(disk, works, diskDies && { at: 1, killed: true });
        const again = yield* openScreens(folder);
        const read = yield* again.read("t0");
        Object.assign(disk, works);
        expect(read).toEqual({ kind: "screen", data: `${left ?? ""}${data}` });
        if (!diskDies) expect((yield* everythingIn(folder)).names).toEqual(["t0.ans"]);
        expect(yield* again.keep("t0", AGAIN, 0)).toBe(true);
        expect(yield* again.read("t0")).toEqual({ kind: "screen", data: AGAIN });
      }
  }),
);

it.effect("a screen kept by an earlier version is read, and then kept over", () =>
  Effect.gen(function* () {
    const folder = yield* homeWith();
    // All of it in one file, as it has always been; what it was midway through is gone.
    yield* Effect.promise(() => writeFile(join(folder, "t0.ans"), BEFORE));
    yield* Effect.promise(() => writeFile(join(folder, "t0.ans.new"), "half a secr"));
    yield* Effect.promise(() => writeFile(join(folder, "t1.too-large"), ""));
    const screens = yield* openScreens(folder);
    expect(yield* screens.read("t0")).toEqual({ kind: "screen", data: BEFORE });
    expect(yield* screens.read("t1")).toEqual({ kind: "too-large" });
    expect(yield* screens.read("t2")).toEqual({ kind: "none" });
    expect(yield* screens.keep("t0", AGAIN, 0)).toBe(true);
    expect(yield* screens.read("t0")).toEqual({ kind: "screen", data: AGAIN });
    expect((yield* everythingIn(folder)).text).not.toContain("secr");
  }),
);

it.effect("a change a power cut left without its bytes changes nothing", () =>
  Effect.gen(function* () {
    const folder = yield* homeWith();
    const [after, over] = SAVES["its new lines and screen"];
    const size = Buffer.byteLength(textOf(after, over));
    for (const left of ["", "\0".repeat(40), `${over} ${size}\nnew`, `0 ${size}\n`]) {
      yield* Effect.promise(() => writeFile(join(folder, "t0.ans"), BEFORE));
      yield* Effect.promise(() => writeFile(join(folder, "t0.change"), left));
      const screens = yield* openScreens(folder);
      expect(yield* screens.read("t0")).toEqual({ kind: "screen", data: BEFORE });
      expect((yield* everythingIn(folder)).names).toEqual(["t0.ans"]);
    }
  }),
);
