// Proposals on a real bash, through Terminal's service: an agent's call is
// the proposal, put to the person only at a clean prompt, taken back when that
// prompt goes, run exactly as they approved it, and answered as the shell's
// marks say. The person's side is the window's calls; the agent's, its own.

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type { Scope } from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import {
  ANSWER_MARGIN_MS,
  PROPOSE_CALL_MS,
  type ProposalView,
  RUN_WAIT_MS,
  STAYS_WAIT_MS,
} from "../src/model.js";
import { followed, PROPOSALS_PER_TERMINAL } from "../src/proposals.js";
import { HELLO_MS } from "../src/running.js";
import { terminalsService } from "../src/service.js";
import { type State, statusOf } from "../src/state.js";
import { TAIL_ROWS } from "../src/tail.js";
import { opened, rowUntil, shells, started, starting, until } from "./fixtures.js";
import { printing, scripted } from "./scripted.js";

const PANE = "pane-test";
type Quark = Effect.Success<ReturnType<typeof started>>["quark"];
type Asking = ProposalView & { readonly state: { readonly state: "asking" } };

/** The person's terminal with an agent allowed to propose there. */
const world = Effect.gen(function* () {
  const { quark, home } = yield* started(shells.bash as string, {
    permissions: { propose: true, read: true },
  });
  return { quark, home, id: yield* opened(quark) };
});

/** The agent's call, which is its proposal while it lasts. */
const propose = (quark: Quark, terminal: string, command: string) =>
  Effect.forkChild(
    quark.agent.call(terminalsService.propose, { terminal, command, why: "To check it" }),
  );

const isAsking = (each: ProposalView): each is Asking => each.state.state === "asking";

/** The first proposal put to the person that `holds`, once it is. */
const asked = (quark: Quark, holds: (each: Asking) => boolean = () => true) =>
  Effect.map(
    quark.until(terminalsService.view, (view) =>
      view.proposals.some((each) => isAsking(each) && holds(each)),
    ),
    (view) => view.proposals.find((each) => isAsking(each) && holds(each)) as Asking,
  );

/** Runs it as the card showed it, or as the person edited it. */
const approve = (quark: Quark, card: Asking, command = card.command) =>
  quark.call(terminalsService.approve, {
    proposal: card.id,
    command,
    start: card.state.start,
    generation: card.state.generation,
    cwd: card.state.folder,
  });

const typed = (quark: Quark, id: string, data: string) =>
  quark.call(terminalsService.input, { id, pane: PANE, data });

/** Whether any command finished there: nothing ran when none did. */
const ranNothing = (quark: Quark, terminal: string) =>
  Effect.map(
    Effect.flip(quark.agent.call(terminalsService.read, { terminal, command: 1 })),
    (failed) => failed._tag === "COMMAND_NOT_FOUND",
  );

/** Catches up with the terminal as a pane does until `text` is printed: on
 * the screen it starts from, or in what is printed after, pulled each time
 * its feed says the stream went on. */
const untilPrinted = (quark: Quark, id: string, text: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const feed = yield* quark.follow(terminalsService.feed, { id });
      let answer = yield* quark.call(terminalsService.pull, { id });
      let after = 0;
      let seen = "";
      while (true) {
        if (answer.kind === "snapshot") {
          after = answer.seq;
          seen = answer.data ?? "";
        } else
          for (const step of answer.steps) {
            after = step.seq;
            if (step.kind === "printed") seen += step.data;
          }
        if (seen.includes(text)) return;
        yield* feed.until(({ seq }) => seq > after);
        answer = yield* quark.call(terminalsService.pull, { id, after });
      }
    }),
  );

const proposalsNow = (quark: Quark) =>
  Effect.map(quark.read(terminalsService.view), (view) => view.proposals);

type Held = Parameters<typeof followed>[0][number];
const liveOf = (state: State) => {
  if (state.life.state !== "live") throw new Error(`Not live: ${state.life.state}`);
  return state.life;
};
type Decision =
  Held["decided"] extends Deferred.Deferred<infer A, infer E> ? { a: A; e: E } : never;

