// What was asked for is done whether or not Terminal's window comes: with
// Matter off screen it can't open one, and neither an agent's open nor the
// person's Run may fail after it took effect.

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { terminalsService } from "../src/service.js";
import { opened, shells, started } from "./fixtures.js";

const shell = shells.bash ?? shells.zsh;

it.live.skipIf(!shell)(
  "an agent's open answers its terminal when the window can't open, so asking again isn't needed",
  () =>
    Effect.gen(function* () {
      const { quark, home } = yield* started(shell as string, {
        windowFails: true,
        permissions: { propose: true },
        answer: () => "confirmed",
      });
      const made = yield* quark.agent.call(terminalsService.open, { cwd: home, name: "Asked" });
      expect(made).toMatchObject({ folder: home });
      expect((yield* quark.read(terminalsService.view)).terminals.map((row) => row.id)).toEqual([
        made.id,
      ]);
    }),
);

it.live.skipIf(!shell)(
  "a Run answers the person, and the agent hears how it went, when the window can't open",
  () =>
    Effect.gen(function* () {
      const { quark } = yield* started(shell as string, {
        windowFails: true,
        permissions: { propose: true },
      });
      const id = yield* opened(quark);
      const answer = yield* quark.agent
        .call(terminalsService.propose, { terminal: id, command: "echo ran", why: "Check" })
        .pipe(Effect.forkScoped);
      const view = yield* quark.until(
        terminalsService.view,
        (now) => now.proposals[0]?.state.state === "asking",
      );
      const proposal = view.proposals[0];
      if (proposal?.state.state !== "asking") throw new Error("No proposal at the prompt");
      yield* quark.call(terminalsService.approve, {
        proposal: proposal.id,
        command: proposal.command,
        start: proposal.state.start,
        generation: proposal.state.generation,
        cwd: proposal.state.folder,
      });
      expect(yield* Fiber.join(answer)).toMatchObject({
        outcome: { kind: "ran", command: "echo ran", exit: 0, output: "ran" },
      });
    }),
);
