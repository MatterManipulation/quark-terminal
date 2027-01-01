// Terminal with real shells on a real pseudo-terminal (test/relay.ts): their
// integration's marks, commands as blocks, dispatch from a clean prompt, and
// forged marks. Each shell this machine lacks is skipped; the lab runs them.

import { readFileSync, realpathSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { type Dispatched, type Finish, recorded } from "../src/commands.js";
import { payloadOf } from "../src/marks.js";
import { outputOf } from "../src/screen.js";
import { DISPATCH_KEY } from "../src/sending.js";
import { cwdOf, integratedOf, laneOf, type State, statusOf } from "../src/state.js";
import type { Terminal } from "../src/terminal.js";
import {
  atInput,
  claude,
  commandsOf,
  finished,
  INTEGRATION,
  open,
  outcomeOf,
  platform,
  promptOf,
  shells,
  starting,
  textOf,
  until,
  untilShown,
} from "./fixtures.js";
import { shellAt } from "./relay.js";

const stateOf = (terminal: Terminal) => SubscriptionRef.get(terminal.state);
const liveOf = (state: State) => {
  if (state.life.state !== "live") throw new Error(`Not live: ${state.life.state}`);
  return state.life;
};
/** The output of the command `run` ran, as `read` answers it. */
const printedBy = (terminal: Terminal, state: State, run: string) => {
  const found = state.runs.get(run);
  const block = found && "block" in found ? found.block : undefined;
  return block === undefined
    ? undefined
    : outputOf(terminal.twin.xterm.buffer.normal, state.blocks, state.numbered, block);
};
/** Answers a terminal gives to "where is the cursor?", none or more. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: each starts with ESC.
const CURSOR_REPORTS = /^(\x1b\[\d+;\d+R)*$/;
/** Until the line `text` is printed on its own, as a command's output: the
 * command line that prints it spells it otherwise. */
const untilPrinted = (terminal: Terminal, text: string) =>
  untilShown(terminal, (shown) => shown.split("\n").some((line) => line.trim() === text));

for (const [name, program] of Object.entries(shells)) {
  describe.skipIf(!program)(name, () => {
    const shell = program as string;
    // A dispatch to PowerShell on Linux and macOS can be lost (DESIGN.md's known
    // limit, under "Dispatch is a file and a key"): its cases run where it
    // holds, and come back with the key's change by dropping this condition.
    const dispatching = name === "pwsh" && platform !== "win32" ? it.live.skip : it.live;

    it.live("a command the person typed is a block, with its line, output and status", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        const state = yield* stateOf(terminal);
        expect(integratedOf(state)).toBe(true);
        expect(laneOf(state).takes).toBe(true);
        yield* terminal.input("pane-one", "echo hi; false\r");
        yield* until(terminal, finished(1));
        const [done] = yield* commandsOf(terminal);
        expect(done).toMatchObject({
          command: "echo hi; false",
          exit: 1,
          printed: { output: "hi", truncated: false },
        });
        expect((yield* stateOf(terminal)).failed).toBe(true);
      }),
    );

    it.live("the folder follows the shell", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        const { generation } = yield* promptOf(terminal);
        yield* terminal.input("pane-one", "cd /\r");
        const next = yield* until(
          terminal,
          (state) =>
            state.life.state === "live" &&
            state.life.shell.phase.phase === "input" &&
            state.life.shell.phase.generation > generation,
        );
        expect(cwdOf(next)).toBe(realpathSync("/"));
      }),
    );

    dispatching("a dispatched command runs whole, as approved: no history expansion", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        const command = `printf '%s\\n' 'a!b' "x;y"`;
        const dispatched = yield* terminal.dispatch(
          "p-1",
          command,
          yield* promptOf(terminal),
          claude,
        );
        expect(yield* outcomeOf(dispatched)).toEqual({ kind: "ended", exit: 0 });
        const [done] = yield* commandsOf(terminal);
        expect(done).toMatchObject({
          command,
          exit: 0,
          run: "p-1",
          printed: { output: "a!b\nx;y" },
        });
        expect((yield* stateOf(terminal)).runs.get("p-1")).toEqual({
          state: "finished",
          block: done?.id,
          outcome: { kind: "ended", exit: 0 },
        });
      }),
    );

    dispatching("a half-typed line refuses the dispatch and stays as typed", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        const binding = yield* promptOf(terminal);
        yield* terminal.input("pane-one", "ech");
        expect(yield* terminal.dispatch("p-2", "echo nope", binding, claude)).toEqual({
          kind: "refused",
          why: "line",
        });
        yield* terminal.input("pane-one", "o kept\r");
        yield* until(terminal, finished(1));
        expect((yield* commandsOf(terminal)).map((each) => each.command)).toEqual(["echo kept"]);
      }),
    );

    it.live("a prompt other than the one approved refuses before anything is sent", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        const binding = yield* promptOf(terminal);
        const stale = { ...binding, generation: binding.generation - 1 };
        expect(yield* terminal.dispatch("p-3", "echo stale", stale, claude)).toEqual({
          kind: "refused",
          why: "another-prompt",
        });
        expect(yield* commandsOf(terminal)).toEqual([]);
      }),
    );

    it.live("a mark a program prints without the token is only drawn", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        // A forged end with a status of 7 and a forged prompt, then the command's real end.
        yield* terminal.input(
          "pane-one",
          "printf '\\033]133;D;7;mt=00000000000000000000000000000000\\007\\033]133;A;cwd=/x\\007'; false\r",
        );
        const state = yield* until(terminal, finished(1));
        expect(
          (yield* commandsOf(terminal)).map(({ command, exit }) => ({ command, exit })),
        ).toEqual([{ command: expect.stringContaining("printf"), exit: 1 }]);
        expect(cwdOf(state)).not.toBe("/x");
      }),
    );

    dispatching("Ctrl+C stops a dispatched command, and its status says so", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        // Print the marker from the foreground job, after the shell hands it the terminal.
        const dispatched = yield* terminal.dispatch(
          "p-4",
          "sh -c 'printf \"go\\041\\n\"; exec sleep 30'",
          yield* promptOf(terminal),
          claude,
        );
        expect(dispatched.kind).toBe("started");
        yield* untilPrinted(terminal, "go!");
        yield* terminal.input("pane-one", "\x03");
        const outcome = yield* outcomeOf(dispatched);
        expect(outcome.kind).toBe("ended");
        if (name !== "pwsh") expect(outcome).toEqual({ kind: "ended", exit: 130 });
      }),
    );

    // Keys typed while a command is dispatched reach the shell in their order
    // beside the dispatch's key: before it, the line isn't empty and the shell
    // refuses; after it, they reach what runs. Never a mix: the two orderings
    // a person can make, each forced.
    dispatching("keys that reach the shell before a dispatch's key refuse it for the line", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        const binding = yield* promptOf(terminal);
        // Taken by the PTY before the dispatch begins.
        yield* terminal.input("pane-one", "zz");
        const dispatched = yield* terminal.dispatch("p-6", "echo approved", binding, claude);
        expect(yield* outcomeOf(dispatched)).toEqual({ kind: "refused", why: "line" });
        // The person's keys stay theirs: the line runs as they typed it.
        yield* terminal.input("pane-one", "\x15echo mine\r");
        yield* until(terminal, finished(1));
        expect((yield* commandsOf(terminal)).map((each) => each.command)).toEqual(["echo mine"]);
      }),
    );

    dispatching("keys that reach the shell once a dispatched command started go to what runs", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        const dispatched = yield* terminal.dispatch(
          "p-6",
          "echo approved",
          yield* promptOf(terminal),
          claude,
        );
        expect(dispatched.kind).toBe("started");
        yield* terminal.input("pane-one", "zz");
        expect(yield* outcomeOf(dispatched)).toEqual({ kind: "ended", exit: 0 });
        expect((yield* commandsOf(terminal)).map((each) => each.command)).toEqual([
          "echo approved",
        ]);
      }),
    );

    dispatching(
      "keys, the twin's answers and a dispatch reach the shell one write at a time, in order",
      () =>
        Effect.gen(function* () {
          const { terminal } = yield* open(shell);
          // Each a write of its own, sent at once: the relay, as Matter does,
          // refuses a write while another waits, so the terminal must queue them.
          // The third asks where the cursor is: the twin's answer is a write too.
          // PowerShell has no `read`: bash reads the answer for it.
          const asks =
            name === "pwsh"
              ? "bash -c 'printf ''\\033[6n''; read -rs -d R at'; echo 3\r"
              : "printf '\\033[6n'; read -rs -d R at; echo 3\r";
          const typed = ["echo 1\r", "echo 2\r", asks];
          yield* Effect.all(
            typed.map((keys) => terminal.input("pane-one", keys)),
            { concurrency: "unbounded", discard: true },
          );
          yield* until(terminal, finished(3));
          expect((yield* commandsOf(terminal)).map((each) => each.command)).toEqual(
            typed.map((keys) => keys.slice(0, -1)),
          );
          yield* until(terminal, atInput);
          const dispatched = yield* terminal.dispatch(
            "p-10",
            "echo 4",
            yield* promptOf(terminal),
            claude,
          );
          expect(yield* outcomeOf(dispatched)).toEqual({ kind: "ended", exit: 0 });
        }),
    );

    // The others' own line editors take seconds over a paste this long.
    it.live.skipIf(name !== "bash" && name !== "zsh")(
      "a long command of many lines starts at once, and is its block's whole line",
      () =>
        Effect.gen(function* () {
          const { terminal } = yield* open(shell);
          const lines = Array.from({ length: 2_000 }, (_, n) => `\techo "é ${n}\\n;"`).join("\n");
          const command = `true '\n${lines}\nthe end'`;
          yield* terminal.input("pane-one", `\x1b[200~${command}\x1b[201~`);
          yield* untilShown(terminal, (text) => text.includes("the end'"));
          const entered = performance.now();
          yield* terminal.input("pane-one", "\r");
          yield* until(terminal, finished(1));
          // Escaped one character at a time, they take many seconds over it.
          expect(performance.now() - entered).toBeLessThan(2_000);
          expect((yield* commandsOf(terminal))[0]?.command).toBe(command);
        }),
    );

    it.live("a paste of megabytes reaches the shell whole and in order, 64 KB at a time", () =>
      Effect.gen(function* () {
        const writes: string[] = [];
        const { terminal, home } = yield* open(shell, { wrote: (data) => writes.push(data) });
        // Lines of every kind of width, three bytes a character on some.
        const pasted = Array.from(
          { length: 60_000 },
          (_, n) => `${n} ${"é中x".repeat(n % 13)}line\n`,
        ).join("");
        const bytes = Buffer.byteLength(pasted);
        expect(bytes).toBeGreaterThan(2_000_000);
        // Raw, so the terminal's line editing takes nothing out; raw once it
        // says so: \055 prints as a dash, so the line typed never reads as the sign.
        yield* terminal.input(
          "pane-one",
          `stty raw -echo; printf 'raw\\055now'; head -c ${bytes} > pasted; stty sane\r`,
        );
        yield* untilShown(terminal, (text) => text.includes("raw-now"));
        writes.length = 0;
        yield* terminal.input("pane-one", pasted);
        yield* until(terminal, finished(1));
        expect(readFileSync(join(home, "pasted"), "utf8")).toBe(pasted);
        // The paste whole, then only the twin's answers to the shell's own
        // questions: PowerShell asks where the cursor is at its next prompt.
        const sent = writes.join("");
        expect(sent.slice(0, pasted.length)).toBe(pasted);
        expect(sent.slice(pasted.length)).toMatch(CURSOR_REPORTS);
        expect(Math.max(...writes.map((each) => Buffer.byteLength(each)))).toBeLessThanOrEqual(
          65_536,
        );
      }),
    );

    dispatching(
      "a second dispatch while one is sent is refused, and the first runs as approved",
      () =>
        Effect.gen(function* () {
          const { terminal } = yield* open(shell);
          const binding = yield* promptOf(terminal);
          const first = yield* Effect.forkChild(
            terminal.dispatch("p-11", "echo first", binding, claude),
          );
          // Its payload is written and its key on its way: the terminal is its.
          yield* until(terminal, (state) => state.runs.get("p-11")?.state === "dispatching");
          expect(yield* terminal.dispatch("p-12", "echo second", binding)).toEqual({
            kind: "refused",
            why: "sending",
          });
          expect(yield* outcomeOf(yield* Fiber.join(first))).toEqual({ kind: "ended", exit: 0 });
          expect((yield* commandsOf(terminal)).map((each) => each.command)).toEqual(["echo first"]);
        }),
    );

    dispatching("the shell itself refuses a payload for another prompt or folder", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        const { generation, cwd } = yield* promptOf(terminal);
        const { io } = liveOf(yield* stateOf(terminal));
        // Another prompt, then the same prompt in another folder.
        for (const [run, at, folder] of [
          ["p-7", generation + 1, cwd],
          ["p-8", generation, `${cwd}/elsewhere`],
        ] as const) {
          yield* Effect.promise(() =>
            writeFile(join(io.dir, "run"), payloadOf(run, at, folder, "echo stale")),
          );
          // Terminal is sending it, as far as it knows: whoever sent it hears.
          const taken = yield* Deferred.make<Dispatched>();
          const finished = yield* Deferred.make<Finish>();
          yield* SubscriptionRef.update(terminal.state, (was) => ({
            ...was,
            runs: recorded(was.runs, run, { state: "dispatching", by: undefined, taken, finished }),
          }));
          yield* terminal.input("pane-one", DISPATCH_KEY);
          expect(yield* Deferred.await(taken)).toEqual({ kind: "refused", why: "drift" });
        }
        expect(yield* commandsOf(terminal)).toEqual([]);
      }),
    );

    dispatching("a long command's output is kept even when its prompt scrolled away", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        const dispatched = yield* terminal.dispatch(
          "p-8",
          "seq 1 1500",
          yield* promptOf(terminal),
          claude,
        );
        expect(yield* outcomeOf(dispatched)).toEqual({ kind: "ended", exit: 0 });
        const printed = printedBy(terminal, yield* stateOf(terminal), "p-8");
        expect(printed?.truncated).toBe(true);
        expect(printed?.output.endsWith("1499\n1500")).toBe(true);
      }),
    );

    it.live("the shell's exit ends the terminal, and a run can't start there", () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shell);
        const binding = yield* promptOf(terminal);
        yield* terminal.input("pane-one", "exit\r");
        const ended = yield* until(terminal, (state) => state.life.state === "ended");
        expect(statusOf(ended)).toEqual({ state: "ended", how: "Ended" });
        expect(yield* terminal.dispatch("p-5", "echo late", binding, claude)).toEqual({
          kind: "refused",
          why: "ended",
        });
      }),
    );
  });
}

