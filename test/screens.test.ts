// The screens folder when a keeping is killed or fails at any of its steps:
// what is read then is the screen as it was before or as it is after, whole,
// and nothing else of it stays on the disk.

import { readdir, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { beforeEach, vi } from "vitest";
import { type Kept, openScreens, type Screens } from "../src/screens.js";
import { homeWith } from "./fixtures.js";

/** What the disk does from now on: its `at`th change is not made, or half
 * made, and none after it is when the process was `killed`. */
const disk = vi.hoisted(() => ({
  changes: 0,
  at: Number.POSITIVE_INFINITY,
  half: false,
  killed: false,
  /** What was written or named and is only promised to the disk. */
  unflushed: [] as string[],
  /** What of that a later step counted on. */
  countedOn: [] as string[],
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
  // Flushing is noted, not done: no test cuts the power.
  const noted =
    (write: Write): Write =>
    (path, data, options) => {
      if (!options?.flush) disk.unflushed.push(path);
      return write(path, data, { ...options, flush: false });
    };
  const counting =
    <A extends unknown[], B>(work: (...args: A) => Promise<B>) =>
    (...args: A) => {
      disk.countedOn.push(...disk.unflushed);
      return work(...args);
    };
  const named = (from: string, to: string) => {
    if (to.endsWith(".change")) disk.unflushed.push(`the name ${to}`);
    return real.rename(from, to);
  };
  const folder = {
    sync: async () => {
      disk.unflushed = disk.unflushed.filter((each) => !each.startsWith("the name "));
    },
    close: async () => {},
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
    truncate: stopping(counting(real.truncate)),
    rename: stopping(counting(named)),
    rm: stopping(counting(real.rm)),
    open: stopping(async () => folder),
  };
});

const works = { changes: 0, at: Number.POSITIVE_INFINITY, half: false, killed: false };
beforeEach(() => {
  Object.assign(disk, works);
});

const LINES = "line 日本\r\n".repeat(40);
const BEFORE = `${LINES}$ typed secret`;
/** What a screen is then, none when too large to keep, and over how much of
 * that one it is kept. */
type Save = readonly [string | undefined, number];
const PART = [`${LINES}new\r\n$ 日本`, Buffer.byteLength(LINES)] as const;
const TOO_LARGE: Save = [undefined, 0];
const SAVES: Record<string, Save> = {
  "its new lines and screen": PART,
  "the whole of it": [`${"other\r\n".repeat(50)}$ 日本`, 0],
  "that it is too large": TOO_LARGE,
};
const AGAIN: Save = [`${"again\r\n".repeat(45)}$ `, 0];

const textOf = (bytes: string, over: number) => Buffer.from(bytes).subarray(over).toString("utf8");
const keepAs = (screens: Screens, [after, over]: Save) =>
  screens.keep("t0", after === undefined ? undefined : textOf(after, over), over);
/** What is read once it is kept. */
const readOf = ([after]: Save): Kept =>
  after === undefined ? { kind: "too-large" } : { kind: "screen", data: after };
const KEPT_BEFORE = readOf([BEFORE, 0]);

/** Everything in `folder`, and its files' names. */
const everythingIn = (folder: string) =>
  Effect.promise(async () => {
    const names = await readdir(folder);
    const texts = await Promise.all(names.map((name) => readFile(join(folder, name), "utf8")));
    return { names, text: texts.join("") };
  });

/** A screen kept over BEFORE, the disk stopping as `stop` says, then `next`
 * as it says. Answers what Matter reads when it starts again, what is there
 * beside the mark of one too large, and how many changes the keeping took. */
const keptThrough = (
  save: Save,
  stop: Partial<typeof disk>,
  next?: readonly [Save, Partial<typeof disk>],
) =>
  Effect.gen(function* () {
    Object.assign(disk, works);
    const folder = yield* homeWith();
    const screens = yield* openScreens(folder);
    yield* screens.keep("t0", BEFORE, 0);
    Object.assign(disk, works, stop);
    const done = yield* keepAs(screens, save);
    let changes = disk.changes;
    if (next) {
      Object.assign(disk, works, next[1]);
      yield* keepAs(screens, next[0]);
      changes = disk.changes;
    }
    Object.assign(disk, works);
    const read = yield* (yield* openScreens(folder)).read("t0");
    const { names, text } = yield* everythingIn(folder);
    return { done, changes, read, names: names.filter((name) => name !== "t0.too-large"), text };
  });

const ways = [false, true].flatMap((killed) => [false, true].map((half) => ({ killed, half })));

it.effect.each(Object.entries(SAVES))("killed or failed at any step of keeping %s", ([, save]) =>
  Effect.gen(function* () {
    const whole = yield* keptThrough(save, {});
    expect(whole).toMatchObject({ done: true, read: readOf(save), names: ["t0.ans"] });
    for (const way of ways)
      for (let at = 1; at <= whole.changes; at++) {
        const { read, names, text } = yield* keptThrough(save, { at, ...way });
        expect([KEPT_BEFORE, readOf(save)], `${at} of ${whole.changes}`).toContainEqual(read);
        // Only that one is there: no part of a file, nothing erased since.
        expect(names).toEqual(["t0.ans"]);
        expect(text).toBe(read.kind === "screen" ? read.data : "");
      }
  }),
);

it.effect.each(
  Object.entries(SAVES).flatMap(([what, save]) => [
    [what, "the whole screen", save, AGAIN] as const,
    [what, "that it is too large", save, TOO_LARGE] as const,
  ]),
)("%s failed at any step, and %s kept after it killed at any of its", ([, , save, then]) =>
  Effect.gen(function* () {
    const { changes } = yield* keptThrough(save, {});
    for (let at = 1; at <= changes; at++)
      for (const half of [false, true]) {
        const next = yield* keptThrough(save, { at, half }, [then, {}]);
        expect(next).toMatchObject({ read: readOf(then), names: ["t0.ans"], text: then[0] ?? "" });
        for (let step = 1; step <= next.changes; step++) {
          const stop = { at: step, half, killed: true };
          const { read, names } = yield* keptThrough(save, { at, half }, [then, stop]);
          expect([KEPT_BEFORE, readOf(save), readOf(then)], `${at}, then ${step}`).toContainEqual(
            read,
          );
          expect(names).toEqual(["t0.ans"]);
        }
      }
  }),
);

it.effect("what a failed write held isn't left beside the screen, nor once it is removed", () =>
  Effect.gen(function* () {
    for (const save of Object.values(SAVES)) {
      const { changes } = yield* keptThrough(save, {});
      for (const way of ways)
        for (let at = 1; at <= changes; at++) {
          const folder = yield* homeWith();
          const screens = yield* openScreens(folder);
          yield* screens.keep("t0", BEFORE, 0);
          Object.assign(disk, works, { at, ...way });
          yield* keepAs(screens, save);
          const { names } = yield* everythingIn(folder);
          if (!way.killed) expect(names.filter((name) => name.endsWith(".new"))).toEqual([]);
          Object.assign(disk, works);
          yield* screens.remove("t0");
          expect((yield* everythingIn(folder)).names).toEqual([]);
        }
    }
  }),
);

it.effect("a change that still can't be finished as Terminal starts is read all the same", () =>
  Effect.gen(function* () {
    const folder = yield* homeWith();
    const screens = yield* openScreens(folder);
    yield* screens.keep("t0", BEFORE, 0);
    // The disk fills as the screen is added to its file, and stays full.
    Object.assign(disk, works, { at: 5, half: true, killed: true });
    expect(yield* keepAs(screens, PART)).toBe(false);
    Object.assign(disk, works, { at: 3, killed: true });
    const again = yield* openScreens(folder);
    Object.assign(disk, works);
    expect(yield* again.read("t0")).toEqual(readOf(PART));
  }),
);

it.effect("all a screen's keeping writes is on the disk before the next step counts on it", () =>
  Effect.gen(function* () {
    for (const save of Object.values(SAVES)) {
      disk.unflushed = [];
      disk.countedOn = [];
      yield* keptThrough(save, {});
      expect(disk).toMatchObject({ unflushed: [], countedOn: [] });
    }
  }),
);

it.effect("a screen's file cut short or gone is never filled up with what it didn't hold", () =>
  Effect.gen(function* () {
    const [after, over] = PART;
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
        expect(yield* keepAs(again, AGAIN)).toBe(true);
        expect(yield* again.read("t0")).toEqual(readOf(AGAIN));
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
    expect(yield* keepAs(screens, AGAIN)).toBe(true);
    expect(yield* screens.read("t0")).toEqual(readOf(AGAIN));
    expect((yield* everythingIn(folder)).text).not.toContain("secr");
  }),
);

it.effect("a change a power cut left without its bytes changes nothing", () =>
  Effect.gen(function* () {
    const folder = yield* homeWith();
    const [after, over] = PART;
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
