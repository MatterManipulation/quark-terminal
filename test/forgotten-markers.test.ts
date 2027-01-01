// Forgotten commands, out-of-order marks and Clear leave no markers behind in
// the backend twin's xterm.

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { describe } from "vitest";
import { outputOf } from "../src/screen.js";
import { until } from "./fixtures.js";
import { atPrompt, markWith, scripted } from "./scripted.js";

const KEPT = 1_000;

/** A scripted terminal whose shell reads pieces pushed into `chunks`, ending
 * once `chunks` is shut down. */
const liveScripted = (scrollback = 10_000) =>
  Effect.gen(function* () {
    const chunks = yield* Queue.unbounded<string>();
    let token = "";
    const terminal = yield* scripted(
      (tok) => {
        token = tok;
        return Stream.fromQueue(chunks);
      },
      { cols: 80, rows: 24, scrollback },
    );
    yield* terminal.restart("/bin/zsh", "/work", "");
    yield* until(terminal, (s) => s.life.state === "live");
    return {
      terminal,
      push: (data: string) => Queue.offer(chunks, data),
      token: () => token,
      mark: () => markWith(token),
      done: () => Queue.shutdown(chunks),
    };
  });

describe("twin markers", () => {
  it.effect("drops markers of commands past 1,000", () =>
    Effect.gen(function* () {
      const { terminal, push, mark, done } = yield* liveScripted(10_000);
      const osc = mark();
      const total = KEPT + 200;
      yield* push(osc(6973, "hello;shell=zsh;dispatch=1"));
      let batch = "";
      for (let i = 1; i <= total; i++) {
        batch += `${osc(133, `A;cwd=/work;gen=${i}`)}${osc(133, "B")}$ cmd ${i}\r\n${osc(133, `C;cl=cmd${i}`)}out ${i}\r\n${osc(133, "D;0")}`;
        if (i % 200 === 0) {
          yield* push(batch);
          batch = "";
        }
      }
      if (batch) yield* push(batch);
      const state = yield* until(
        terminal,
        (s) => s.numbered >= total && s.blocks[s.blocks.length - 1]?.end !== undefined,
      );

      expect(state.blocks).toHaveLength(KEPT);
      // At most three markers (prompt, command, end) per kept command.
      expect(terminal.twin.xterm.markers.length).toBeLessThanOrEqual(3 * KEPT);

      // The oldest kept command still reads back whole though the one before it was dropped.
      const oldest = state.blocks[0];
      const newest = state.blocks[state.blocks.length - 1];
      expect(oldest).toBeDefined();
      expect(newest).toBeDefined();
      if (!oldest || !newest) return;
      expect(
        outputOf(terminal.twin.xterm.buffer.normal, state.blocks, state.numbered, oldest.id),
      ).toEqual({ output: `out ${oldest.id}`, truncated: false });
      expect(
        outputOf(terminal.twin.xterm.buffer.normal, state.blocks, state.numbered, newest.id),
      ).toEqual({ output: `out ${newest.id}`, truncated: false });
      expect(outputOf(terminal.twin.xterm.buffer.normal, state.blocks, state.numbered, 1)).toEqual({
        output: "",
        truncated: true,
      });
      yield* done();
    }),
  );

  it.effect("disposes markers for out-of-order marks", () =>
    Effect.gen(function* () {
      const { terminal, push, mark, done } = yield* liveScripted(1_000);
      const osc = mark();
      yield* push(
        `${osc(6973, "hello;shell=zsh;dispatch=1")}${osc(133, "C;cl=stray")}hi\r\n${osc(133, "D;0")}\x1b]2;parsed\x07`,
      );
      yield* until(terminal, (s) => s.title === "parsed");
      expect(terminal.twin.xterm.markers).toHaveLength(0);
      yield* done();
    }),
  );

  it.effect("clear drops every marker while keeping a running command's post-clear output", () =>
    Effect.gen(function* () {
      const { terminal, push, token, mark, done } = yield* liveScripted(1_000);
      const osc = mark();
      yield* push(atPrompt(token(), 1, "/work"));
      let batch = "";
      for (let i = 1; i <= 20; i++) {
        batch += `${osc(133, `A;cwd=/work;gen=${i + 1}`)}${osc(133, "B")}$ c${i}\r\n${osc(133, `C;cl=c${i}`)}out ${i}\r\n${osc(133, "D;0")}`;
      }
      batch += `${osc(133, "A;cwd=/work;gen=22")}${osc(133, "B")}$ live\r\n${osc(133, "C;cl=live")}before\r\n`;
      yield* push(batch);
      yield* until(
        terminal,
        (s) => s.numbered >= 22 && s.blocks[s.blocks.length - 1]?.command?.line === "live",
      );
      expect(terminal.twin.xterm.markers.length).toBeGreaterThan(20);

      yield* terminal.clear;
      expect(terminal.twin.xterm.markers).toHaveLength(0);

      // Output printed after Clear still belongs to the running command, marked truncated.
      yield* push(`after\r\n${osc(133, "D;0")}`);
      const state = yield* until(terminal, (s) => s.blocks[s.blocks.length - 1]?.end !== undefined);
      const running = state.blocks[0];
      expect(running).toBeDefined();
      if (!running) return;
      expect(
        outputOf(terminal.twin.xterm.buffer.normal, state.blocks, state.numbered, running.id),
      ).toEqual({ output: "after", truncated: true });
      // A finished command cleared away still answers truncated via `numbered`.
      expect(outputOf(terminal.twin.xterm.buffer.normal, state.blocks, state.numbered, 2)).toEqual({
        output: "",
        truncated: true,
      });
      yield* done();
    }),
  );

  it.effect("a clear under a full-screen program leaves each command its own output", () =>
    Effect.gen(function* () {
      const { terminal, push, token, mark, done } = yield* liveScripted(1_000);
      const osc = mark();
      const command = (gen: number, line: string, printed: string) =>
        `${osc(133, `A;cwd=/work;gen=${gen}`)}${osc(133, "B")}$ ${line}\r\n${osc(133, `C;cl=${line}`)}${printed}`;
      yield* push(atPrompt(token(), 1, "/work"));
      yield* push(`${command(2, "first", "one\r\n")}${osc(133, "D;0")}`);
      yield* push(`${command(3, "full", "")}\x1b[?1049hits own screen\x1b]2;drawn\x07`);
      yield* until(terminal, (s) => s.title === "drawn");
      yield* terminal.clear;
      yield* push(`\x1b[?1049lbye\r\n${osc(133, "D;0")}`);
      const state = yield* until(terminal, (s) => s.blocks[s.blocks.length - 1]?.end !== undefined);
      const printed = state.blocks
        .filter((each) => each.command)
        .map(({ id }) =>
          outputOf(terminal.twin.xterm.buffer.normal, state.blocks, state.numbered, id),
        );
      expect(printed).toEqual([
        { output: "one", truncated: false },
        { output: "bye", truncated: false },
      ]);
      yield* done();
    }),
  );
});