describe("the person's own startup files", () => {
  it.live.skipIf(!shells.zsh)("zsh: theirs first, from their own ZDOTDIR, which stays theirs", () =>
    Effect.gen(function* () {
      const { terminal, home } = yield* open(shells.zsh as string, {
        files: {
          ".zshenv": 'ZDOTDIR="$HOME/.config/zsh"\n',
          ".config/zsh/.zshrc": "alias hello='echo from their zshrc'\nPROMPT='mine> '\n",
        },
      });
      yield* terminal.input(
        "pane-one",
        'hello; echo "zdotdir=$ZDOTDIR"; echo "history=$HISTFILE"\r',
      );
      yield* until(terminal, finished(1));
      const [done] = yield* commandsOf(terminal);
      const [said, zdotdir, history] = (done?.printed?.output ?? "").split("\n");
      expect([said, zdotdir]).toEqual(["from their zshrc", `zdotdir=${home}/.config/zsh`]);
      // Never in Terminal's own folder, whatever the system's zshrc names.
      expect(history).toMatch(/^history=/);
      expect(history).not.toContain(INTEGRATION);
      // Their prompt, once the shell has drawn the next one: the prompt's
      // marks come before ZLE draws it, sometimes a chunk before.
      yield* untilShown(terminal, () => textOf(terminal, 1).startsWith("mine>"));
    }),
  );

  it.live.skipIf(!shells.bash || platform !== "darwin")(
    "bash on macOS: a login shell's profile",
    () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(shells.bash as string, {
          files: {
            ".bash_profile": "export FROM_PROFILE=yes\n",
            ".bashrc": "export FROM_RC=yes\n",
          },
        });
        yield* terminal.input("pane-one", 'echo "$FROM_PROFILE-$FROM_RC"\r');
        yield* until(terminal, finished(1));
        expect((yield* commandsOf(terminal))[0]?.printed?.output).toBe("yes-");
      }),
  );
});

