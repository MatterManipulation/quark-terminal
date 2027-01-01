// A terminal's screen on disk as it prints: its new lines and its screen take
// the place of the screen kept, which reads back as the terminal shows it, and
// what it no longer shows isn't left there. On the test's clock, in a folder
// of its own.

import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { CHECKPOINT_MS } from "../src/held.js";
import { openScreens, type Screens } from "../src/screens.js";
import type { Terminal } from "../src/terminal.js";
import { makeTwin, type Twin } from "../src/twin.js";
import { homeWith } from "./fixtures.js";
import { atPromptOf, registryOn, staying } from "./registry-on.js";

/** Lines enough to scroll, with colours and one that wraps. */
const HISTORY = Array.from(
  { length: 30 },
  (_, n) => `\x1b[3${n % 8}mline ${n}\x1b[0m ${n % 7 === 0 ? "wraps ".repeat(20) : ""}\r\n`,
).join("");

/** A terminal at its prompt under some history, 80 by 10, its screen kept
 * once. `saved` lets what it printed since be kept, and answers how, and the
 * file then. */
const kept = Effect.gen(function* () {
  const folder = yield* homeWith();
  const onDisk = yield* openScreens(folder);
  const wrote = yield* Queue.unbounded<"whole" | "redrawn" | "failed">();
  const screens: Screens = {
    ...onDisk,
    keep: (id, screen, over) =>
      Effect.tap(onDisk.keep(id, screen, over), (done) =>
        Queue.offer(wrote, done ? (over > 0 ? "redrawn" : "whole") : "failed"),
      ),
  };
  const { terminals, home, list, scope, beforeWrite } = yield* registryOn(
    staying,
    undefined,
    undefined,
    screens,
  );
  const { id } = yield* terminals.create(home);
  const terminal = yield* terminals.need(id);
  yield* atPromptOf(terminal);
  yield* terminal.print(`${HISTORY.repeat(8)}$ `);
  const file = join(folder, `${id}.ans`);
  const saved = Effect.gen(function* () {
    yield* TestClock.adjust(CHECKPOINT_MS);
    const how = yield* Queue.take(wrote);
    return { how, data: yield* Effect.promise(() => readFile(file, "utf8").catch(() => "")) };
  });
  expect((yield* saved).how).toBe("whole");
  const size = Effect.map(list.get, ({ terminals: [one] }) => [one?.cols, one?.rows]);
  /** Nothing is tried for a while with nothing more printed. */
  const left = Effect.gen(function* () {
    for (let n = 0; n < 5; n++) {
      yield* TestClock.adjust(CHECKPOINT_MS);
      // The disk keeps its own time.
      yield* Effect.promise(() => setTimeout(20));
    }
    expect(yield* Queue.size(wrote)).toBe(0);
  });
  return { terminal, file, saved, left, size, scope, beforeWrite };
});

/** Its text, colours and cursor. */
const shownBy = ({ serializer, xterm }: Twin) => {
  const { cursorX, cursorY } = xterm.buffer.active;
  return { text: serializer.serialize(), cursorX, cursorY };
};

/** A kept screen reads back as `terminal` shows it. */
const readsBack = (data: string, { twin }: Terminal) =>
  Effect.gen(function* () {
    const again = yield* makeTwin(
      twin.xterm.cols,
      twin.xterm.rows,
      twin.xterm.options.scrollback ?? 0,
    );
    yield* again.write(data);
    expect(shownBy(again)).toEqual(shownBy(twin));
  });

