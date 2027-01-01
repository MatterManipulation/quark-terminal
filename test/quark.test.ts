import * as Cause from "effect/Cause";
// Terminal built and run as Matter runs it, in Matter's test host: what the
// host enforces (allowed actions, the person's yes), what it publishes (the
// tools, the palette), what survives a restart, Matter's own PTY, and Run on a
// chat's shell code block (the Shell hook).

import { mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { basename, join, sep } from "node:path";
import { expect, it } from "@effect/vitest";
import { Gluons, Shell } from "@matter/sdk/backend";
import type { RunQuarkOptions } from "@matter/testing";
import { runQuark } from "@matter/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { terminal as publicTerminal } from "../public/terminal.js";
import { terminalsService as terminal } from "../src/service.js";
import { shellKind, shellTitle } from "../src/shells.js";
import { homeWith, markedShell, plainShell, platform, shells, started } from "./fixtures.js";
import { shellAt } from "./relay.js";
import { storedJson } from "./stored.js";

const TerminalGluon = Gluons.of("terminal");
const folder = join(import.meta.dirname, "..");

/** The built quark, started with the person's home a folder of the test's
 * own, holding only the startup `files`: it starts with the test's
 * environment. */
const isolated = (
  options: RunQuarkOptions = {},
  files: Record<string, string> = {},
  homeAt?: string,
) =>
  Effect.gen(function* () {
    const home = homeAt ?? (yield* homeWith(files));
    const before = process.env.HOME;
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        process.env.HOME = home;
      }),
      () => runQuark({ folder, ...options }),
      () =>
        Effect.sync(() => {
          if (before === undefined) delete process.env.HOME;
          else process.env.HOME = before;
        }),
    );
  });

const bash = markedShell;
const usesBash = { "choices.json": storedJson({ shell: bash }) };
const saved = [
  { id: "told001", name: "Docs", named: true, cwd: "/", shell: bash, cols: 80, rows: 24 },
  { id: "told002", name: "Server", named: true, cwd: "/tmp", shell: bash, cols: 60, rows: 15 },
];
const data = {
  ...usesBash,
  "terminals.json": storedJson({
    format: 1,
    terminals: saved,
    tabs: [{ terminal: "told001" }, { terminal: "told002" }],
  }),
};

it.effect("agents are offered the four tools, by the names and titles they always had", () =>
  Effect.gen(function* () {
    const q = yield* isolated();
    const tools = (yield* q.tools).filter((tool) => tool.name.startsWith("matter_terminal_"));
    expect(
      tools.map((tool) => [
        tool.name,
        tool.title ?? tool.annotations?.title,
        tool.annotations?.readOnlyHint,
        tool._meta?.["matter/asksThePerson"] ?? false,
      ]),
    ).toEqual([
      ["matter_terminal_list", "List terminals", true, false],
      ["matter_terminal_open", "Open a terminal", false, true],
      ["matter_terminal_propose", "Propose a command", false, true],
      ["matter_terminal_read", "Read a terminal", true, false],
    ]);
    // A command read by its run says which of its states it is in: Terminal's
    // skill says what each means, as agents read no answer's schema.
    const skill = yield* Effect.promise(() =>
      readFile(join(import.meta.dirname, "..", "skills", "terminal", "SKILL.md"), "utf8"),
    );
    for (const state of ["running", "ended", "unknown", "refused"])
      expect(skill).toContain(`\`${state}\``);
  }),
);

