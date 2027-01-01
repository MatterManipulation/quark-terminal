// A terminal with a full history drawn at another width: each command still has
// its own output, wherever it is asked for, and the history keeps its newest
// lines and its limit. Over a scripted program, on the test's clock.

import { expect, it } from "@effect/vitest";
import { Processes } from "@matter/sdk/backend";
import { startQuark } from "@matter/testing";
import { Terminal as Xterm } from "@xterm/headless";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import definition from "../src/index.js";
import { Machine } from "../src/machine.js";
import { DEFAULT_SETTINGS } from "../src/model.js";
import { resizeTo } from "../src/resizing.js";
import { DISPATCH_KEY } from "../src/sending.js";
import { terminalsService } from "../src/service.js";
import { homeWith, launchIn, noPalette, rowUntil } from "./fixtures.js";
import { atPrompt, markWith, scriptedProcesses } from "./scripted.js";

const PANE = "pane-test";

/** What a command prints: some lines wider than a narrow pane, some empty. */
const printedBy = (name: string, lines: number) =>
  Array.from({ length: lines }, (_, n) =>
    n % 5 === 3 ? "" : `${name} ${n}${n % 3 === 0 ? " and some more words".repeat(4) : ""}`,
  ).join("\n");

/** Terminal with one terminal open, 100 columns wide, whose shell prints what
 * the test says: `ran` a whole command, `says` anything, its marks with `mark`. */
const world = Effect.gen(function* () {
  const home = yield* homeWith();
  const output = yield* Queue.unbounded<string>();
  const given = yield* Deferred.make<string>();
  const keyed = yield* Queue.unbounded<string>();
  const machine = {
    home,
    login: "/bin/zsh",
    shells: [{ program: "/bin/zsh", login: true }],
    symbols: "",
    launch: launchIn(home),
  };
  const quark = yield* startQuark(definition, {
    permissions: { propose: true, read: true },
    provide: Layer.mergeAll(
      noPalette,
      Layer.succeed(Machine, machine),
      Layer.succeed(
        Processes,
        scriptedProcesses(
          (token) =>
            Stream.concat(
              Stream.fromEffect(Effect.as(Deferred.succeed(given, token), atPrompt(token))),
              Stream.fromQueue(output),
            ),
          (data) => Effect.asVoid(Queue.offer(keyed, data)),
        ),
      ),
    ),
  });
  const { id } = yield* quark.call(terminalsService.create, {});
  const resize = (cols: number, rows = 30) =>
    quark.call(terminalsService.resize, { id, pane: PANE, cols, rows });
  yield* resize(100);
  yield* rowUntil(quark, id, (row) => row.status.state === "prompt");
  const mark = markWith(yield* Deferred.await(given));
  const says = (text: string) => Queue.offer(output, text);
  let prompts = 1;
  const starts = (name: string, run = "") =>
    Effect.andThen(
      says(`${name}\r\n${mark(133, `C;cl=${name}${run && `;run=${run}`}`)}`),
      rowUntil(quark, id, ({ status }) => status.state === "running" && status.command === name),
    );
  const prints = (text: string) => says(`${text.replaceAll("\n", "\r\n")}\r\n`);
  const ends = Effect.suspend(() => {
    prompts += 1;
    return says(`${mark(133, "D;0")}${mark(133, `A;cwd=/;gen=${prompts}`)}$ ${mark(133, "B")}`);
  });
  const ended = rowUntil(quark, id, (row) => row.status.state === "prompt");
  /** Waits until its screen holds `text`. */
  const shows = (text: string) =>
    quark.call(terminalsService.pull, { id }).pipe(
      Effect.repeat({
        until: (screen) => screen.kind === "snapshot" && screen.data?.includes(text) === true,
      }),
    );
  const ran = (name: string, lines: number) =>
    Effect.all([starts(name), prints(printedBy(name, lines)), ends, ended], { discard: true });
  /** The newest `names`, each with what it printed, as an agent reads it and
   * as Copy output takes it. */
  const outputs = (names: readonly string[]) =>
    Effect.gen(function* () {
      const screen = yield* quark.call(terminalsService.pull, { id });
      const blocks = screen.kind === "snapshot" ? screen.blocks : [];
      const found: { name: string; read: unknown; copied: unknown }[] = [];
      for (const [n, name] of names.entries()) {
        const read = yield* quark.agent.call(terminalsService.read, {
          terminal: id,
          command: names.length - n,
        });
        const block = blocks.findLast((each) => each.command === name)?.id ?? 0;
        const copied = yield* quark.call(terminalsService.output, { id, block });
        found.push({
          name,
          read: "output" in read && read.command === name ? read.output : read,
          copied: copied.output,
        });
      }
      return found;
    });
  return { quark, id, resize, says, shows, starts, prints, ends, ended, ran, outputs, keyed };
});

const NEWEST = ["build", "lint", "test", "pack"];
const THEIRS = NEWEST.map((name) => {
  const output = printedBy(name, 12);
  return { name, read: output, copied: output };
});
/** More lines than a terminal keeps, then the newest commands. */
const full = (ran: (name: string, lines: number) => Effect.Effect<void, unknown>) =>
  Effect.gen(function* () {
    for (let n = 0; n < 12; n++) yield* ran(`older${n}`, DEFAULT_SETTINGS.scrollback / 10);
    for (const name of NEWEST) yield* ran(name, 12);
  });