it.effect(
  "what is printed takes the place of the screen kept, which reads back as it is shown",
  () =>
    Effect.gen(function* () {
      const { terminal, saved } = yield* kept;
      for (const printed of [
        `\x1b[31mred\r\n${"=".repeat(80)}\x1b[1;8H`,
        "here\x1b[0m \x1b[1;44mblue\x1b[0;36m\r\n",
        "\r| working\r/ working\x1b[K\x1b[3A\x1b[5Cup\x1b[9;1H日本\r\n\r\n\r\n",
        HISTORY,
        `\x1b[45m${"wide ".repeat(100)}`,
        `${"still ".repeat(300)}\x1b[0m`,
        // A line's end at the top of the screen, its start gone from there.
        `\x1b[H\x1b[M`,
        `\x1b[10;1H\r\n${HISTORY}`,
        "\x1b[2J\x1b[Hafter",
        // Coloured rows on their way into the history, a few each time.
        ...Array(5).fill(`\x1b[10;1H${"\x1b[44mblue\x1b[K\x1b[0m\r\nplain\r\n".repeat(4)}`),
        "\x1b[1;5r\x1b[5;1H\n\nin a region\x1b(0qqq\x1b(B\x1b[r",
        "\x1b[3gtabs\x1b[10;1H\x1b[20hfeeds\n\nreturn\x1b[20l",
        `\x1b[10;1H${"=".repeat(80)}`,
        "\x1b[5D!",
        "\x1b[44m\x1b[2J\x1b[3;4Hfilled with a background",
        "\x1b[9;1H\x1b[42m\x1b[K\x1b[0m\r\n\x1b[K$ under a coloured row",
        "\x1b[2J\x1b[H$ program\x1b[?1049h\x1b[3;4Hin its own screen",
        "\x1b[7;1Hpaints",
        "\x1b[?1049l",
        HISTORY,
      ]) {
        yield* terminal.print(printed);
        const { how, data } = yield* saved;
        expect(how).toBe("redrawn");
        yield* readsBack(data, terminal);
      }
      // At another size whole again, and as it was made.
      yield* terminal.resize("pane-test", 60, 12);
      const resized = yield* saved;
      expect(resized.how).toBe("whole");
      yield* readsBack(resized.data, terminal);
    }),
);

it.effect("lines that settle while a full-screen program shows its own screen stay kept", () =>
  Effect.gen(function* () {
    const { terminal, saved } = yield* kept;
    for (const printed of [
      `${HISTORY}$ program\x1b[?1049h\x1b[Hin its own screen`,
      "\x1b[3J\x1b[2J\x1b[5;1Hpaints it over",
      `\x1b[?1049l${HISTORY}`,
      `${HISTORY}$ another\x1b[?47h`,
      "\x1b[?47l",
      "and on",
      HISTORY,
    ]) {
      yield* terminal.print(printed);
      const { how, data } = yield* saved;
      expect(how).toBe("redrawn");
      yield* readsBack(data, terminal);
    }
    // At another size, whole only once.
    yield* terminal.print(`${HISTORY}\x1b[?1049h\x1b[Hown`);
    expect((yield* saved).how).toBe("redrawn");
    yield* terminal.resize("pane-test", 70, 11);
    for (const how of ["whole", "redrawn", "redrawn"]) {
      yield* terminal.print(how === "whole" ? "\x1b[H" : "paints ");
      const inside = yield* saved;
      expect(inside.how).toBe(how);
      yield* readsBack(inside.data, terminal);
    }
    yield* terminal.print(`\x1b[?1049l${HISTORY}`);
    const left = yield* saved;
    expect(left.how).toBe("redrawn");
    yield* readsBack(left.data, terminal);
  }),
);

it.effect.each([
  ["a little", (lines: number) => lines - 3],
  ["nearly all", () => 5],
] as const)("its history cut by %s while a full-screen program shows its own screen", ([, to]) =>
  Effect.gen(function* () {
    const { terminal, saved } = yield* kept;
    const { xterm } = terminal.twin;
    yield* terminal.print(`${HISTORY}\x1b[?1049h\x1b[Hits own`);
    yield* saved;
    xterm.options.scrollback = to(xterm.buffer.normal.baseY);
    for (const printed of ["\x1b[Hpaints", `\x1b[?1049l${HISTORY}`]) {
      yield* terminal.print(printed);
      yield* readsBack((yield* saved).data, terminal);
    }
  }),
);

it.effect("a screen kept is kept whole again once it has doubled", () =>
  Effect.gen(function* () {
    const { terminal, saved } = yield* kept;
    const how: string[] = [];
    for (let n = 0; n < 12; n++) {
      yield* terminal.print(HISTORY);
      how.push((yield* saved).how);
    }
    expect(how.filter((each) => each === "whole").length).toBeGreaterThan(0);
    expect(how.filter((each) => each === "redrawn").length).toBeGreaterThan(3);
  }),
);

