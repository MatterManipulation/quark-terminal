// A terminal over a scripted program instead of a shell, for tests that need
// a shell's marks but no shell: its PTY prints what the script makes of the
// run's real token, as the integration would, and its program ends when the
// script does. Nothing waits on time; the test's clock is the terminal's.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Processes, type Pty } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { escapeValue } from "../src/marks.js";
import { DEFAULT_SETTINGS } from "../src/model.js";
import { makeTerminal } from "../src/terminal.js";
import { homeWith } from "./fixtures.js";

/** What the program prints, given the token its marks are trusted by, which
 * of the shells started it is (1 for the first), and the folder it started in. */
export type Script = (token: string, run: number, cwd: string) => Stream.Stream<string>;

/** A mark as the integration prints it: its OSC number, the token, the fields. */
export const markWith = (token: string) => (ident: number, fields: string) =>
  `\x1b]${ident};mt=${token};${fields}\x07`;

/** An integrated shell's hello, saying it takes dispatched commands, and its
 * prompt `generation` in `cwd`, waiting for input. */
export const atPrompt = (token: string, generation = 1, cwd = "/") => {
  const mark = markWith(token);
  return `${mark(6973, "hello;shell=zsh;dispatch=1")}${mark(133, `A;cwd=${escapeValue(cwd)};gen=${generation}`)}$ ${mark(133, "B")}`;
};

/** Matter's processes, each PTY running `script`: the nth started prints
 * what `script` makes of its token (empty for a shell given none), `n`
 * and its folder.
 * `wrote` hears each write a PTY takes. */
export const scriptedProcesses = (
  script: Script,
  wrote: (data: string) => Effect.Effect<void> = () => Effect.void,
): (typeof Processes)["Service"] => {
  let started = 0;
  return {
    command: () => Effect.die(new Error("Terminal starts no commands.")),
    pty: (_file, _args, { env, cwd }) =>
      Effect.gen(function* () {
        const run = ++started;
        const dir = env?.MT_RUN ?? env?.MATTER_TERMINAL_DIR;
        const token =
          dir === undefined
            ? ""
            : yield* Effect.promise(() => readFile(join(dir, "token"), "utf8").catch(() => ""));
        return {
          output: script(token, run, cwd ?? ""),
          write: wrote,
          resize: () => Effect.void,
          // Asked only once its output has ended.
          exited: Effect.succeed({ kind: "exited" as const, code: 0 }),
        } satisfies Pty;
      }),
  };
};

/** A terminal of `cols` by `rows` whose shells run `script`, each in a run
 * folder of its own, removed with the scope. `wrote` hears each write its
 * PTY takes. Started with `restart`, it starts at once. */
export const scripted = (
  script: Script,
  options: {
    cols?: number;
    rows?: number;
    scrollback?: number;
    wrote?: (data: string) => Effect.Effect<void>;
  } = {},
) =>
  Effect.gen(function* () {
    const runs = yield* homeWith();
    const processes = scriptedProcesses(script, options.wrote);
    return yield* makeTerminal(
      "t0script",
      {
        runs,
        launch: (_program, dir) => ({ file: "/bin/sh", args: [], env: { MT_RUN: dir } }),
        settings: Effect.succeed({
          ...DEFAULT_SETTINGS,
          scrollback: options.scrollback ?? 1_000,
        }),
        endedUnseen: () => Effect.void,
      },
      {
        cols: options.cols ?? 80,
        rows: options.rows ?? 10,
        // An integrating shell: its run folder holds the token.
        program: "/bin/zsh",
        life: { state: "ended", how: "Ended" },
      },
    ).pipe(Effect.provideService(Processes, processes));
  });

/** What prints `chunks`, then keeps running. */
export const printing = (chunks: readonly string[]) =>
  Stream.concat(Stream.fromIterable(chunks), Stream.never);