it.effect("each command has its own output as a full history is drawn narrower, and wider", () =>
  Effect.gen(function* () {
    const { resize, ran, outputs } = yield* world;
    yield* full(ran);
    expect(yield* outputs(NEWEST)).toEqual(THEIRS);
    for (const cols of [60, 60, 130, 33, 100]) {
      yield* resize(cols);
      expect(yield* outputs(NEWEST), `${cols} columns`).toEqual(THEIRS);
    }
    yield* Effect.all(
      [90, 71, 55, 64, 40, 38, 80].map((cols) => resize(cols)),
      { concurrency: "unbounded" },
    );
    expect(yield* outputs(NEWEST), "one after another").toEqual(THEIRS);
  }),
);

it.effect("each command has its own output after a resize under a full-screen program", () =>
  Effect.gen(function* () {
    const { resize, says, shows, starts, ends, ended, ran, outputs } = yield* world;
    yield* full(ran);
    yield* starts("vim");
    yield* says("\x1b[?1049h\x1b[Hits own screen");
    yield* shows("its own screen");
    yield* resize(60);
    yield* says("\x1b[?1049l");
    yield* ends;
    yield* ended;
    expect(yield* outputs([...NEWEST, "vim"])).toEqual([
      ...THEIRS,
      { name: "vim", read: "", copied: "" },
    ]);
  }),
);

it.effect("a proposal answers what its command printed, the pane narrowed as it ran", () =>
  Effect.gen(function* () {
    const { quark, id, resize, shows, starts, prints, ends, ran, keyed } = yield* world;
    yield* full(ran);
    const proposing = yield* quark.agent
      .call(terminalsService.propose, { terminal: id, command: "deploy", why: "To ship it" })
      .pipe(Effect.forkScoped);
    const view = yield* quark.until(
      terminalsService.view,
      (now) => now.proposals[0]?.state.state === "asking",
    );
    const card = view.proposals[0];
    if (card?.state.state !== "asking") throw new Error("Not asked");
    const { start, generation, folder: cwd } = card.state;
    const approving = yield* quark
      .call(terminalsService.approve, {
        proposal: card.id,
        command: "deploy",
        start,
        generation,
        cwd,
      })
      .pipe(Effect.forkScoped);
    expect(yield* Queue.take(keyed)).toBe(DISPATCH_KEY);
    yield* starts("deploy", card.id);
    yield* Fiber.join(approving);
    yield* prints(printedBy("before", 12));
    yield* prints("halfway");
    yield* shows("halfway");
    yield* resize(60);
    yield* prints(printedBy("after", 12));
    yield* ends;
    expect(yield* Fiber.join(proposing)).toMatchObject({
      outcome: {
        kind: "ran",
        exit: 0,
        output: [printedBy("before", 12), "halfway", printedBy("after", 12)].join("\n"),
      },
    });
  }),
);

it.effect("a terminal drawn narrower is read back whole after a restart", () =>
  Effect.gen(function* () {
    const { quark, id, resize, ran } = yield* world;
    yield* full(ran);
    yield* resize(60);
    const text = () => quark.agent.call(terminalsService.read, { terminal: id, lines: 200 });
    const before = yield* text();
    yield* quark.restart;
    const after = yield* text();
    expect("text" in before && before.text).toContain(printedBy("pack", 12));
    expect("text" in after && after.text).toBe("text" in before && before.text);
  }),
);

/** An xterm of `cols` by 30, `scrollback` lines of history kept, that printed `lines`. */
const printedIn = (cols: number, scrollback: number, lines: readonly string[]) =>
  Effect.acquireRelease(
    Effect.callback<Xterm>((done) => {
      const term = new Xterm({ cols, rows: 30, scrollback, allowProposedApi: true });
      term.write(lines.join("\r\n"), () => done(Effect.succeed(term)));
    }),
    (term) => Effect.sync(() => term.dispose()),
  );
const rowsOf = ({ buffer: { normal } }: Xterm) =>
  Array.from({ length: normal.length }, (_, y) => normal.getLine(y)?.translateToString(true));
/** Each resize of xterm's own, and the history it had room for. */
const watched = (term: Xterm) => {
  const asked: { cols: number; rows: number; scrollback: number | undefined }[] = [];
  const resize = term.resize.bind(term);
  term.resize = (cols, rows) => {
    asked.push({ cols, rows, scrollback: term.options.scrollback });
    resize(cols, rows);
  };
  return asked;
};

it.effect("a full history keeps its newest lines and its limit, and little more on the way", () =>
  Effect.gen(function* () {
    const lines = Array.from({ length: 1_500 }, (_, n) => `${n} ${"日本 wide ".repeat(n % 20)}`);
    const all = yield* printedIn(200, 1_000_000, lines);
    const term = yield* printedIn(200, 1_000, lines);
    const asked = watched(term);
    resizeTo(term, 20, 30);
    all.resize(20, 30);
    expect(term.options.scrollback).toBe(1_000);
    expect(term.buffer.normal.length).toBe(1_030);
    // All but the oldest, which is cut where the history ends.
    expect(rowsOf(term).slice(20)).toEqual(rowsOf(all).slice(-1_010));
    for (const { scrollback = 0 } of asked) expect(scrollback).toBeLessThan(4.1 * 1_030);
  }),
);

it.effect("a history the wrapped lines still fit in is resized as xterm does, once", () =>
  Effect.gen(function* () {
    const lines = Array.from({ length: 400 }, (_, n) => `${n} ${"word ".repeat(n % 20)}`);
    const term = yield* printedIn(100, 1_000, lines);
    const asked = watched(term);
    for (const cols of [60, 60, 120]) resizeTo(term, cols, 30);
    expect(asked).toEqual([60, 60, 120].map((cols) => ({ cols, rows: 30, scrollback: 1_000 })));
  }),
);