it.effect("no mark's token is kept, its mark whole, split across writes or across saves", () =>
  Effect.gen(function* () {
    const { terminal, saved } = yield* kept;
    const { life } = yield* SubscriptionRef.get(terminal.state);
    const token = life.state === "live" ? life.io.token : "";
    expect(token).toHaveLength(32);
    const [start, end] = [token.slice(0, 16), token.slice(16)];
    yield* terminal.print(`one\x1b]133;mt=${token};B\x07two\x1b]6973;mt=${start}`);
    yield* terminal.print(`${end};hello\x1b\\three`);
    const added = yield* saved;
    expect(added.how).toBe("redrawn");
    expect(added.data).toContain("onetwothree");
    yield* terminal.print(`\x1b]133;mt=${start}`);
    const cut = yield* saved;
    yield* terminal.print(`${end};B\x07four`);
    const after = yield* saved;
    expect(after.data).toContain("four");
    for (const { data } of [added, cut, after]) {
      expect(data).not.toContain("mt=");
      expect(data).not.toContain(start);
      expect(data).not.toContain(end);
    }
  }),
);

describe("what leaves the terminal leaves the disk as it is next kept", () => {
  const scrolled = `secret${"\r\n".repeat(12)}`;
  it.effect.each<[string, string, string[]]>([
    ["cleared by Ctrl+L", "secret", ["\x1b[H\x1b[2J"]],
    ["cleared from the cursor down", "secret", ["\x1b[H\x1b[J"]],
    ["cleared by a sequence split over two saves", "secret", ["\x1b[", "2J"]],
    ["cleared by an 8-bit sequence", "secret", ["\x9b2J"]],
    ["in the scrollback, cleared", scrolled, ["\x1b[3J"]],
    ["far up the scrollback, cleared", `secret${"\r\n".repeat(40)}`, ["\x1b[3J"]],
    ["in the scrollback, reset", scrolled, ["\x1bc"]],
    ["a line deleted", "secret", ["\x1b[M"]],
    ["a line pushed off the screen", "\x1b[10;1Hsecret", ["\x1b[H\x1b[L"]],
    ["in a full-screen program that ends", "\x1b[?1049hsecret", ["\x1b[?1049l"]],
    ["in one that ends the older way", "\x1b[?47hsecret", ["\x1b[?47l"]],
    [
      "in a full-screen program, painted over",
      "\x1b[?1049h\x1b[Hsecret",
      ["\x1b[Hnothing here now"],
    ],
    ["typed, and Backspace in bash", "secret", ["\b\x1b[K".repeat(6)]],
    ["typed, and Backspace in zsh", "secret", ["\b \b".repeat(6)]],
    ["typed, and Ctrl+U in bash", "secret", [`${"\b".repeat(6)}\x1b[K`]],
    ["typed, and Ctrl+U in zsh", "secret", [`${"\b".repeat(6)}${" ".repeat(6)}${"\b".repeat(6)}`]],
    [
      "typed over two rows, and Ctrl+U",
      "secret".repeat(15),
      ["\x1b[A\r$ shown \x1b[K\r\n\x1b[K\x1b[A"],
    ],
    ["erased where it stands", "secret", ["\x1b[6D\x1b[6X"]],
    ["a line of progress, written over", "\r\nsecret", ["\rfinish"]],
    ["put on the clipboard", "", ["\x1b]52;c;secret\x07"]],
    ["put on the clipboard over two saves", "", ["\x1b]52;c;secret", "\x07"]],
  ])("%s", ([, before, after]) =>
    Effect.gen(function* () {
      const { terminal, file, saved } = yield* kept;
      yield* terminal.print(`shown ${before}`);
      expect((yield* saved).data.includes("secret")).toBe(before !== "");
      for (const each of after) {
        yield* terminal.print(each);
        yield* saved;
      }
      expect(yield* Effect.promise(() => readFile(file, "utf8"))).not.toContain("secret");
      yield* terminal.print("after");
      const { data } = yield* saved;
      expect(data).toContain("after");
      expect(data).not.toContain("secret");
    }),
  );

  it.effect.each<[string, string, (terminal: Terminal) => Effect.Effect<unknown>]>([
    ["cleared from Terminal's menu", "still", (terminal) => terminal.clear],
    ["reset", "still", (terminal) => terminal.print("\x1bc")],
    ["reset in a full-screen program", "\x1b[?1049h", (terminal) => terminal.print("\x1bc")],
    // Lines settled in there, where xterm marks none.
    ["reset in one it was kept in", `${HISTORY}\x1b[?1049h`, (terminal) => terminal.print("\x1bc")],
    [
      "cleared after a full-screen program it was kept in",
      `${HISTORY}\x1b[?1049h`,
      (terminal) => terminal.print("\x1b[?1049l\x1b[3J"),
    ],
  ])("%s, as much printed since", ([, then, gone]) =>
    Effect.gen(function* () {
      const { terminal, saved } = yield* kept;
      yield* terminal.print(`${scrolled}${then}`);
      expect((yield* saved).data).toContain("secret");
      yield* gone(terminal);
      // As much again since, so its lines are where the cleared ones were.
      yield* terminal.print(HISTORY.repeat(11));
      const { data } = yield* saved;
      expect(data).not.toContain("secret");
      yield* readsBack(data, terminal);
    }),
  );
});

