// Terminals on real shells for Terminal's tests, through test/relay.ts, each
// in a home of the test's own: no test reads the person's startup files.

import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { UnexpectedFailure } from "@matter/sdk";
import { Palette, Processes, Windows } from "@matter/sdk/backend";
import { type PersonOptions, type QuarkUnderTest, startQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Dispatched } from "../src/commands.js";
import type { Binding } from "../src/dispatch.js";
import definition from "../src/index.js";
import { Machine } from "../src/machine.js";
import { type Agent, DEFAULT_SETTINGS, type TerminalRow } from "../src/model.js";
import { finishedOf, joinRows, outputOf, pageOf } from "../src/screen.js";
import { terminalsService } from "../src/service.js";
import { launch } from "../src/shells.js";
import type { State } from "../src/state.js";
import { makeTerminal, type Terminal } from "../src/terminal.js";
import { relayPty, shellAt } from "./relay.js";

export const INTEGRATION = fileURLToPath(new URL("../shell", import.meta.url));
export const claude: Agent = { name: "Claude" };
export const platform =
  process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux";

export const shells = {
  zsh: shellAt("/bin/zsh", "/usr/bin/zsh"),
  bash: shellAt("/opt/homebrew/bin/bash", "/usr/local/bin/bash", "/usr/bin/bash", "/bin/bash"),
  fish: shellAt("/opt/homebrew/bin/fish", "/usr/local/bin/fish", "/usr/bin/fish"),
  pwsh: shellAt("/opt/homebrew/bin/pwsh", "/usr/local/bin/pwsh", "/usr/bin/pwsh"),
};

const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
/** A shell this computer has that Terminal integrates, for tests that start
 * none of it, and one it doesn't. */
export const markedShell =
  platform === "win32"
    ? join(system32, "WindowsPowerShell", "v1.0", "powershell.exe")
    : (shells.bash ?? "/bin/bash");
export const plainShell = platform === "win32" ? join(system32, "cmd.exe") : "/bin/sh";

/** Matter's processes with the relay's PTY, each write it takes told to `wrote`. */
export const relayed = (wrote?: (data: string) => void) =>
  Effect.provideService(Processes, {
    pty: relayPty(wrote),
    command: () => Effect.die(new Error("Terminal starts no commands.")),
  });

/** A home of the test's own, removed with its scope, holding only `files`. */
export const homeWith = (files: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const home = yield* Effect.acquireRelease(
      Effect.promise(() =>
        mkdtemp(join(tmpdir(), "terminal-home-")).then((folder) => realpath(folder)),
      ),
      (made) => Effect.promise(() => rm(made, { recursive: true, force: true })),
    );
    for (const [name, text] of Object.entries(files))
      yield* Effect.promise(async () => {
        await mkdir(join(home, name, ".."), { recursive: true });
        await writeFile(join(home, name), text);
      });
    return home;
  });

/** How `program` starts with Terminal's integration, at home in `home`. */
export const launchIn = (home: string) => (program: string, run: string) => {
  const made = launch(program, { integration: INTEGRATION, run }, {}, platform, "en_US.UTF-8");
  return { ...made, env: { ...made.env, HOME: home, HISTFILE: join(home, ".hist") } };
};

interface Told {
  /** Hears each write the shell's PTY takes, in order. */
  wrote?: (data: string) => void;
  /** Hears each long command that ended unseen. */
  endedUnseen?: (command: string, exit: number) => Effect.Effect<void>;
  /** Seconds a command runs before its end is told. */
  notifyAfter?: number;
}

/** A terminal whose shell, when one starts, has its home in `home`. */
const terminalIn = (home: string, told: Told) =>
  makeTerminal(
    "t0test",
    {
      runs: join(home, ".runs"),
      launch: launchIn(home),
      settings: Effect.succeed({
        ...DEFAULT_SETTINGS,
        scrollback: 1_000,
        ...pick(told.notifyAfter),
      }),
      endedUnseen: told.endedUnseen ?? (() => Effect.void),
    },
    { cols: 100, rows: 30, program: "/bin/sh", life: { state: "ended", how: "Ended" } },
  ).pipe(relayed(told.wrote));

/** A terminal with no shell running: nothing prints in it but what a test does. */
export const idle = (told: Told = {}) => terminalIn(tmpdir(), told);

/** A terminal running `program`, at its first prompt, ended with the scope;
 * its home holds only the startup `files`. */
export const open = (program: string, options: Told & { files?: Record<string, string> } = {}) =>
  Effect.gen(function* () {
    const home = yield* homeWith(options.files);
    const terminal = yield* terminalIn(home, options);
    yield* terminal.restart(program, home, "");
    yield* until(terminal, atInput);
    return { terminal, home };
  });

/** A terminal whose `program` has just started, its home holding only the
 * startup `files`, waiting for nothing: ended with the scope. */