describe.skipIf(!shells.bash)("bash with bash-preexec, as atuin loads it", () => {
  const like = readFileSync(new URL("./like-bash-preexec.bash", import.meta.url), "utf8");
  const load = "declare -F __bp_install >/dev/null || . ~/like.bash\n";
  /** Their own hooks: the lists set anew, as a file read again sets them. */
  const hooks = `
heard() { echo "$1" >> ~/heard; }
told() { echo "$?" >> ~/told; }
preexec_functions=(heard)
precmd_functions=(told)
`;
  const withPreexec = (file: string) =>
    open(shells.bash as string, {
      files: { "like.bash": like, ".bashrc": file, ".bash_profile": file },
    });
  /** Runs each line, which prints its word, and waits for the prompt after it. */
  const run = (terminal: Terminal, lines: ReadonlyArray<readonly [said: string, line: string]>) =>
    Effect.forEach(
      lines,
      ([said, line]) =>
        Effect.gen(function* () {
          yield* terminal.input("pane-one", `${line}\r`);
          yield* untilPrinted(terminal, said);
          yield* until(terminal, atInput);
        }),
      { discard: true },
    );
  const ranIn = (terminal: Terminal) =>
    Effect.map(commandsOf(terminal), (all) => all.map(({ command, exit }) => [command, exit]));

  for (const [name, file] of [
    ["loaded last", load + hooks],
    ["before another tool's prompt command", `${load}${hooks}PROMPT_COMMAND+="; true"\n`],
    ["with entries of PROMPT_COMMAND apart", `${load}${hooks}PROMPT_COMMAND[4]=true\n`],
    ["under set -u", `${load}${hooks}set -u\n`],
  ] as const)
    it.live(`${name}: each command is a block once, and their own hooks hear it`, () =>
      Effect.gen(function* () {
        const { terminal, home } = yield* withPreexec(file);
        yield* run(terminal, [
          ["one", "echo one"],
          ["two", "echo two; false"],
          ["three", "echo three"],
        ]);
        expect(yield* ranIn(terminal)).toEqual([
          ["echo one", 0],
          ["echo two; false", 1],
          ["echo three", 0],
        ]);
        expect(readFileSync(join(home, "heard"), "utf8")).toBe(
          "echo one\necho two; false\necho three\n",
        );
        expect(readFileSync(join(home, "told"), "utf8")).toBe("0\n0\n1\n0\n");
        expect(textOf(terminal, 100)).not.toContain("unbound");
      }),
    );

  it.live("their file read again, which sets the lists anew: the commands stay blocks", () =>
    Effect.gen(function* () {
      const { terminal } = yield* withPreexec(load + hooks);
      yield* run(terminal, [
        ["one", "echo one"],
        ["again", ". ~/.bashrc; echo again; false"],
        ["half", "preexec_functions=(heard); echo half"],
        ["two", "echo two"],
      ]);
      expect(yield* ranIn(terminal)).toEqual([
        ["echo one", 0],
        [". ~/.bashrc; echo again; false", 1],
        ["preexec_functions=(heard); echo half", 0],
        ["echo two", 0],
      ]);
      // Each list has Terminal's once: a prompt is counted once.
      const { generation } = yield* promptOf(terminal);
      yield* run(terminal, [["three", "echo three"]]);
      expect((yield* promptOf(terminal)).generation).toBe(generation + 1);
    }),
  );

  it.live("loaded by hand: its own steps are no command", () =>
    Effect.gen(function* () {
      const { terminal } = yield* withPreexec("");
      yield* run(terminal, [
        ["loaded", ". ~/like.bash; echo loaded"],
        ["one", "echo one; false"],
      ]);
      expect(yield* ranIn(terminal)).toEqual([
        [". ~/like.bash; echo loaded", 0],
        ["echo one; false", 1],
      ]);
    }),
  );

  for (const [name, file] of [
    ["with it", load],
    ["without it", ""],
  ] as const)
    it.live(`${name}, a command that only names one of these functions is a block`, () =>
      Effect.gen(function* () {
        const { terminal } = yield* withPreexec(file);
        yield* run(terminal, [["of __mt_precmd_last", "echo of __mt_precmd_last"]]);
        expect(yield* ranIn(terminal)).toEqual([["echo of __mt_precmd_last", 0]]);
      }),
    );

  it.live("an agent's command, the terminal's first, says how it ended", () =>
    Effect.gen(function* () {
      const { terminal } = yield* withPreexec(load + hooks);
      const dispatched = yield* terminal.dispatch(
        "p-1",
        "echo first",
        yield* promptOf(terminal),
        claude,
      );
      expect(yield* outcomeOf(dispatched)).toEqual({ kind: "ended", exit: 0 });
      expect(yield* ranIn(terminal)).toEqual([["echo first", 0]]);
    }),
  );
});