it.effect("typed and erased since, it isn't left there as Terminal stops", () =>
  Effect.gen(function* () {
    const { terminal, file, saved, scope } = yield* kept;
    yield* terminal.print("secret");
    expect((yield* saved).data).toContain("secret");
    yield* terminal.print("\b\x1b[K".repeat(6));
    yield* Scope.close(scope, Exit.void);
    const data = yield* Effect.promise(() => readFile(file, "utf8"));
    expect(data).toContain("line 29");
    expect(data).not.toContain("secret");
  }),
);

it.effect("a link open as its screen is kept underlines nothing after it", () =>
  Effect.gen(function* () {
    const { terminal, saved } = yield* kept;
    yield* terminal.print("\x1b]8;;https://example.com\x07click ");
    yield* saved;
    yield* terminal.print("here\x1b]8;;\x07 and on");
    const { data } = yield* saved;
    yield* readsBack(data, terminal);
    expect(data).not.toContain("example.com");
  }),
);

it.effect("a screen that couldn't be kept is kept whole next, and until then is as it was", () =>
  Effect.gen(function* () {
    const { terminal, file, saved, left, size, scope } = yield* kept;
    yield* terminal.print("one ");
    expect((yield* saved).how).toBe("redrawn");
    yield* Effect.promise(() => rm(file));
    yield* terminal.print("two ");
    // Never begun again with only what was new; whole once more is printed.
    expect(yield* saved).toEqual({ how: "failed", data: "" });
    yield* left;
    yield* terminal.print("more ");
    const again = yield* saved;
    expect(again.how).toBe("whole");
    expect(again.data).toContain("one two more ");
    // An older screen a failed keeping leaves stays at its own size.
    yield* Effect.promise(() => mkdir(`${file}.new`));
    yield* terminal.resize("pane-test", 60, 12);
    yield* terminal.print("\x1b[2Jthree ");
    expect(yield* saved).toEqual({ how: "failed", data: again.data });
    expect(yield* size).toEqual([80, 10]);
    // Tried again without more printed only as Terminal stops.
    yield* left;
    yield* Effect.promise(() => rm(`${file}.new`, { recursive: true }));
    yield* Scope.close(scope, Exit.void);
    expect(yield* size).toEqual([60, 12]);
    const last = yield* Effect.promise(() => readFile(file, "utf8"));
    expect(last).toContain("three");
    expect(last).not.toContain("two");
  }),
);

it.effect("a screen whose size the list didn't take is kept whole until it does", () =>
  Effect.gen(function* () {
    const { terminal, saved, left, size, beforeWrite } = yield* kept;
    yield* Ref.set(beforeWrite, Effect.fail("The disk took no more.") as Effect.Effect<never>);
    yield* terminal.resize("pane-test", 60, 12);
    expect((yield* saved).how).toBe("whole");
    yield* left;
    expect(yield* size).toEqual([80, 10]);
    yield* Ref.set(beforeWrite, Effect.void);
    yield* terminal.print("more");
    expect((yield* saved).how).toBe("whole");
    yield* terminal.print("on");
    expect((yield* saved).how).toBe("redrawn");
    expect(yield* size).toEqual([60, 12]);
  }),
);

it.effect("stopped just as its lines settle, it is kept with them as Terminal stops", () =>
  Effect.gen(function* () {
    const { terminal, file, scope } = yield* kept;
    const { twin } = terminal;
    const { settle } = twin;
    const settled = yield* Deferred.make<void>();
    // The keeping stops at its worst moment: these lines settled, none written.
    Object.assign(twin, {
      settle: (line: number) => {
        settle(line);
        Object.assign(twin, { settle });
        Fiber.getCurrent()?.interruptUnsafe();
        Deferred.doneUnsafe(settled, Effect.void);
      },
    });
    yield* terminal.print(`between ${HISTORY}`);
    yield* TestClock.adjust(CHECKPOINT_MS);
    yield* Deferred.await(settled);
    yield* Scope.close(scope, Exit.void);
    const data = yield* Effect.promise(() => readFile(file, "utf8"));
    expect(data).toContain("between ");
    yield* readsBack(data, terminal);
  }),
);
