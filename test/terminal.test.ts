// One terminal on a real shell: its shell's life, and what a long command's
// end tells the person. Skipped on a machine with neither zsh nor bash.

import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { statusOf } from "../src/state.js";
import type { Terminal } from "../src/terminal.js";
import { atInput, commandsOf, finished, open, shells, until } from "./fixtures.js";

const shell = shells.zsh ?? shells.bash;

/** Once what the end of `command` tells has been decided: the log step that
 * carries its end comes after. */
const toldOrNot = (terminal: Terminal, command: string) =>
  SubscriptionRef.changes(terminal.log).pipe(
    Stream.filter((log) =>
      log.steps.some(
        (step) =>
          step.kind === "printed" &&
          step.blocks.some((block) => block.command === command && block.exit !== undefined),
      ),
    ),
    Stream.runHead,
  );

describe.skipIf(!shell)("a terminal on a real shell", () => {
  const program = shell as string;

  it.live("a long command's end is told, and marks the terminal, when no pane shows it", () =>
    Effect.gen(function* () {
      const told = yield* Deferred.make<string>();
      const { terminal } = yield* open(program, {
        notifyAfter: 0,
        endedUnseen: (command, exit) => Deferred.succeed(told, `${command} ${exit}`),
      });
      yield* terminal.input("pane-one", "false\r");
      expect(yield* Deferred.await(told)).toBe("false 1");
      expect(yield* SubscriptionRef.get(terminal.state)).toMatchObject({
        unseen: true,
        failed: true,
      });
    }),
  );

  it.live("a command's end is told to nobody while a pane shows the terminal", () =>
    Effect.gen(function* () {
      const told: string[] = [];
      const { terminal } = yield* open(program, {
        notifyAfter: 0,
        endedUnseen: (command) => Effect.sync(() => told.push(command)),
      });
      // A pane in sight reads its feed.
      yield* terminal.feedOpen;
      yield* terminal.input("pane-one", "true\r");
      yield* until(terminal, finished(1));
      yield* toldOrNot(terminal, "true");
      expect(told).toEqual([]);
      expect((yield* SubscriptionRef.get(terminal.state)).unseen).toBe(false);
    }),
  );

  it.live("a quick command's end is told to nobody", () =>
    Effect.gen(function* () {
      const told: string[] = [];
      const { terminal } = yield* open(program, {
        notifyAfter: 3_600,
        endedUnseen: (command) => Effect.sync(() => told.push(command)),
      });
      yield* terminal.input("pane-one", "true\r");
      yield* until(terminal, finished(1));
      yield* toldOrNot(terminal, "true");
      expect(told).toEqual([]);
    }),
  );

  it.live("its shell's exit ends it, and it starts again under what it showed", () =>
    Effect.gen(function* () {
      const { terminal, home } = yield* open(program);
      yield* terminal.input("pane-one", "echo before\r");
      yield* until(terminal, finished(1));
      yield* terminal.input("pane-one", "exit\r");
      const ended = yield* until(terminal, (state) => state.life.state === "ended");
      expect(statusOf(ended)).toEqual({ state: "ended", how: "Ended" });
      yield* terminal.restart(program, home, "\r\n-- again --\r\n");
      yield* until(terminal, atInput);
      yield* terminal.input("pane-one", "echo after\r");
      yield* until(terminal, finished(2));
      expect((yield* commandsOf(terminal)).map((each) => each.command)).toEqual([
        "echo before",
        "echo after",
      ]);
    }),
  );

  it.live("a restart leaves a shell that still runs as it is", () =>
    Effect.gen(function* () {
      const { terminal, home } = yield* open(program);
      const before = yield* SubscriptionRef.get(terminal.state);
      yield* terminal.restart(program, home, "banner");
      expect((yield* SubscriptionRef.get(terminal.state)).life).toBe(before.life);
    }),
  );
});
