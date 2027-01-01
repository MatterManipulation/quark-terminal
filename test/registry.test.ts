// Every terminal Terminal holds, through its service as the window calls it:
// names and numbers as terminals open, the folder each is in, closing,
// clearing, renaming, tabs and splits, starting an ended one again, and what
// is kept across a restart. Where a shell's own doing matters, a real bash
// (test/relay.ts); elsewhere a scripted program, on the test's clock.

import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { QUARK_LIMITS } from "@matter/sdk";
import { Processes } from "@matter/sdk/backend";
import { startQuark } from "@matter/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ENDED_KEPT } from "../src/held.js";
import definition from "../src/index.js";
import { SPLIT_CHILDREN, TABS_MAX, terminalsOf } from "../src/layout.js";
import { Machine } from "../src/machine.js";
import { terminalsService } from "../src/service.js";
import { listSchema, type Saved } from "../src/stored.js";
import {
  homeWith,
  launchIn,
  noPalette,
  opened,
  plainShell,
  rowUntil,
  shells,
  started,
} from "./fixtures.js";
import { atPrompt, printing, type Script, scriptedProcesses } from "./scripted.js";
import { storedJson } from "./stored.js";

const PANE = "pane-test";

/** Terminal started in the test's process, every shell it starts running
 * `script`, on a computer whose one shell is zsh, as an integrating one. */
const startedOn = (script: Script) =>
  Effect.gen(function* () {
    const home = yield* homeWith();
    const machine = Layer.succeed(Machine, {
      home,
      login: "/bin/zsh",
      shells: [{ program: "/bin/zsh", login: true }],
      launch: launchIn(home),
    });
    const processes = Layer.succeed(Processes, scriptedProcesses(script));
    const quark = yield* startQuark(definition, {
      provide: Layer.mergeAll(machine, processes, noPalette),
    });
    return { quark, home };
  });

/** A shell that waits at its prompt in the folder it started in, as an
 * integrated one says. */
const atItsPrompt: Script = (token, _run, cwd) => printing([atPrompt(token, 1, cwd)]);

/** A terminal as an earlier run of Terminal kept it. */
const keptTerminal = (n: number, cwd: string): Saved => ({
  id: `tkept${String(n).padStart(3, "0")}`,
  name: `Kept ${n}`,
  named: true,
  cwd,
  shell: "/bin/zsh",
  cols: 80,
  rows: 24,
});

/** Starts Terminal again over a list an earlier run left, each terminal in a tab when `tabbed`. */
const listing = (
  quark: { readonly dataDir: string; readonly restart: Effect.Effect<void> },
  terminals: readonly Saved[],
  tabbed: boolean,
) =>
  Effect.gen(function* () {
    const list = {
      format: 1,
      terminals,
      tabs: tabbed ? terminals.map((each) => ({ terminal: each.id })) : [],
    };
    expect(Schema.is(listSchema)(list)).toBe(true);
    yield* Effect.promise(() => writeFile(join(quark.dataDir, "terminals.json"), storedJson(list)));
    yield* quark.restart;
  });

const namesOf = (view: { readonly terminals: readonly { readonly name: string }[] }) =>
  view.terminals.map((each) => each.name);