describe.skipIf(!shells.bash)("bash with ble.sh, which runs each line itself", () => {
  it.live("is a shell without integration: it says nothing false", () =>
    Effect.gen(function* () {
      const files = { ".bashrc": "BLE_VERSION=0.4\n", ".bash_profile": "BLE_VERSION=0.4\n" };
      const { terminal } = yield* starting(shells.bash as string, files);
      yield* terminal.input("pane-one", "echo pl''ain\r");
      yield* untilPrinted(terminal, "plain");
      const state = yield* stateOf(terminal);
      expect(integratedOf(state)).toBe(false);
      expect(laneOf(state).takes).toBe(false);
      expect(yield* commandsOf(terminal)).toEqual([]);
    }),
  );
});

describe("the token stays private, whatever the person's options", () => {
  const cases = [
    ["zsh", shells.zsh, { ".zshrc": "setopt allexport xtrace\n" }],
    ["bash", shells.bash, { ".bash_profile": "set -a -x\n", ".bashrc": "set -a -x\n" }],
  ] as const;
  for (const [name, program, files] of cases)
    it.live.skipIf(!program)(`${name}: never exported, traced, or kept in a screen`, () =>
      Effect.gen(function* () {
        const { terminal } = yield* open(program as string, { files });
        const { token } = liveOf(yield* stateOf(terminal)).io;
        yield* terminal.input("pane-one", "env | grep -c 0 >/dev/null; env\r");
        yield* until(terminal, finished(1));
        expect((yield* commandsOf(terminal))[0]?.printed?.output).not.toContain(token);
        // What agents read, what panes start from, and what's saved: xterm keeps no OSC.
        expect(textOf(terminal, 2_000)).not.toContain(token);
        const snapshot = yield* terminal.pull(undefined);
        expect(snapshot.kind === "snapshot" && snapshot.data).not.toContain(token);
        expect(yield* terminal.screen).not.toContain(token);
      }),
    );
});

describe.skipIf(!shells.zsh)("zsh's login files", () => {
  it.live("a .zlogin that resets the prompt hooks leaves the integration working", () =>
    Effect.gen(function* () {
      const { terminal } = yield* open(shells.zsh as string, {
        files: { ".zlogin": "precmd_functions=()\npreexec_functions=()\n" },
      });
      yield* terminal.input("pane-one", "echo hooked\r");
      yield* until(terminal, finished(1));
      expect((yield* commandsOf(terminal))[0]?.command).toBe("echo hooked");
    }),
  );
});

describe.skipIf(!shellAt("/bin/bash") || process.platform !== "darwin")("macOS's bash 3.2", () => {
  it.live("marks commands, and takes no dispatch", () =>
    Effect.gen(function* () {
      const { terminal } = yield* open("/bin/bash");
      const state = yield* stateOf(terminal);
      expect(integratedOf(state)).toBe(true);
      expect(laneOf(state).takes).toBe(false);
      yield* terminal.input("pane-one", "echo old\r");
      yield* until(terminal, finished(1));
      expect((yield* commandsOf(terminal)).map(({ command, exit }) => ({ command, exit }))).toEqual(
        [{ command: "echo old", exit: 0 }],
      );
    }),
  );
});