it.effect("each tool says what it is for and when, in two sentences and 240 bytes at most", () =>
  Effect.gen(function* () {
    const q = yield* isolated();
    const tools = (yield* q.tools).filter((tool) => tool.name.startsWith("matter_terminal_"));
    for (const tool of tools) {
      const description = tool.description ?? "";
      expect([tool.name, new TextEncoder().encode(description).length <= 240]).toEqual([
        tool.name,
        true,
      ]);
      // A sentence ends at a full stop before a space and a capital, or at the end.
      expect([tool.name, description.split(/\.\s+(?=[A-Z`])/).length <= 2]).toEqual([
        tool.name,
        true,
      ]);
    }
  }),
);

it.effect(
  "a first start keeps nothing in settings.json, and new terminals start the login shell",
  () =>
    Effect.gen(function* () {
      const q = yield* isolated();
      const path = join(q.dataDir, "settings.json");
      const kept = yield* Effect.promise(() => readFile(path, "utf8").catch(() => storedJson({})));
      expect(JSON.parse(kept)).toEqual({ version: 1, data: {} });
      expect(
        JSON.parse(yield* Effect.promise(() => readFile(join(q.dataDir, "choices.json"), "utf8"))),
      ).toEqual({ version: 1, data: { shell: null } });
    }),
);

it.effect("an agent allowed to read lists and reads terminals; opening asks its own leave", () =>
  Effect.gen(function* () {
    const q = yield* isolated({ data });
    expect(yield* Effect.flip(q.agent.call(terminal.list))).toMatchObject({
      code: "PERMISSION_OFF",
    });
    expect(yield* Effect.flip(q.agent.call(terminal.open, {}))).toMatchObject({
      code: "PERMISSION_OFF",
    });
    expect(yield* Effect.flip(q.agent.call(terminal.read, { terminal: "told001" }))).toMatchObject({
      code: "PERMISSION_OFF",
    });
    yield* q.permit("read", true);
    expect(yield* q.agent.call(terminal.read, { terminal: "told001" })).toEqual({ text: "" });
    expect(yield* Effect.flip(q.agent.call(terminal.open, {}))).toMatchObject({
      code: "PERMISSION_OFF",
    });
    expect(yield* q.agent.call(terminal.list)).toEqual({
      terminals: [
        { id: "told001", name: "Docs", folder: "/", shell: shellTitle(bash), state: "ended" },
        { id: "told002", name: "Server", folder: "/tmp", shell: shellTitle(bash), state: "ended" },
      ],
    });
  }),
);

it.effect("an agent's open asks the person first, and their no opens nothing", () =>
  Effect.gen(function* () {
    const q = yield* isolated({ permissions: { propose: true }, answer: () => "cancelled" });
    expect(yield* Effect.flip(q.agent.call(terminal.open, { cwd: folder }))).toMatchObject({
      code: "DECLINED",
    });
    expect(q.asked.map((card) => card.input.title)).toEqual(["Open a terminal?"]);
    expect((yield* q.read(terminal.view)).terminals).toEqual([]);
  }),
);

it.effect("an agent's open whose shell changes while the person is asked opens nothing", () =>
  Effect.gen(function* () {
    // The person chooses another shell in Terminal's settings while the card names this one.
    const running = yield* Deferred.make<Effect.Success<ReturnType<typeof runQuark>>>();
    const q = yield* isolated({
      data: usesBash,
      permissions: { propose: true },
      answer: () =>
        Effect.gen(function* () {
          const quark = yield* Deferred.await(running);
          yield* quark.call(terminal.configure, { shell: plainShell });
          return "confirmed" as const;
        }).pipe(Effect.orDie),
    });
    yield* Deferred.succeed(running, q);
    const answer = yield* q.agent.call(terminal.open, { cwd: folder }).pipe(
      Effect.match({
        onSuccess: ({ shell }) => `opened on ${shell}`,
        onFailure: ({ code, message, guidance }) => ({ code, message, guidance }),
      }),
    );
    expect(q.asked[0]?.input.rows).toContainEqual({ label: "Shell", value: shellTitle(bash) });
    expect(answer).toEqual({
      code: "SHELL_CHANGED",
      message: "Terminal's shell changed while you were asked, so nothing was opened.",
      guidance: "Ask again.",
    });
    expect((yield* q.read(terminal.view)).terminals).toEqual([]);
    expect(q.opened).toEqual([]);
  }),
);

it.effect("a folder that isn't there refuses an agent's open before the person is asked", () =>
  Effect.gen(function* () {
    const q = yield* isolated({ permissions: { propose: true }, answer: () => "confirmed" });
    expect(yield* Effect.flip(q.agent.call(terminal.open, { cwd: "relative/path" }))).toMatchObject(
      { code: "FOLDER_NOT_FOUND" },
    );
    expect(q.asked).toEqual([]);
  }),
);

it.effect("leave taken away while the person is asked makes their yes open nothing", () =>
  Effect.gen(function* () {
    const shown = yield* Deferred.make<void>();
    const answer = yield* Deferred.make<"confirmed">();
    const q = yield* isolated({
      permissions: { propose: true },
      answer: () => Effect.andThen(Deferred.succeed(shown, undefined), Deferred.await(answer)),
    });
    const opening = yield* q.agent.call(terminal.open, { cwd: folder }).pipe(Effect.forkScoped);
    yield* Deferred.await(shown);
    yield* q.permit("propose", false);
    yield* Deferred.succeed(answer, "confirmed");
    expect(yield* Effect.flip(Fiber.join(opening))).toMatchObject({ code: "PERMISSION_OFF" });
    expect((yield* q.read(terminal.view)).terminals).toEqual([]);
    expect(q.opened).toEqual([]);
  }),
);

it.effect("another quark's open, the person behind it, opens a terminal and shows it", () =>
  Effect.gen(function* () {
    const q = yield* isolated({ data: usesBash });
    const { id } = yield* q.call(publicTerminal.v1.open, { cwd: folder, name: "Contract" });
    expect(yield* q.call(TerminalGluon.describe, { id })).toEqual({ title: "Contract" });
    expect((yield* q.read(terminal.view)).terminals.map((row) => [row.id, row.cwd])).toEqual([
      [id, folder],
    ]);
    expect(q.opened).toEqual([{ view: "terminals", props: { terminal: id } }]);
    expect(q.asked).toEqual([]);
  }),
);

it.effect("another quark's open with show off opens a terminal and leaves Terminal's window", () =>
  Effect.gen(function* () {
    const q = yield* isolated({ data: usesBash });
    const { id } = yield* q.call(publicTerminal.v1.open, { cwd: folder, show: false });
    expect((yield* q.read(terminal.view)).terminals.map((row) => row.id)).toEqual([id]);
    expect(q.opened).toEqual([]);
  }),
);

it.effect("a terminal held as a gluon is found by name, and gone once closed", () =>
  Effect.gen(function* () {
    const q = yield* isolated({ data });
    expect(yield* q.call(TerminalGluon.find, { query: "doc", limit: 1 })).toEqual({
      items: [{ id: "told001", title: "Docs" }],
      more: false,
    });
    expect(yield* q.call(TerminalGluon.find, { limit: 1 })).toEqual({
      items: [{ id: "told001", title: "Docs" }],
      more: true,
    });
    yield* q.call(terminal.close, { id: "told002" });
    expect(yield* q.call(TerminalGluon.describe, { id: "told002" })).toEqual({ gone: true });
  }),
);

it.effect(
  "Matter's palette lists each terminal by name with its folder, and opens the one picked",
  () =>
    Effect.gen(function* () {
      const q = yield* isolated({ data });
      expect(q.palette.entries.map((entry) => [entry.id, entry.title, entry.detail])).toEqual([
        ["told001", "Docs", "/"],
        ["told002", "Server", "/tmp"],
      ]);
      yield* q.palette.run("told002");
      expect(q.opened).toEqual([{ view: "terminals", props: { terminal: "told002" } }]);
      yield* q.call(terminal.rename, { id: "told001", name: "Notes" });
      // The publish is acknowledged by Matter: a second round trip is after it.
      yield* q.call(TerminalGluon.describe, { id: "told001" });
      expect(q.palette.entries.map((entry) => entry.title)).toEqual(["Notes", "Server"]);
      yield* q.call(terminal.close, { id: "told002" });
      yield* q.call(TerminalGluon.describe, { id: "told001" });
      expect(q.palette.entries.map((entry) => entry.id)).toEqual(["told001"]);
    }),
);

it.effect(
  "Generate name names a terminal from its folder and shell, and keeps nothing by itself",
  () =>
    Effect.gen(function* () {
      const asked: { purpose: string; prompt: string }[] = [];
      const q = yield* isolated({
        data,
        generate: (request) =>
          Effect.sync(() => {
            asked.push(request);
            return { name: "Scratch files" };
          }),
      });
      expect(yield* q.call(terminal.nameTerminal, { id: "told002" })).toBe("Scratch files");
      expect(asked[0]?.purpose).toBe("Name a terminal");
      expect(asked[0]?.prompt).toContain("Its folder: tmp");
      expect(asked[0]?.prompt).toContain(`Its shell: ${basename(bash)}`);
      // The window keeps it with rename: until then it keeps its name.
      const view = yield* q.read(terminal.view);
      expect(view.terminals.find((row) => row.id === "told002")?.name).toBe("Server");
      const gone = yield* Effect.flip(q.call(terminal.nameTerminal, { id: "tgone00001" }));
      expect(gone._tag).toBe("TERMINAL_NOT_FOUND");
    }),
);

it.effect("an ended terminal whose folder is gone waits for the person to choose another", () =>
  Effect.gen(function* () {
    const gone = { ...saved[0], cwd: "/no/such/terminal-folder" };
    const q = yield* isolated({
      data: {
        ...usesBash,
        "terminals.json": storedJson({ format: 1, terminals: [gone], tabs: [] }),
      },
    });
    expect(yield* Effect.flip(q.call(terminal.restart, { id: "told001" }))).toMatchObject({
      code: "FOLDER_GONE",
    });
    expect((yield* q.read(terminal.view)).terminals[0]).toMatchObject({
      cwd: "/no/such/terminal-folder",
      status: { state: "ended" },
    });
  }),
);

const atPrompt = (id: string) => (view: typeof terminal.view.schema.Type) =>
  view.terminals.find((row) => row.id === id)?.status.state === "prompt";
const hasEnded = (id: string) => (view: typeof terminal.view.schema.Type) =>
  view.terminals.find((row) => row.id === id)?.status.state === "ended";

/** A terminal on Matter's own PTY, sized by a pane and at its first prompt. */
const openedIn = (q: Effect.Success<ReturnType<typeof isolated>>) =>
  Effect.gen(function* () {
    const { id } = yield* q.call(terminal.create, {});
    yield* q.call(terminal.resize, { id, pane: "pane-test01", cols: 80, rows: 24 });
    yield* q.until(terminal.view, atPrompt(id));
    return id;
  });

it.effect.skipIf(!shells.bash)(
  "a linked home is Home with ~ in the palette when the shell reports its real folder",
  () =>
    Effect.gen(function* () {
      const root = yield* homeWith({
        "real-home/.bashrc": 'cd -P -- "$HOME"\n',
        "real-home/.bash_profile": 'cd -P -- "$HOME"\n',
      });
      const target = join(root, "real-home");
      const home = join(root, "linked-home");
      yield* Effect.promise(async () => {
        await mkdir(join(target, "sub"), { recursive: true });
        await symlink(target, home, "junction");
      });
      const resolved = yield* Effect.promise(() => realpath(target));
      const q = yield* isolated({ data: usesBash }, {}, home);
      const id = yield* openedIn(q);
      const view = yield* q.read(terminal.view);
      expect(view.terminals.find((row) => row.id === id)).toMatchObject({
        name: "Home",
        cwd: resolved,
      });
      // A round trip after the row changed also follows its palette publish.
      yield* q.call(TerminalGluon.describe, { id });
      expect(q.palette.entries.find((entry) => entry.id === id)).toMatchObject({
        title: "Home",
        detail: "~",
      });
      yield* q.call(terminal.input, { id, pane: "pane-test01", data: "cd sub\r" });
      yield* q.until(terminal.view, (now) =>
        now.terminals.some((row) => row.id === id && row.cwd === join(resolved, "sub")),
      );
      yield* q.call(TerminalGluon.describe, { id });
      expect(q.palette.entries.find((entry) => entry.id === id)).toMatchObject({
        title: "sub",
        detail: `~${sep}sub`,
      });
    }),
);

it.effect.skipIf(!shells.bash)(
  "a shell that exits leaves what it printed; started again, it runs under it, for every pane",
  () =>
    Effect.gen(function* () {
      const q = yield* isolated({ data: usesBash });
      const id = yield* openedIn(q);
      yield* q.call(terminal.input, {
        id,
        pane: "pane-test01",
        data: "printf 'said-%s\\n' once; exit\r",
      });
      yield* q.until(terminal.view, hasEnded(id));
      yield* q.call(terminal.restart, { id });
      yield* q.until(terminal.view, atPrompt(id));
      const one = yield* q.call(terminal.pull, { id });
      const other = yield* q.call(terminal.pull, { id });
      expect(one).toMatchObject({ kind: "snapshot", cols: 80, rows: 24 });
      expect(other).toMatchObject({ kind: "snapshot", cols: 80, rows: 24 });
      for (const each of [one, other])
        expect(each.kind === "snapshot" && each.data).toMatch(/said-once[\s\S]*Started again/);
      yield* q.call(terminal.close, { id });
      expect((yield* q.read(terminal.view)).terminals).toEqual([]);
    }),
);

it.effect.skipIf(!shells.bash)(
  "what a terminal showed as Terminal stopped is there, ended, when it starts again",
  () =>
    Effect.gen(function* () {
      const q = yield* isolated({ data: usesBash });
      const id = yield* openedIn(q);
      yield* q.call(terminal.input, {
        id,
        pane: "pane-test01",
        data: "printf 'kept-%s\\n' screen; exit\r",
      });
      yield* q.until(terminal.view, hasEnded(id));
      yield* q.restart;
      const view = yield* q.read(terminal.view);
      expect(view.terminals.map((row) => [row.id, row.status.state])).toEqual([[id, "ended"]]);
      const screen = yield* q.call(terminal.pull, { id });
      expect(screen.kind === "snapshot" && screen.data).toContain("kept-screen");
    }),
);

it.effect.skipIf(!shells.bash)(
  "an agent's command runs only once the person runs it, as they edited it, and is read back",
  () =>
    Effect.gen(function* () {
      const q = yield* isolated({ data: usesBash, permissions: { propose: true, read: true } });
      const id = yield* openedIn(q);
      const answer = yield* q.agent
        .call(terminal.propose, { terminal: id, command: "echo proposed", why: "Check output" })
        .pipe(Effect.forkScoped);
      const view = yield* q.until(terminal.view, (v) => v.proposals[0]?.state.state === "asking");
      const proposal = view.proposals[0];
      if (proposal?.state.state !== "asking") throw new Error("No proposal at the prompt");
      yield* q.call(terminal.approve, {
        proposal: proposal.id,
        command: "echo edited",
        start: proposal.state.start,
        generation: proposal.state.generation,
        cwd: proposal.state.folder,
      });
      expect(yield* Fiber.join(answer)).toMatchObject({
        outcome: { kind: "ran", command: "echo edited", exit: 0, output: "edited" },
      });
      expect(yield* q.agent.call(terminal.read, { terminal: id, command: 1 })).toMatchObject({
        output: "edited",
        exit: 0,
      });
      expect(q.opened).toEqual([{ view: "terminals", props: { terminal: id } }]);
    }),
);

it.effect.skipIf(!shells.bash)(
  "a proposal the person denies runs nothing, and the agent hears their reason",
  () =>
    Effect.gen(function* () {
      const q = yield* isolated({ data: usesBash, permissions: { propose: true, read: true } });
      const id = yield* openedIn(q);
      const answer = yield* q.agent
        .call(terminal.propose, { terminal: id, command: "echo forbidden", why: "Check" })
        .pipe(Effect.forkScoped);
      const view = yield* q.until(terminal.view, (v) => v.proposals.length === 1);
      yield* q.call(terminal.deny, { proposal: view.proposals[0]?.id ?? "", reason: "Not now" });
      expect(yield* Fiber.join(answer)).toEqual({ outcome: { kind: "denied", reason: "Not now" } });
      expect(
        yield* Effect.flip(q.agent.call(terminal.read, { terminal: id, command: 1 })),
      ).toMatchObject({ code: "COMMAND_NOT_FOUND" });
    }),
);

// —— Run on a chat's shell code block ——

/** The shell Run's tests run code in: one that takes commands from Terminal
 * here (macOS's /bin/bash is 3.2, which takes none), or none, and they skip. */
const runShell = [shells.bash, shells.zsh].find(
  (program) => program !== undefined && !(platform === "darwin" && program === "/bin/bash"),
);
const usesRunShell = { "choices.json": storedJson({ shell: runShell }) };
/** `text` as each startup file `runShell` reads. */
const startup = (text: string) =>
  Object.fromEntries(
    (runShell && shellKind(runShell) === "zsh" ? [".zshrc"] : [".bashrc", ".bash_profile"]).map(
      (name) => [name, text],
    ),
  );
/** A chat's folder, as the path its shell reports. */
const chatFolder = Effect.flatMap(homeWith(), (made) => Effect.promise(() => realpath(made)));
/** What a terminal shows once its shell has ended. */
const endedScreen = (q: Effect.Success<ReturnType<typeof isolated>>, id: string) =>
  Effect.gen(function* () {
    yield* q.until(terminal.view, hasEnded(id));
    const screen = yield* q.call(terminal.pull, { id });
    return screen.kind === "snapshot" ? (screen.data ?? "") : "";
  });
const written = (path: string) =>
  Effect.promise(() => readFile(path, "utf8").catch(() => "nothing"));
/** What Run answers: that it ran, or its refusal. */
const run = (q: Effect.Success<ReturnType<typeof isolated>>, code: string, folder: string) =>
  q.call(Shell.run, { code, folder }).pipe(
    Effect.as("ran" as const),
    Effect.catch(({ code, message }) => Effect.succeed({ code, message })),
  );
const refused = (message: string) => ({ code: "SHELL_REFUSED", message });

// Each code ends its shell, so the screen read after the end holds what it printed.
it.effect.skipIf(!runShell)(
  "Run opens a terminal in the chat's folder, shows it, and runs the code there",
  () =>
    Effect.gen(function* () {
      const q = yield* isolated({ data: usesRunShell });
      const chat = yield* chatFolder;
      expect(yield* run(q, `printf 'ran-in-%s\\n' "$PWD"; exit`, chat)).toBe("ran");
      const view = yield* q.read(terminal.view);
      expect(view.terminals.map((row) => row.cwd)).toEqual([chat]);
      const id = view.terminals[0]?.id ?? "";
      expect(q.opened).toEqual([{ view: "terminals", props: { terminal: id } }]);
      expect(yield* endedScreen(q, id)).toContain(`ran-in-${chat}`);
    }),
);

it.effect.skipIf(!runShell)("Run runs code of several lines as it is written", () =>
  Effect.gen(function* () {
    const q = yield* isolated({ data: usesRunShell });
    const chat = yield* chatFolder;
    const code = `for word in one two; do\n  printf 'word-%s\\n' "$word"\ndone\nexit`;
    expect(yield* run(q, code, chat)).toBe("ran");
    const id = (yield* q.read(terminal.view)).terminals[0]?.id ?? "";
    expect(yield* endedScreen(q, id)).toMatch(/word-one[\s\S]*word-two/);
  }),
);

it.effect("Run refuses before a terminal opens what it can tell beforehand", () =>
  Effect.gen(function* () {
    const q = yield* isolated({ data: usesBash });
    const chat = yield* chatFolder;
    const refusal = (code: string, folder = chat) => run(q, code, folder);
    expect(yield* refusal("pwd", join(chat, "gone"))).toEqual(
      refused("Terminal can't find this chat's folder."),
    );
    expect(yield* refusal("   ")).toEqual(refused("There's no code to run."));
    expect(yield* refusal("a".repeat(9_000))).toEqual(
      refused("The code is too long for Terminal to run."),
    );
    expect(yield* refusal("printf 'a\x1b[2Jb'")).toEqual(
      refused("The code has a character the terminal would act on, so it didn't run."),
    );
    yield* q.call(terminal.configure, { shell: join(chat, "no-shell") });
    expect(yield* refusal("pwd")).toEqual(
      refused("The shell chosen in Terminal's settings isn't there anymore."),
    );
    yield* q.call(terminal.configure, { shell: plainShell });
    expect(yield* refusal("pwd")).toEqual(
      refused(`Terminal can't run code in ${shellTitle(plainShell)}.`),
    );
    expect((yield* q.read(terminal.view)).terminals).toEqual([]);
    expect(q.opened).toEqual([]);
  }),
);

it.effect.skipIf(!runShell)(
  "Run says so when the terminal's shell ends before its first prompt, and leaves it to see",
  () =>
    Effect.gen(function* () {
      const q = yield* isolated({ data: usesRunShell }, startup("exit 3\n"));
      const chat = yield* chatFolder;
      expect(yield* run(q, "pwd", chat)).toEqual(
        refused("The terminal's shell ended before the code could run."),
      );
      const id = (yield* q.read(terminal.view)).terminals[0]?.id ?? "";
      yield* q.until(terminal.view, hasEnded(id));
      expect(q.opened).toEqual([{ view: "terminals", props: { terminal: id } }]);
    }),
);

it.effect.skipIf(!runShell)("Run runs nothing when the shell starts in another folder", () =>
  Effect.gen(function* () {
    const elsewhere = yield* chatFolder;
    const q = yield* isolated({ data: usesRunShell }, startup(`cd '${elsewhere}'\n`));
    const chat = yield* chatFolder;
    expect(yield* run(q, "printf ran > ran-here; exit", chat)).toEqual(
      refused("The terminal's shell started in another folder, so the code didn't run."),
    );
    for (const folder of [chat, elsewhere])
      expect(yield* written(join(folder, "ran-here"))).toBe("nothing");
    // Open at its prompt, for the person to see where it is.
    const id = (yield* q.read(terminal.view)).terminals[0]?.id ?? "";
    yield* q.until(terminal.view, atPrompt(id));
    expect(q.opened).toEqual([{ view: "terminals", props: { terminal: id } }]);
  }),
);

it.effect.skipIf(!(platform === "darwin" && shellAt("/bin/bash")))(
  "Run says macOS's bash 3.2 can't take code, and runs nothing in it",
  () =>
    Effect.gen(function* () {
      const q = yield* isolated({
        data: { "choices.json": storedJson({ shell: "/bin/bash" }) },
      });
      const chat = yield* chatFolder;
      expect(yield* run(q, "printf ran > ran-here", chat)).toEqual(
        refused("This shell can't take code from Terminal, so the code didn't run."),
      );
      expect(yield* written(join(chat, "ran-here"))).toBe("nothing");
    }),
);

it.effect.each([
  {
    file: "terminals.json",
    text: storedJson({ format: 1, terminals: [], tabs: [] }, 2),
    newer: { saved: 2, reads: 1 },
  },
  { file: "terminals.json", text: storedJson({ format: 0, terminals: [], tabs: [] }) },
  { file: "terminals.json", text: storedJson({ format: 2, terminals: [], tabs: [] }) },
  { file: "choices.json", text: storedJson({ shell: 7 }) },
])("refuses incompatible $file and preserves its data", ({ file, text, newer }) =>
  Effect.gen(function* () {
    const { quark: q } = yield* started(bash);
    yield* q.stop;
    const path = join(q.dataDir, file);
    const before = Buffer.from(text);
    yield* Effect.promise(() => writeFile(path, before));
    const failure = Cause.squash(yield* Effect.flip(Effect.sandbox(q.restart)));
    expect(failure).toMatchObject({
      _tag: "STATE_UNREADABLE",
      file,
      ...(newer === undefined ? {} : { newer }),
    });
    expect(yield* Effect.promise(() => readFile(path))).toEqual(before);
  }),
);