export const starting = (program: string, files: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const home = yield* homeWith(files);
    const terminal = yield* terminalIn(home, {});
    yield* terminal.restart(program, home, "");
    yield* until(terminal, ({ life }) => life.state === "live");
    return { terminal, home };
  });

const pick = (notifyAfter: number | undefined) =>
  notifyAfter === undefined ? {} : { notifyAfter };

/** Waits, following its state as everything that watches it does, until
 * `holds` is true of it, and answers that state. */
export const until = (terminal: Terminal, holds: (state: State) => boolean) =>
  SubscriptionRef.changes(terminal.state).pipe(
    Stream.filter(holds),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );

/** Waits until `holds` of what the terminal shows. */
export const untilShown = (terminal: Terminal, holds: (text: string) => boolean) =>
  SubscriptionRef.changes(terminal.log).pipe(
    Stream.filter(() => holds(textOf(terminal, 2_000))),
    Stream.runHead,
  );

export const atInput = (state: State) =>
  state.life.state === "live" && state.life.shell.phase.phase === "input";
export const finished = (count: number) => (state: State) =>
  finishedOf(state.blocks).length >= count;

/** The prompt a terminal is at, which a dispatch names. */
export const promptOf = (terminal: Terminal) =>
  Effect.map(SubscriptionRef.get(terminal.state), (state): Binding => {
    const phase = state.life.state === "live" ? state.life.shell.phase : undefined;
    if (phase?.phase !== "input") throw new Error(`Not at a prompt: ${phase?.phase}`);
    return { start: state.starts, generation: phase.generation, cwd: phase.cwd };
  });

/** The last `count` rows it shows, as text. */
export const textOf = (terminal: Terminal, count: number) =>
  joinRows(pageOf(terminal.twin.xterm.buffer.active, count, 0).rows);

/** Its finished commands, newest last, and what each printed. */
export const commandsOf = (terminal: Terminal) =>
  Effect.map(SubscriptionRef.get(terminal.state), (state) =>
    finishedOf(state.blocks).map((each) => ({
      ...each,
      printed: outputOf(terminal.twin.xterm.buffer.normal, state.blocks, state.numbered, each.id),
    })),
  );

/** How a dispatch came out: the shell's refusal, or how its command ended. */
export const outcomeOf = (dispatched: Dispatched) =>
  dispatched.kind === "started" ? dispatched.completion : Effect.succeed(dispatched);

/** Matter's palette for a Terminal started in the test's process, whose
 * host has none: what Terminal publishes there goes nowhere.
 * `test/quark.test.ts` reads the palette in a real host. */
export const noPalette = Layer.succeed(Palette, { publish: () => Effect.void });

/** Terminal itself, started in the test's process as Matter starts it, its
 * shells on the relay's PTY, on a computer whose one shell is `shell` and
 * whose home is a folder of the test's own. With `windowFails`, Matter can't
 * open Terminal's window, as when Matter isn't on screen. */
export const started = (shell: string, person: PersonOptions & { windowFails?: true } = {}) =>
  Effect.gen(function* () {
    const home = yield* homeWith();
    const { windowFails, ...options } = person;
    const machine = Layer.succeed(Machine, {
      home,
      login: shell,
      shells: [{ program: shell, login: true }],
      launch: launchIn(home),
    });
    const processes = Layer.succeed(Processes, {
      pty: relayPty(),
      command: () => Effect.die(new Error("Terminal starts no commands.")),
    });
    const noWindow = Layer.succeed(Windows, {
      open: () => Effect.fail(new UnexpectedFailure({ mayHaveRun: true })),
    });
    const quark = yield* startQuark(definition, {
      ...options,
      provide: windowFails
        ? Layer.mergeAll(machine, processes, noPalette, noWindow)
        : Layer.mergeAll(machine, processes, noPalette),
    });
    return { quark, home };
  });

/** Opens a terminal as the person does, and waits for its first prompt. */
export const opened = (quark: QuarkUnderTest<"terminals">) =>
  Effect.gen(function* () {
    const { id } = yield* quark.call(terminalsService.create, {});
    // Its pane sizes it, as a window's does: its shell starts at once.
    yield* quark.call(terminalsService.resize, { id, pane: "pane-test", cols: 100, rows: 30 });
    yield* rowUntil(quark, id, (row) => row.status.state === "prompt");
    return id;
  });

/** Waits until `holds` of a terminal's row, and answers it. */
export const rowUntil = (
  quark: QuarkUnderTest<"terminals">,
  id: string,
  holds: (row: TerminalRow) => boolean,
) =>
  Effect.map(
    quark.until(terminalsService.view, (view) =>
      view.terminals.some((row) => row.id === id && holds(row)),
    ),
    (view) => view.terminals.find((row) => row.id === id) as TerminalRow,
  );