describe("on the test's clock, over a scripted shell", () => {
  it.effect(
    "terminals are named after their folder, numbered as they open, and a freed number is taken again",
    () =>
      Effect.gen(function* () {
        const { quark } = yield* startedOn(atItsPrompt);
        const ids = [];
        for (let n = 0; n < 3; n++) ids.push((yield* quark.call(terminalsService.create, {})).id);
        expect(namesOf(yield* quark.read(terminalsService.view))).toEqual([
          "Home",
          "Home 2",
          "Home 3",
        ]);
        yield* quark.call(terminalsService.close, { id: ids[1] as string });
        yield* quark.call(terminalsService.create, {});
        expect(namesOf(yield* quark.read(terminalsService.view))).toEqual([
          "Home",
          "Home 3",
          "Home 2",
        ]);
        expect(
          (yield* quark.read(terminalsService.saved)).terminals.map((each) => each.name),
        ).toEqual(["Home", "Home 3", "Home 2"]);
      }),
  );

  it.effect("closing a terminal takes it off the list and out of its tab", () =>
    Effect.gen(function* () {
      const { quark } = yield* startedOn(atItsPrompt);
      const { id: first } = yield* quark.call(terminalsService.create, {});
      const { id: second } = yield* quark.call(terminalsService.create, {
        from: first,
        split: "down",
      });
      const { id: third } = yield* quark.call(terminalsService.create, {});
      yield* quark.call(terminalsService.close, { id: first });
      const view = yield* quark.read(terminalsService.view);
      expect(view.terminals.map((each) => each.id)).toEqual([second, third]);
      // A split left with one terminal becomes it.
      expect(view.tabs).toEqual([{ terminal: second }, { terminal: third }]);
      expect((yield* quark.read(terminalsService.saved)).tabs).toEqual(view.tabs);
    }),
  );

  it.effect("a name the person gives stays; renaming one that isn't there is refused", () =>
    Effect.gen(function* () {
      // Its shell goes to the root as it starts.
      const { quark } = yield* startedOn((token) => printing([atPrompt(token, 1, "/")]));
      const { id } = yield* quark.call(terminalsService.create, {});
      yield* quark.call(terminalsService.rename, { id, name: "api" });
      expect(namesOf(yield* quark.read(terminalsService.view))).toEqual(["api"]);
      expect((yield* quark.read(terminalsService.saved)).terminals[0]).toMatchObject({
        name: "api",
        named: true,
      });
      // Its shell's folder no longer names it.
      yield* quark.call(terminalsService.resize, { id, pane: PANE, cols: 80, rows: 24 });
      yield* rowUntil(quark, id, (row) => row.status.state === "prompt" && row.cwd === "/");
      expect(namesOf(yield* quark.read(terminalsService.view))).toEqual(["api"]);
      const refused = yield* Effect.flip(
        quark.call(terminalsService.rename, { id: "t0nothere", name: "x" }),
      );
      expect(refused._tag).toBe("TERMINAL_NOT_FOUND");
    }),
  );

  it.effect(
    "a split takes terminals beside one until it is full, and a full one leaves none behind",
    () =>
      Effect.gen(function* () {
        const { quark } = yield* startedOn(atItsPrompt);
        const { id: first } = yield* quark.call(terminalsService.create, {});
        for (let more = 1; more < SPLIT_CHILDREN; more++)
          yield* quark.call(terminalsService.create, { from: first, split: "right" });
        const refused = yield* Effect.flip(
          quark.call(terminalsService.create, { from: first, split: "right" }),
        );
        expect(refused._tag).toBe("SPLIT_FULL");
        const view = yield* quark.read(terminalsService.view);
        expect(view.terminals).toHaveLength(SPLIT_CHILDREN);
        expect(view.tabs).toHaveLength(1);
        // Each new one opens right beside the one it was split from.
        const [made, ...beside] = view.terminals.map((each) => each.id);
        expect(terminalsOf(view.tabs[0] ?? { terminal: "" })).toEqual([made, ...beside.reverse()]);
        expect((yield* quark.read(terminalsService.saved)).terminals).toHaveLength(SPLIT_CHILDREN);
      }),
  );

  it.effect("past the most tabs there may be, a new terminal is refused and none is made", () =>
    Effect.gen(function* () {
      const { quark, home } = yield* startedOn(atItsPrompt);
      const kept = Array.from({ length: TABS_MAX }, (_, n) => keptTerminal(n, home));
      yield* listing(quark, kept, true);
      const refused = yield* Effect.flip(quark.call(terminalsService.create, {}));
      expect(refused._tag).toBe("TOO_MANY_TABS");
      expect((yield* quark.read(terminalsService.view)).terminals).toHaveLength(TABS_MAX);
      expect((yield* quark.read(terminalsService.saved)).terminals).toHaveLength(TABS_MAX);
      // Hidden, a tab makes room again.
      yield* quark.call(terminalsService.arrange, { change: { kind: "hide", tab: "tkept000" } });
      yield* quark.call(terminalsService.create, {});
      expect((yield* quark.read(terminalsService.view)).tabs).toHaveLength(TABS_MAX);
    }),
  );

  it.effect(
    "terminals an earlier run left are listed ended, the oldest opened gone past the bound",
    () =>
      Effect.gen(function* () {
        const { quark, home } = yield* startedOn(atItsPrompt);
        const kept = Array.from({ length: ENDED_KEPT + 1 }, (_, n) => keptTerminal(n, home));
        yield* listing(quark, kept, false);
        const view = yield* quark.read(terminalsService.view);
        expect(view.terminals.map((each) => each.id)).toEqual(kept.slice(1).map((each) => each.id));
        expect(view.terminals[0]?.status).toEqual({
          state: "ended",
          how: "Ended when Terminal stopped",
        });
        expect((yield* quark.read(terminalsService.saved)).terminals).toHaveLength(ENDED_KEPT);
      }),
  );

  it.effect("past the bound, the ended terminal that goes may be the one that just ended", () =>
    Effect.gen(function* () {
      const ending = yield* Deferred.make<void>();
      // The first shell started stays at its prompt until told; the rest end at once.
      const { quark, home } = yield* startedOn((token, run, cwd) =>
        run === 1
          ? Stream.concat(
              Stream.make(atPrompt(token, 1, cwd)),
              Stream.drain(Stream.fromEffect(Deferred.await(ending))),
            )
          : Stream.make(atPrompt(token, 1, cwd)),
      );
      const kept = Array.from({ length: ENDED_KEPT }, (_, n) => keptTerminal(n, home));
      yield* listing(quark, kept, false);
      // The oldest opened runs again while a newer one ends: the bound is full.
      const oldest = kept[0]?.id as string;
      yield* quark.call(terminalsService.restart, { id: oldest });
      yield* rowUntil(quark, oldest, (row) => row.status.state === "prompt");
      const { id: newer } = yield* quark.call(terminalsService.create, {});
      yield* quark.call(terminalsService.resize, { id: newer, pane: PANE, cols: 80, rows: 24 });
      yield* rowUntil(quark, newer, (row) => row.status.state === "ended");
      expect((yield* quark.read(terminalsService.view)).terminals).toHaveLength(ENDED_KEPT + 1);
      // Now it ends: one past the bound, and the oldest opened is itself.
      yield* Deferred.succeed(ending, undefined);
      const view = yield* quark.until(
        terminalsService.view,
        (each) => !each.terminals.some((row) => row.id === oldest),
      );
      expect(view.terminals).toHaveLength(ENDED_KEPT);
      const saved = (yield* quark.read(terminalsService.saved)).terminals.map((each) => each.id);
      expect(saved).toHaveLength(ENDED_KEPT);
      expect(saved).not.toContain(oldest);
    }),
  );

  it.effect(
    "terminals opened at once past Matter's limit: one is refused, never both let through",
    () =>
      Effect.gen(function* () {
        const { quark } = yield* startedOn(atItsPrompt);
        // Each counts toward the limit from its opening, before its shell starts.
        for (let at = 1; at < QUARK_LIMITS.ptys; at++)
          yield* quark.call(terminalsService.create, {});
        const both = yield* Effect.all(
          [0, 1].map(() => Effect.result(quark.call(terminalsService.create, {}))),
          { concurrency: "unbounded" },
        );
        const refused = both.flatMap((each) =>
          each._tag === "Failure" ? [each.failure._tag] : [],
        );
        expect(refused).toEqual(["TOO_MANY_TERMINALS"]);
        expect((yield* quark.read(terminalsService.view)).terminals).toHaveLength(
          QUARK_LIMITS.ptys,
        );
      }),
  );

  it.effect(
    "an ended terminal starts again in its folder, or one the person chooses, never another",
    () =>
      Effect.gen(function* () {
        const { quark, home } = yield* startedOn(atItsPrompt);
        const gone = join(home, "gone");
        const chosen = join(home, "chosen");
        yield* Effect.promise(() => mkdir(chosen));
        yield* listing(quark, [keptTerminal(0, gone)], true);
        const id = "tkept000";
        const refused = yield* Effect.flip(quark.call(terminalsService.restart, { id }));
        expect(refused).toMatchObject({ _tag: "FOLDER_GONE", cwd: gone });
        expect((yield* rowUntil(quark, id, () => true)).status.state).toBe("ended");
        const missing = yield* Effect.flip(
          quark.call(terminalsService.restart, { id, cwd: join(home, "nowhere") }),
        );
        expect(missing._tag).toBe("FOLDER_NOT_FOUND");
        const unknown = yield* Effect.flip(
          quark.call(terminalsService.restart, { id: "t0nothere" }),
        );
        expect(unknown._tag).toBe("TERMINAL_NOT_FOUND");
        yield* quark.call(terminalsService.restart, { id, cwd: chosen });
        expect(yield* rowUntil(quark, id, (row) => row.status.state === "prompt")).toMatchObject({
          cwd: chosen,
        });
        expect((yield* quark.read(terminalsService.saved)).terminals[0]?.cwd).toBe(chosen);
      }),
  );

  it.effect("a screen too large to keep is kept as that, never as an older screen", () =>
    Effect.gen(function* () {
      // Every cell a colour of its own, each way, then the prompt.
      const colourful = (token: string) =>
        Array.from({ length: 200 }, (_, y) => {
          let row = "";
          for (let x = 0; x < 1_000; x++)
            row += `\x1b[38;2;${x % 256};${y % 256};9;48;2;${y % 256};${x % 256};7mx`;
          return `\x1b[${y + 1};1H${row}\x1b[0m`;
        }).join("") + atPrompt(token, 1, "/");
      const { quark } = yield* startedOn((token, run) =>
        printing([run === 1 ? `an older screen\r\n${atPrompt(token, 1, "/")}` : colourful(token)]),
      );
      const { id } = yield* quark.call(terminalsService.create, {});
      yield* quark.call(terminalsService.resize, { id, pane: PANE, cols: 100, rows: 30 });
      yield* rowUntil(quark, id, (row) => row.status.state === "prompt");
      yield* quark.restart;
      // Started again, it fills a wide screen with colour, too much to keep.
      yield* quark.call(terminalsService.resize, { id, pane: PANE, cols: 1_000, rows: 200 });
      yield* quark.call(terminalsService.restart, { id });
      yield* rowUntil(quark, id, (row) => row.status.state === "prompt");
      yield* quark.restart;
      const shown = yield* quark.call(terminalsService.pull, { id });
      if (shown.kind !== "snapshot") throw new Error("Not a snapshot");
      expect(shown.data).not.toContain("older");
      expect(shown.data).toContain("too large to keep");
    }),
  );

  it.effect("Start again runs the shell chosen now, and the list keeps it past a restart", () =>
    Effect.gen(function* () {
      // The first shell says it is at its prompt and ends; the next stays.
      const { quark } = yield* startedOn((token, run) =>
        run === 1 ? Stream.make(atPrompt(token)) : printing([atPrompt(token)]),
      );
      const { id } = yield* quark.call(terminalsService.create, {});
      yield* quark.call(terminalsService.resize, { id, pane: PANE, cols: 80, rows: 24 });
      yield* rowUntil(quark, id, (row) => row.status.state === "ended");
      yield* quark.call(terminalsService.configure, { shell: plainShell });
      yield* quark.call(terminalsService.restart, { id });
      const shellOf = Effect.map(
        quark.read(terminalsService.saved),
        ({ terminals }) => terminals.find((each) => each.id === id)?.shell,
      );
      expect(yield* shellOf).toBe(plainShell);
      yield* quark.restart;
      expect(yield* shellOf).toBe(plainShell);
      expect((yield* rowUntil(quark, id, () => true)).shell).toBe(plainShell);
    }),
  );

  it.effect("a kept screen that can't be read says so, never shown as none", () =>
    Effect.gen(function* () {
      const { quark } = yield* startedOn(atItsPrompt);
      const kept = keptTerminal(1, "/");
      // Where its screen's file is, something no read can take.
      yield* Effect.promise(() =>
        mkdir(join(quark.dataDir, "screens", `${kept.id}.ans`), { recursive: true }),
      );
      yield* listing(quark, [kept], true);
      const shown = yield* quark.call(terminalsService.pull, { id: kept.id });
      expect(shown.kind === "snapshot" && shown.data).toContain(
        "Its last screen couldn't be read.",
      );
    }),
  );
});