/** A proposal held at `terminal`, as `state` says, for `followed`. */
const held = (terminal: string, state: Held["state"]): Effect.Effect<Held, never, Scope> =>
  Effect.gen(function* () {
    return {
      id: "p1",
      terminal,
      agent: { name: "Claude" },
      command: "ls",
      why: "To see",
      call: undefined,
      state,
      decided: yield* Deferred.make<Decision["a"], Decision["e"]>(),
      scope: yield* Effect.scope,
    };
  });

it.effect(
  "a proposal its terminal holds is refused once that terminal starts again on a shell Terminal loads nothing into",
  () =>
    Effect.gen(function* () {
      // Started again on sh, which never says it is at a prompt.
      const terminal = yield* scripted(() => printing([]));
      yield* terminal.restart("/bin/sh", "/", "");
      const state = yield* until(terminal, ({ life }) => life.state === "live");
      for (const proposal of [
        yield* held("t0script", { state: "waiting" }),
        yield* held("t0script", {
          state: "asking",
          binding: { start: 1, generation: 1, cwd: "/" },
        }),
      ]) {
        const [next] = followed([proposal], "t0script", state);
        expect(next?.kind === "refuse" && next.why._tag).toBe("SHELL_NOT_INTEGRATED");
      }
    }),
);

describe.skipIf(!shells.bash)("a shell whose startup files hand over to another", () => {
  // Its integration loads after them, so it never says hello.
  const execs = "exec bash --norc --noprofile\n";
  it.effect(
    "is a shell without integration once Run's bound passes with no hello: open, its token gone, proposals refused",
    () =>
      Effect.gen(function* () {
        const { terminal } = yield* starting(shells.bash as string, {
          ".bashrc": execs,
          ".bash_profile": execs,
        });
        const before = yield* SubscriptionRef.get(terminal.state);
        expect(statusOf(before)).toEqual({ state: "starting" });
        const { dir } = liveOf(before).io;
        expect(existsSync(join(dir, "token"))).toBe(true);
        yield* TestClock.adjust(HELLO_MS);
        const after = yield* SubscriptionRef.get(terminal.state);
        expect(statusOf(after)).toEqual({ state: "open" });
        expect(existsSync(join(dir, "token"))).toBe(false);
        const [next] = followed(
          [yield* held(terminal.id, { state: "waiting" })],
          terminal.id,
          after,
        );
        expect(next?.kind === "refuse" && next.why._tag).toBe("SHELL_NOT_INTEGRATED");
      }),
  );
});

