import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Processes } from "@matter/sdk/backend";
import { type PersonAnswer, type PersonOptions, startQuark } from "@matter/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import definition from "../src/index.js";
import { Machine } from "../src/machine.js";
import { terminalsService } from "../src/service.js";
import { homeWith, noPalette, opened } from "./fixtures.js";
import { atPrompt, printing, scriptedProcesses } from "./scripted.js";

// No real shell: any start or input before consent is observable here.
const rig = (person: PersonOptions = {}) =>
  Effect.gen(function* () {
    const home = yield* homeWith({ bash: "" });
    const shell = join(home, "bash");
    const starts: string[] = [];
    const writes: string[] = [];
    const quark = yield* startQuark(definition, {
      ...person,
      permissions: { propose: true },
      provide: Layer.mergeAll(
        noPalette,
        Layer.succeed(Machine, {
          home,
          login: shell,
          shells: [{ program: shell, login: true }],
          symbols: "",
          launch: (_program, run) => ({ file: process.execPath, args: [], env: { MT_RUN: run } }),
        }),
        Layer.succeed(
          Processes,
          scriptedProcesses(
            (token, _run, cwd) => {
              starts.push(cwd);
              return printing([atPrompt(token, 1, cwd)]);
            },
            (data) => Effect.sync(() => void writes.push(data)),
          ),
        ),
      ),
    });
    return { quark, home, starts, writes };
  });

it.effect("an agent's open changes nothing before consent or on a no", () =>
  Effect.gen(function* () {
    const shown = yield* Deferred.make<void>();
    const answer = yield* Deferred.make<PersonAnswer>();
    const { quark, home, starts } = yield* rig({
      answer: () => Effect.andThen(Deferred.succeed(shown, undefined), Deferred.await(answer)),
    });
    const saved = yield* quark.read(terminalsService.saved);
    const view = yield* quark.read(terminalsService.view);
    const files = Effect.promise(() =>
      readdir(quark.dataDir, { recursive: true }).then((names) => names.sort()),
    );
    const before = yield* files;
    const opening = yield* quark.agent
      .call(terminalsService.open, { cwd: home })
      .pipe(Effect.forkScoped);
    yield* Deferred.await(shown);
    const pending = {
      saved: yield* quark.read(terminalsService.saved),
      view: yield* quark.read(terminalsService.view),
      files: yield* files,
      starts: [...starts],
      windows: [...quark.opened],
    };
    yield* Deferred.succeed(answer, "cancelled");
    expect(yield* Effect.flip(Fiber.join(opening))).toMatchObject({ _tag: "DECLINED" });
    expect(pending).toEqual({ saved, view, files: before, starts: [], windows: [] });
    expect(quark.asked).toHaveLength(1);
    expect(yield* quark.read(terminalsService.saved)).toEqual(saved);
    expect(yield* quark.read(terminalsService.view)).toEqual(view);
    expect(yield* files).toEqual(before);
    expect(starts).toEqual([]);
    expect(quark.opened).toEqual([]);
  }),
);

it.effect("an agent's proposal sends nothing before Run or on Deny", () =>
  Effect.gen(function* () {
    const { quark, starts, writes } = yield* rig();
    const terminal = yield* opened(quark);
    const saved = yield* quark.read(terminalsService.saved);
    const view = yield* quark.read(terminalsService.view);
    const files = Effect.promise(() =>
      readdir(quark.dataDir, { recursive: true }).then((names) => names.sort()),
    );
    const onDisk = yield* files;
    const before = [...writes];
    const shells = [...starts];
    const windows = [...quark.opened];
    const proposing = yield* quark.agent
      .call(terminalsService.propose, { terminal, command: "echo reviewed", why: "Check" })
      .pipe(Effect.forkScoped);
    const asking = yield* quark.until(
      terminalsService.view,
      (now) => now.proposals[0]?.state.state === "asking",
    );
    expect(writes).toEqual(before);
    expect(starts).toEqual(shells);
    expect(quark.opened).toEqual(windows);
    expect(asking.terminals).toEqual(view.terminals);
    expect(yield* quark.read(terminalsService.saved)).toEqual(saved);
    expect(yield* files).toEqual(onDisk);
    yield* quark.call(terminalsService.deny, { proposal: asking.proposals[0]?.id as string });
    expect(yield* Fiber.join(proposing)).toEqual({ outcome: { kind: "denied" } });
    expect(writes).toEqual(before);
    expect(starts).toEqual(shells);
    expect(quark.opened).toEqual(windows);
    expect(yield* quark.read(terminalsService.saved)).toEqual(saved);
    expect(yield* quark.read(terminalsService.view)).toEqual(view);
    expect(yield* files).toEqual(onDisk);
  }),
);