describe.skipIf(!shells.bash)("over a real bash", () => {
  const bash = shells.bash as string;

  it.live(
    "the folder follows the shell into the list, naming the terminal while the person hasn't",
    () =>
      Effect.gen(function* () {
        const { quark, home } = yield* started(bash);
        const api = join(home, "api");
        const first = yield* opened(quark);
        yield* quark.call(terminalsService.input, {
          id: first,
          pane: PANE,
          data: "mkdir api && cd api\r",
        });
        expect(yield* rowUntil(quark, first, (row) => row.cwd === api)).toMatchObject({
          name: "api",
        });
        expect((yield* quark.read(terminalsService.saved)).terminals[0]).toMatchObject({
          cwd: api,
          name: "api",
          named: false,
        });
        // Another in the same folder takes the next number.
        const second = yield* opened(quark);
        yield* quark.call(terminalsService.input, { id: second, pane: PANE, data: "cd api\r" });
        expect(yield* rowUntil(quark, second, (row) => row.cwd === api)).toMatchObject({
          name: "api 2",
        });
        // Back home, it is Home again; the other keeps its name.
        yield* quark.call(terminalsService.input, { id: first, pane: PANE, data: "cd ..\r" });
        expect(yield* rowUntil(quark, first, (row) => row.cwd === home)).toMatchObject({
          name: "Home",
        });
        expect(namesOf(yield* quark.read(terminalsService.view))).toEqual(["Home", "api 2"]);
      }),
  );

  it.live("a new terminal opens where the one beside it is now, else at home", () =>
    Effect.gen(function* () {
      const { quark, home } = yield* started(bash);
      const from = yield* opened(quark);
      yield* quark.call(terminalsService.input, {
        id: from,
        pane: PANE,
        data: "mkdir sub && cd sub\r",
      });
      yield* rowUntil(quark, from, (row) => row.cwd === join(home, "sub"));
      const beside = yield* quark.call(terminalsService.create, { from, split: "right" });
      const cwdOf = (id: string) =>
        Effect.map(
          quark.read(terminalsService.saved),
          (list) => list.terminals.find((each) => each.id === id)?.cwd,
        );
      expect(yield* cwdOf(beside.id)).toBe(join(home, "sub"));
      expect((yield* quark.read(terminalsService.view)).tabs).toEqual([
        {
          split: "right",
          children: [
            { layout: { terminal: from }, share: 0.5 },
            { layout: { terminal: beside.id }, share: 0.5 },
          ],
        },
      ]);
      // Its folder gone, the new one opens at home.
      yield* Effect.promise(() => rm(join(home, "sub"), { recursive: true }));
      expect(yield* cwdOf((yield* quark.call(terminalsService.create, { from })).id)).toBe(home);
      expect(yield* cwdOf((yield* quark.call(terminalsService.create, {})).id)).toBe(home);
    }),
  );

  it.live("clearing the ended takes off only the terminals whose shell has gone", () =>
    Effect.gen(function* () {
      const { quark } = yield* started(bash);
      const ending = yield* opened(quark);
      const running = yield* opened(quark);
      yield* quark.call(terminalsService.input, { id: ending, pane: PANE, data: "exit\r" });
      yield* rowUntil(quark, ending, (row) => row.status.state === "ended");
      yield* quark.call(terminalsService.clearEnded);
      const view = yield* quark.read(terminalsService.view);
      expect(view.terminals.map((each) => each.id)).toEqual([running]);
      expect(view.tabs).toEqual([{ terminal: running }]);
      expect((yield* quark.read(terminalsService.saved)).terminals.map((each) => each.id)).toEqual([
        running,
      ]);
    }),
  );

  it.live("stopping keeps every running terminal's latest screen, shown once it starts again", () =>
    Effect.gen(function* () {
      const { quark } = yield* started(bash);
      const id = yield* opened(quark);
      // Its last command failed once the echo has printed.
      yield* quark.call(terminalsService.input, {
        id,
        pane: PANE,
        data: "echo kept-on-quit; false\r",
      });
      yield* rowUntil(quark, id, (row) => row.failed);
      yield* quark.restart;
      expect((yield* rowUntil(quark, id, () => true)).status).toEqual({
        state: "ended",
        how: "Ended when Terminal stopped",
      });
      const shown = yield* quark.call(terminalsService.pull, { id });
      expect(shown.kind === "snapshot" && shown.data).toContain("kept-on-quit");
    }),
  );
});