describe.skipIf(!shells.bash)("proposals on bash", () => {
  it.live("run as proposed: asked at the prompt, answered with status and output", () =>
    Effect.gen(function* () {
      const { quark, home, id } = yield* world;
      const call = yield* propose(quark, id, "echo hello; ls /nowhere-at-all");
      const card = yield* asked(quark);
      expect(card).toMatchObject({
        terminal: id,
        command: "echo hello; ls /nowhere-at-all",
        why: "To check it",
        state: { folder: home },
      });
      yield* approve(quark, card);
      // Run brings Terminal's window to the terminal it runs in.
      expect(quark.opened).toContainEqual(expect.objectContaining({ props: { terminal: id } }));
      const { outcome } = yield* Fiber.join(call);
      if (outcome.kind !== "ran") throw new Error(`It ${outcome.kind}`);
      expect(outcome.command).toBe("echo hello; ls /nowhere-at-all");
      expect(outcome.exit).not.toBe(0);
      expect(outcome.output).toMatch(/^hello\n.*nowhere-at-all/s);
      expect(yield* proposalsNow(quark)).toEqual([]);
      // Its run reads back the same later, by the name the answer gave it.
      expect(
        yield* quark.agent.call(terminalsService.read, { terminal: id, run: outcome.run }),
      ).toMatchObject({
        run: outcome.run,
        state: "ended",
        exit: outcome.exit,
        output: outcome.output,
      });
    }),
  );

  it.live("a quark's own agent is named on its proposal with that quark", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* Effect.forkChild(
        quark
          .ownAgent("helper")
          .call(terminalsService.propose, { terminal: id, command: "echo hi", why: "To check" }),
      );
      // The test host names a quark's agent by its key, and the quark "quark".
      expect((yield* asked(quark)).agent).toEqual({ name: "helper", quark: "quark" });
      yield* Fiber.interrupt(call);
    }),
  );

  it.effect(
    "a command still running when the call's wait ends is answered running, read later by its run",
    () =>
      Effect.gen(function* () {
        const { quark, id } = yield* world;
        const call = yield* propose(quark, id, "sleep 600");
        yield* approve(quark, yield* asked(quark));
        yield* quark.until(terminalsService.view, (view) =>
          view.proposals.some((each) => each.state.state === "running"),
        );
        // Thirty minutes on the test's clock, the command still going.
        yield* TestClock.adjust(RUN_WAIT_MS);
        const answered = call.pollUnsafe();
        expect(answered?._tag).toBe("Success");
        const { outcome } = yield* Fiber.join(call);
        if (outcome.kind !== "running") throw new Error(`It ${outcome.kind}`);
        expect(outcome.command).toBe("sleep 600");
        expect(
          yield* quark.agent.call(terminalsService.read, { terminal: id, run: outcome.run }),
        ).toMatchObject({ run: outcome.run, state: "running" });
      }),
  );

  it.live("a long output answers by its end, and its run finds the rest, running or ended", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(
        quark,
        id,
        "seq 9000; read a; exit_with() { return 4; }; exit_with",
      );
      const card = yield* asked(quark);
      yield* approve(quark, card);
      const find = { terminal: id, run: card.id, find: "8421" };
      const around = { output: "8418\n8419\n8420\n8421\n8422\n8423\n8424" };
      // Its last number is out: it waits at its `read`.
      yield* Effect.gen(function* () {
        const read = yield* quark.agent.call(terminalsService.read, { ...find, find: "9000" });
        return "output" in read && read.output?.endsWith("9000") === true;
      }).pipe(Effect.repeat({ until: (printed) => printed }));
      expect(yield* quark.agent.call(terminalsService.read, find)).toMatchObject({
        state: "running",
        ...around,
      });
      yield* typed(quark, id, "\r");
      const { outcome } = yield* Fiber.join(call);
      expect(outcome).toMatchObject({
        kind: "ran",
        exit: 4,
        output: expect.stringMatching(/\n8999\n9000$/),
        note: expect.stringContaining("before: 40"),
      });
      expect(yield* quark.agent.call(terminalsService.read, find)).toMatchObject({
        state: "ended",
        exit: 4,
        ...around,
      });
    }),
  );

  it.effect("one answered late is answered running before its call's hour is up", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "sleep 600");
      const card = yield* asked(quark);
      // The person answers 45 minutes into the call's hour.
      yield* TestClock.adjust(45 * 60_000);
      yield* approve(quark, card);
      yield* quark.until(terminalsService.view, (view) =>
        view.proposals.some((each) => each.state.state === "running"),
      );
      // Not 30 minutes on, past the call's end: a minute before it.
      yield* TestClock.adjust(PROPOSE_CALL_MS - ANSWER_MARGIN_MS - 45 * 60_000 - 1);
      expect(call.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
      // Joined with the clock standing there: answered by then, however many
      // turns its answer takes to arrive.
      expect((yield* Fiber.join(call)).outcome.kind).toBe("running");
    }),
  );

  it.effect("a server, which stays, is answered with what it printed while it runs on", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* Effect.forkChild(
        quark.agent.call(terminalsService.propose, {
          terminal: id,
          command: "echo port $((4000 + 173)); sleep 600",
          why: "To serve",
          stays: true,
        }),
      );
      const card = yield* asked(quark);
      yield* approve(quark, card);
      yield* quark.agent
        .call(terminalsService.read, { terminal: id, run: card.id })
        .pipe(Effect.repeat({ until: (read) => "output" in read && read.output === "port 4173" }));
      yield* TestClock.adjust(STAYS_WAIT_MS - 1);
      expect(call.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
      const { outcome } = yield* Fiber.join(call);
      if (outcome.kind !== "running") throw new Error(`It ${outcome.kind}`);
      expect(outcome.output).toBe("port 4173");
      // The next proposed there waits for it to stop, as for any command.
      const next = yield* propose(quark, id, "echo next");
      yield* quark.until(terminalsService.view, (view) =>
        view.proposals.some(({ state }) => state.state === "waiting" && state.for !== undefined),
      );
      yield* typed(quark, id, "\x03");
      expect((yield* asked(quark)).command).toBe("echo next");
      yield* Fiber.interrupt(next);
    }),
  );

  it.live("edited: the text the person approved is what runs and what the agent hears", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "echo one");
      yield* approve(quark, yield* asked(quark), "echo two");
      expect(yield* Fiber.join(call)).toEqual({
        outcome: {
          kind: "ran",
          run: expect.any(String),
          command: "echo two",
          exit: 0,
          output: "two",
        },
      });
    }),
  );

  it.live("denied with a reason: the agent hears it, and nothing runs", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "rm -rf build");
      const card = yield* asked(quark);
      yield* quark.call(terminalsService.deny, { proposal: card.id, reason: "Not on my machine" });
      expect(yield* Fiber.join(call)).toEqual({
        outcome: { kind: "denied", reason: "Not on my machine" },
      });
      expect(yield* ranNothing(quark, id)).toBe(true);
    }),
  );

  it.live("denied without a reason: the agent hears only that", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "rm -rf build");
      yield* quark.call(terminalsService.deny, { proposal: (yield* asked(quark)).id });
      expect(yield* Fiber.join(call)).toEqual({ outcome: { kind: "denied" } });
    }),
  );

  it.live("waits while a program runs, saying for what, and is asked once the prompt is back", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      yield* typed(quark, id, "sleep 1\r");
      yield* rowUntil(quark, id, (row) => row.status.state === "running");
      const call = yield* propose(quark, id, "echo after");
      yield* quark.until(terminalsService.view, (view) =>
        view.proposals.some(
          (each) => each.state.state === "waiting" && each.state.for === "sleep 1",
        ),
      );
      yield* approve(quark, yield* asked(quark));
      expect(yield* Fiber.join(call)).toMatchObject({ outcome: { kind: "ran", output: "after" } });
    }),
  );

  it.live("the person denies one that waits for a program, before it's asked", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      yield* typed(quark, id, "sleep 30\r");
      yield* rowUntil(quark, id, (row) => row.status.state === "running");
      const call = yield* propose(quark, id, "echo later");
      const view = yield* quark.until(terminalsService.view, (each) => each.proposals.length === 1);
      yield* quark.call(terminalsService.deny, {
        proposal: view.proposals[0]?.id as string,
        reason: "Busy",
      });
      expect(yield* Fiber.join(call)).toEqual({ outcome: { kind: "denied", reason: "Busy" } });
    }),
  );

  it.live("the prompt moving takes the question back; it's asked again in the new folder", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "pwd");
      const first = yield* asked(quark);
      yield* typed(quark, id, "cd /\r");
      const second = yield* asked(
        quark,
        (each) => each.state.generation !== first.state.generation,
      );
      expect(second.state.folder).toBe("/");
      // The card the person saw is stale: running from it is refused.
      expect((yield* Effect.flip(approve(quark, first)))._tag).toBe("PROMPT_MOVED");
      yield* approve(quark, second);
      expect(yield* Fiber.join(call)).toMatchObject({ outcome: { kind: "ran", output: "/" } });
    }),
  );

  it.live("a card for a prompt that was never the one asked at is refused", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "echo stale");
      const card = yield* asked(quark);
      // Another prompt of this shell, or the same number of the shell before.
      for (const stale of [
        { ...card, state: { ...card.state, generation: card.state.generation - 1 } },
        { ...card, state: { ...card.state, start: card.state.start - 1 } },
        { ...card, state: { ...card.state, folder: `${card.state.folder}/elsewhere` } },
      ])
        expect((yield* Effect.flip(approve(quark, stale)))._tag).toBe("PROMPT_MOVED");
      // Still asked, as it was.
      expect(yield* proposalsNow(quark)).toEqual([card]);
      yield* Fiber.interrupt(call);
      expect(yield* ranNothing(quark, id)).toBe(true);
    }),
  );

  it.live("two Runs of one card run it once: the second finds it gone", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "echo once");
      const card = yield* asked(quark);
      const runs = yield* Effect.all(
        [Effect.exit(approve(quark, card)), Effect.exit(approve(quark, card))],
        {
          concurrency: "unbounded",
        },
      );
      const refused = runs.flatMap((run) => (Exit.isFailure(run) ? [run] : []));
      expect(refused).toHaveLength(1);
      expect(
        refused.map((run) =>
          Exit.findErrorOption(run).pipe((found) => found._tag === "Some" && found.value._tag),
        ),
      ).toEqual(["PROPOSAL_GONE"]);
      expect(yield* Fiber.join(call)).toMatchObject({ outcome: { kind: "ran", output: "once" } });
      expect(
        (yield* Effect.flip(quark.agent.call(terminalsService.read, { terminal: id, command: 2 })))
          ._tag,
      ).toBe("COMMAND_NOT_FOUND");
    }),
  );

  it.live("a half-typed line keeps it from running; asked again, it says why", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "echo proposed");
      const first = yield* asked(quark);
      yield* typed(quark, id, "echo mi");
      yield* approve(quark, first);
      const second = yield* asked(quark, (each) => each.state.notice === "line");
      expect(yield* ranNothing(quark, id)).toBe(true);
      yield* typed(quark, id, "\x15");
      yield* approve(quark, second);
      expect(yield* Fiber.join(call)).toMatchObject({
        outcome: { kind: "ran", output: "proposed" },
      });
    }),
  );

  it.live("Ctrl+C during the command: the answer says interrupted", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      // `go!` is printed once the shell has handed the terminal to the command.
      const command = "printf 'go\\041\\n'; sleep 30";
      const call = yield* propose(quark, id, command);
      yield* approve(quark, yield* asked(quark));
      yield* untilPrinted(quark, id, "go!");
      yield* typed(quark, id, "\x03");
      expect(yield* Fiber.join(call)).toEqual({
        outcome: {
          kind: "interrupted",
          run: expect.any(String),
          command,
          output: expect.any(String),
        },
      });
    }),
  );

  it.live("the call ending takes its proposal away, and the next there is asked", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const first = yield* propose(quark, id, "echo never");
      const card = yield* asked(quark);
      const second = yield* propose(quark, id, "echo next");
      yield* quark.until(terminalsService.view, (view) => view.proposals.length === 2);
      yield* Fiber.interrupt(first);
      const next = yield* asked(quark, (each) => each.command === "echo next");
      expect((yield* proposalsNow(quark)).map((each) => each.id)).toEqual([next.id]);
      expect((yield* Effect.flip(approve(quark, card)))._tag).toBe("PROPOSAL_GONE");
      yield* approve(quark, next);
      expect(yield* Fiber.join(second)).toMatchObject({ outcome: { kind: "ran", output: "next" } });
    }),
  );

  it.live("the person turning proposals off while asked runs nothing", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "echo off");
      const card = yield* asked(quark);
      yield* quark.permit("propose", false);
      yield* approve(quark, card);
      expect((yield* Effect.flip(Fiber.join(call)))._tag).toBe("PERMISSION_OFF");
      expect(yield* ranNothing(quark, id)).toBe(true);
    }),
  );

  it.live("a Run the disk gets in the way of is a fault to the person and to the agent", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "echo unsent");
      const next = yield* propose(quark, id, "echo next");
      const card = yield* asked(quark);
      // The shell's private folder is gone: its payload can't be written.
      rmSync(join(quark.dataDir, "runs"), { recursive: true });
      expect(Exit.isFailure(yield* Effect.exit(approve(quark, card)))).toBe(true);
      // The agent isn't left waiting, and the next proposal there is asked.
      expect(Exit.isFailure(yield* Effect.exit(Fiber.join(call)))).toBe(true);
      yield* asked(quark, (each) => each.command === "echo next");
      expect((yield* proposalsNow(quark)).map((each) => each.command)).toEqual(["echo next"]);
      expect(yield* ranNothing(quark, id)).toBe(true);
      yield* Fiber.interrupt(next);
    }),
  );

  it.live("a terminal just opened is proposed to as soon as its shell has started", () =>
    Effect.gen(function* () {
      const { quark } = yield* started(shells.bash as string, { permissions: { propose: true } });
      // Opened, its shell not started yet: it waits a moment for a pane to size it.
      const { id } = yield* quark.call(terminalsService.create, {});
      const call = yield* propose(quark, id, "echo early");
      yield* approve(quark, yield* asked(quark));
      expect(yield* Fiber.join(call)).toMatchObject({ outcome: { kind: "ran", output: "early" } });
    }),
  );

  it.live.skipIf(!existsSync("/bin/sh"))(
    "a shell Terminal loads nothing into refuses a proposal, which would wait for good",
    () =>
      Effect.gen(function* () {
        const { quark } = yield* started("/bin/sh", { permissions: { propose: true } });
        const { id } = yield* quark.call(terminalsService.create, {});
        const refused = yield* Effect.flip(
          quark.agent.call(terminalsService.propose, {
            terminal: id,
            command: "ls",
            why: "To see",
          }),
        );
        expect(refused._tag).toBe("SHELL_NOT_INTEGRATED");
        expect(yield* proposalsNow(quark)).toEqual([]);
      }),
  );

  it.live("one at a time: the second waits under the first, then is asked", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const first = yield* propose(quark, id, "echo first");
      yield* asked(quark);
      const second = yield* propose(quark, id, "echo second");
      const both = yield* quark.until(terminalsService.view, (view) => view.proposals.length === 2);
      expect(both.proposals.map((each) => [each.command, each.state.state])).toEqual([
        ["echo first", "asking"],
        ["echo second", "waiting"],
      ]);
      yield* approve(quark, yield* asked(quark, (each) => each.command === "echo first"));
      expect(yield* Fiber.join(first)).toMatchObject({ outcome: { kind: "ran", output: "first" } });
      yield* approve(quark, yield* asked(quark, (each) => each.command === "echo second"));
      expect(yield* Fiber.join(second)).toMatchObject({
        outcome: { kind: "ran", output: "second" },
      });
    }),
  );

  it.live("the same command from the same agent may wait twice, each answered on its own", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const first = yield* propose(quark, id, "echo once");
      const again = yield* propose(quark, id, "echo once");
      const view = yield* quark.until(terminalsService.view, (each) => each.proposals.length === 2);
      const [one, two] = view.proposals.map((each) => each.id);
      expect(one).not.toBe(two);
      yield* quark.call(terminalsService.deny, { proposal: one as string });
      expect(yield* Fiber.join(first)).toEqual({ outcome: { kind: "denied" } });
      yield* quark.call(terminalsService.deny, {
        proposal: (yield* asked(quark)).id,
        reason: "Again",
      });
      expect(yield* Fiber.join(again)).toEqual({ outcome: { kind: "denied", reason: "Again" } });
    }),
  );

  it.live("a terminal holds so many proposals; one more is refused", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      for (let at = 0; at < PROPOSALS_PER_TERMINAL; at++) yield* propose(quark, id, `echo ${at}`);
      yield* quark.until(
        terminalsService.view,
        (view) => view.proposals.length === PROPOSALS_PER_TERMINAL,
      );
      const refused = yield* Effect.flip(
        quark.agent.call(terminalsService.propose, {
          terminal: id,
          command: "ls",
          why: "One more",
        }),
      );
      expect(refused._tag).toBe("TOO_MANY_PROPOSALS");
      expect(yield* proposalsNow(quark)).toHaveLength(PROPOSALS_PER_TERMINAL);
    }),
  );

  it.live("while its command runs, its tail is the line run and the last rows it printed", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { quark, id } = yield* world;
        // Each `read` holds it until the test presses Enter.
        const command = "echo first; read a; seq 1 40; read b";
        const call = yield* propose(quark, id, command);
        const card = yield* asked(quark);
        yield* approve(quark, card);
        const tail = yield* quark.follow(terminalsService.tail, { terminal: id, run: card.id });
        expect(yield* tail.until(({ output }) => output.includes("first"))).toEqual({
          command,
          output: "first",
        });
        yield* typed(quark, id, "\r");
        const last = yield* tail.until(({ output }) => output.endsWith("\n40"));
        expect(last.command).toBe(command);
        // Its last rows only: the eleven above the cursor's empty row, or
        // twelve while the cursor is still on 40's.
        const shown = last.output.split("\n");
        expect([TAIL_ROWS - 1, TAIL_ROWS]).toContain(shown.length);
        expect(shown).toEqual(Array.from(shown, (_, n) => String(41 - shown.length + n)));
        yield* typed(quark, id, "\r");
        // The answer has all of it.
        const { outcome } = yield* Fiber.join(call);
        expect(outcome).toMatchObject({ kind: "ran", exit: 0 });
        expect(outcome.kind === "ran" && outcome.output).toMatch(/^first\n\n1\n2\n.*\n40$/s);
      }),
    ),
  );

  it.live("a tail of one line longer than its rows is its last rows, cut mid-line", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { quark, id } = yield* world;
        // One line of 20,000 characters, hundreds of rows at any width.
        const command = "head -c 20000 /dev/zero | tr '\\0' x; echo; read b";
        const call = yield* propose(quark, id, command);
        const card = yield* asked(quark);
        yield* approve(quark, card);
        const pulled = yield* quark.call(terminalsService.pull, { id });
        const cols = pulled.kind === "snapshot" ? pulled.cols : 0;
        const tail = yield* quark.follow(terminalsService.tail, { terminal: id, run: card.id });
        const last = yield* tail.until(
          ({ output }) => output.endsWith("x") && output.length >= (TAIL_ROWS - 1) * cols,
        );
        expect(last.output.length).toBeLessThanOrEqual(TAIL_ROWS * cols);
        expect(last.output).toMatch(/^x+$/);
        yield* typed(quark, id, "\r");
        expect((yield* Fiber.join(call)).outcome).toMatchObject({ kind: "ran", exit: 0 });
      }),
    ),
  );

  it.live("closing the terminal while its command runs answers at once", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "sleep 30");
      yield* approve(quark, yield* asked(quark));
      yield* rowUntil(quark, id, (row) => row.status.state === "running");
      yield* quark.call(terminalsService.close, { id });
      expect(yield* Fiber.join(call)).toMatchObject({
        outcome: { kind: "unknown", run: expect.any(String), command: "sleep 30" },
      });
    }),
  );

  it.live("a command with control characters is refused before anyone is asked", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const refused = yield* Effect.flip(
        quark.agent.call(terminalsService.propose, {
          terminal: id,
          command: "echo \x1b[8mhidden",
          why: "To hide it",
        }),
      );
      expect(refused).toMatchObject({
        _tag: "COMMAND_REFUSED",
        problem: expect.stringMatching(/U\+001B/),
      });
      expect(yield* proposalsNow(quark)).toEqual([]);
    }),
  );

  // Told only when no pane shows the terminal: the card at its prompt is
  // what a person looking there reads. Checked once its command ran, long
  // after it was asked.
  it.live("a proposal no pane shows is told to the person", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      const call = yield* propose(quark, id, "echo told");
      yield* approve(quark, yield* asked(quark));
      yield* Fiber.join(call);
      expect(quark.notified).toContainEqual(
        expect.objectContaining({
          title: expect.stringContaining("wants to run echo told"),
          key: `proposal-${id}`,
        }),
      );
    }),
  );

  it.live("a proposal a pane shows is told to nobody", () =>
    Effect.gen(function* () {
      const { quark, id } = yield* world;
      // A pane in sight reads its feed.
      yield* quark.follow(terminalsService.feed, { id });
      const call = yield* propose(quark, id, "echo quiet");
      yield* approve(quark, yield* asked(quark));
      yield* Fiber.join(call);
      expect(quark.notified.filter((each) => each.key === `proposal-${id}`)).toEqual([]);
    }),
  );
});