it.effect("the list's format is the first, its splits' children with their shares", () =>
  Effect.sync(() => {
    const terminal = (id: string) => ({ ...keptTerminal(0, "/"), id, name: id });
    const listed = (tabs: unknown[]) => ({
      format: 1,
      terminals: [terminal("tabcd1"), terminal("tabcd2")],
      tabs,
    });
    const child = (id: string, share: number) => ({ layout: { terminal: id }, share });
    const reads = (value: unknown) => Schema.is(listSchema)(value);
    expect(
      reads(listed([{ split: "right", children: [child("tabcd1", 0.5), child("tabcd2", 0.5)] }])),
    ).toBe(true);
    expect(reads({ terminals: [], tabs: [] })).toBe(false);
    // The old shape, a split of one, and a share past the whole are refused.
    expect(
      reads(
        listed([
          {
            split: "right",
            parts: [{ terminal: "tabcd1" }, { terminal: "tabcd2" }],
            sizes: [0.5, 0.5],
          },
        ]),
      ),
    ).toBe(false);
    expect(reads(listed([{ split: "right", children: [child("tabcd1", 1)] }]))).toBe(false);
    expect(
      reads(listed([{ split: "down", children: [child("tabcd1", 1.5), child("tabcd2", 0.5)] }])),
    ).toBe(false);
  }),
);
