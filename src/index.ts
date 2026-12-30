import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CallAgent, StateWriteFailed } from "@matter/sdk";
import {
  Call,
  defineQuark,
  type Generate,
  Gluons,
  type Handlers,
  implement,
  Settings as MatterSettings,
  Palette,
  Person,
  Quark,
  type QuarkState,
  Shell,
  State,
  Windows,
} from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { terminal as terminalContract } from "../public/terminal.js";
import { views } from "../ui/views.js";
import { promptOf } from "./dispatch.js";
import {
  CommandGone,
  NotAtPrompt,
  NotRun,
  PermissionOff,
  RunUnknown,
  ShellChanged,
  ShellNotFound,
  TerminalNotFound,
} from "./errors.js";
import { glimpseOf, glimpsing } from "./glimpse.js";
import { folderAt, Machine, pathsOnDisk } from "./machine.js";
import { type Agent, DEFAULT_CHOICES, type Settings } from "./model.js";
import { nameTerminal } from "./naming.js";
import { paletteOf } from "./palette.js";
import { makeProposals, type Proposals } from "./proposals.js";
import { listedState, readTerminal } from "./read.js";
import { finishedOf, outputOf } from "./screen.js";
import { openScreens } from "./screens.js";
import { commands, settings as rows, terminalsService } from "./service.js";
import { readSettings } from "./settings.js";
import { runCode } from "./shell-hook.js";
import { shellTitle } from "./shells.js";
import { laneOf } from "./state.js";
import { tailing, tailOf } from "./tail.js";
import { makeTerminals, type Terminals } from "./terminals.js";

/** Each terminal, held in another quark as the same shell and screen. */
const TerminalGluon = Gluons.of("terminal");

type Service = typeof terminalsService;
/** Handlers for some of the service's members, needing `R`. */
type Serves<Members extends keyof Handlers<Service>, R = never> = Pick<
  Handlers<Service, R>,
  Members
>;

/** What the handlers work with. */
interface Running {
  readonly machine: (typeof Machine)["Service"];
  readonly list: QuarkState<Service["saved"], StateWriteFailed>;
  readonly choices: QuarkState<Service["choices"], StateWriteFailed>;
  readonly view: QuarkState<Service["view"]>;
  readonly settings: Effect.Effect<Settings>;
  /** The shell new terminals start: the person's choice, which must be there. */
  readonly shell: Effect.Effect<string, ShellNotFound>;
  /** Whether the person lets agents open terminals and suggest commands. */
  readonly allowed: Effect.Effect<boolean>;
  readonly terminals: Terminals;
  readonly proposals: Proposals;
}

/** The agent behind a call, as the person reads it on a proposal. */
const agentOf = (agent: CallAgent | undefined): Agent => ({
  name: agent?.name ?? "An agent outside Matter",
  ...(agent?.kind === "quark" ? { quark: agent.quark.title } : {}),
});

/** Brings Terminal's window to a terminal. What was asked for is done
 * whether or not the window comes. */
const show = (terminal: string) =>
  Windows.open(views.terminals, { terminal }).pipe(
    Effect.catch((failed) => Effect.logInfo("Terminal's window didn't open", failed.message)),
  );

/** Opens a terminal for whoever asks. With an agent behind the call it needs
 * the allowed action and the person's yes: it runs their shell and its
 * startup files in a folder an agent chose, and only the shell their card
 * named. */
const open = ({ machine, allowed, shell, terminals }: Running) =>
  Effect.fn(function* (input: {
    readonly cwd?: string;
    readonly name?: string;
    readonly show?: boolean;
  }) {
    const call = yield* Call;
    const cwd = yield* folderAt(input.cwd, machine.home);
    const stillAllowed = Effect.flatMap(allowed, (on) =>
      on ? Effect.void : Effect.fail(new PermissionOff()),
    );
    const confirmed = call.agent
      ? yield* askToOpen(stillAllowed, yield* shell, cwd, input.name)
      : {};
    const saved = yield* terminals.create(cwd, {
      ...(input.name ? { name: input.name } : {}),
      ...confirmed,
    });
    // Another quark that draws the terminal itself leaves Terminal's window be.
    if (input.show !== false) yield* show(saved.id);
    return { id: saved.id, folder: cwd, shell: shellTitle(saved.shell) };
  });

/** Asks the person to open a terminal on `shown` in `cwd`, an agent's ask
 * being allowed; the opening's check, made again at its turn (an opening
 * ahead of it may take a while), refuses a shell other than the one shown. */
const askToOpen = (
  stillAllowed: Effect.Effect<void, PermissionOff>,
  shown: string,
  cwd: string,
  name: string | undefined,
) =>
  Effect.gen(function* () {
    yield* stillAllowed;
    yield* Person.confirm({
      title: "Open a terminal?",
      summary:
        "Your shell starts in this folder and runs its startup files, as when you open a terminal yourself.",
      rows: [
        { label: "Shell", value: shellTitle(shown) },
        { label: "Folder", value: cwd },
        ...(name ? [{ label: "Name", value: name }] : []),
      ],
      confirmLabel: "Open",
    });
    return {
      allowed: (starts: string) =>
        Effect.andThen(
          stillAllowed,
          starts === shown ? Effect.void : Effect.fail(new ShellChanged()),
        ),
    };
  });

/** What agents ask: the four tools. */
const forAgents = (running: Running) =>
  ({
    list: Effect.fn(function* () {
      const listed = [];
      for (const row of (yield* running.view.get).terminals) {
        const waiting = yield* running.proposals.waiting(row.id);
        listed.push({
          id: row.id,
          name: row.name,
          folder: row.cwd,
          shell: shellTitle(row.shell),
          state: listedState(row.status),
          ...(waiting ? { waiting } : {}),
          ...(row.failed ? { failed: true as const } : {}),
        });
      }
      return { terminals: listed };
    }),
    open: open(running),
    propose: Effect.fn(function* (input) {
      const call = yield* Call;
      const agent = agentOf(call.agent);
      return yield* running.proposals.propose({ ...input, agent, call: call.toolCall });
    }),
    read: ({ terminal, ...which }) =>
      Effect.flatMap(running.terminals.need(terminal), (found) => readTerminal(found, which)),
  }) satisfies Serves<"list" | "open" | "propose" | "read", Call | Person | Windows | Scope.Scope>;

/** What the window does to the list of terminals and its tabs. */
const forTheList = ({ machine, terminals, view }: Running) =>
  ({
    create: Effect.fn(function* ({ from, split }) {
      const cwd = yield* terminals.folderBeside(from);
      const saved =
        from && split
          ? yield* terminals.split(cwd, { terminal: from, split })
          : yield* terminals.create(cwd);
      return { id: saved.id };
    }),
    close: ({ id }) => terminals.close(id),
    restart: Effect.fn(function* ({ id, cwd }) {
      const folder = cwd === undefined ? undefined : yield* folderAt(cwd, machine.home);
      yield* terminals.restart(id, folder);
    }),
    clearEnded: () => terminals.clearEnded,
    rename: ({ id, name }) => terminals.rename(id, name),
    nameTerminal: Effect.fn(function* ({ id }) {
      const terminal = yield* terminals.need(id);
      const row = (yield* view.get).terminals.find((each) => each.id === id);
      if (!row) return yield* new TerminalNotFound();
      return yield* nameTerminal(row, yield* SubscriptionRef.get(terminal.log));
    }),
    arrange: ({ change }) => terminals.arrange(change),
  }) satisfies Serves<
    "create" | "close" | "restart" | "clearEnded" | "rename" | "nameTerminal" | "arrange",
    Generate
  >;

/** What a pane asks of the terminal it draws, a card of the command it shows
 * running, and a phone's list of each terminal it lists. */
const forPanes = ({ machine, terminals }: Running) =>
  ({
    // Open, in the scope Matter gives it, from its first reader to its last;
    // its work feeds it meanwhile.
    feed: Effect.fn(function* ({ id }) {
      const terminal = yield* terminals.need(id);
      yield* terminal.feedOpen;
      const state = yield* State.memory(terminalsService.feed, yield* terminal.feed);
      return { state, work: terminal.feeding((now) => state.set(now)) };
    }),
    // Open from the first card reading it to its last; its work follows the run.
    tail: Effect.fn(function* ({ terminal: id, run }) {
      const terminal = yield* terminals.need(id);
      const state = yield* State.memory(terminalsService.tail, yield* tailOf(terminal, run));
      return { state, work: tailing(terminal, run, (now) => state.set(now)) };
    }),
    // Open while a phone's list has the terminal's row in view, or near it.
    glimpse: Effect.fn(function* ({ id }) {
      const terminal = yield* terminals.need(id);
      const state = yield* State.memory(terminalsService.glimpse, glimpseOf(terminal));
      return { state, work: glimpsing(terminal, (now) => state.set(now)) };
    }),
    pull: ({ id, after }) => Effect.flatMap(terminals.need(id), (terminal) => terminal.pull(after)),
    drawFailed: ({ id, message }) =>
      Effect.logWarning("A pane couldn't draw its terminal", message).pipe(
        Effect.annotateLogs({ terminal: id }),
      ),
    input: ({ id, pane, data }) =>
      Effect.flatMap(terminals.need(id), (terminal) => terminal.input(pane, data)),
    resize: ({ id, pane, cols, rows }) =>
      Effect.flatMap(terminals.need(id), (terminal) => terminal.resize(pane, cols, rows)),
    claim: ({ id, pane }) => Effect.flatMap(terminals.need(id), (terminal) => terminal.claim(pane)),
    clear: ({ id }) => Effect.flatMap(terminals.need(id), (terminal) => terminal.clear),
    output: Effect.fn(function* ({ id, block }) {
      const terminal = yield* terminals.need(id);
      const { blocks, numbered } = yield* SubscriptionRef.get(terminal.state);
      const printed = outputOf(terminal.twin.xterm.buffer.normal, blocks, numbered, block);
      return printed ? { output: printed.output } : yield* new CommandGone();
    }),
    rerun: Effect.fn(function* ({ id, block }) {
      const terminal = yield* terminals.need(id);
      const state = yield* SubscriptionRef.get(terminal.state);
      const found = finishedOf(state.blocks).find((each) => each.id === block);
      if (!found) return yield* new CommandGone();
      const prompt = promptOf(laneOf(state));
      if (!prompt) return yield* new NotAtPrompt();
      const run = `r${randomBytes(6).toString("hex")}`;
      const dispatched = yield* terminal.dispatch(run, found.command, prompt);
      if (dispatched.kind === "refused") return yield* new NotRun({ why: dispatched.why });
      if (dispatched.kind === "unknown") return yield* new RunUnknown();
    }),
    paths: ({ cwd, candidates }) => pathsOnDisk(cwd, candidates, machine.home),
  }) satisfies Serves<
    | "feed"
    | "tail"
    | "glimpse"
    | "pull"
    | "drawFailed"
    | "input"
    | "resize"
    | "claim"
    | "clear"
    | "output"
    | "rerun"
    | "paths",
    State
  >;

/** The person's answers to proposals, and their choices on Terminal's own page. */
const forThePerson = ({ proposals, choices }: Running) =>
  ({
    approve: Effect.fn(function* ({ proposal, command, start, generation, cwd }) {
      // Run brings Terminal's window to the terminal, so a person answering
      // from the chat watches it run.
      yield* show(yield* proposals.run(proposal, command, { start, generation, cwd }));
    }),
    deny: ({ proposal, reason }) => proposals.deny(proposal, reason),
    configure: (change) =>
      choices.change((draft) => {
        Object.assign(draft, change);
      }),
  }) satisfies Serves<"approve" | "deny" | "configure", Call | Windows>;

/** Each terminal as other quarks hold it: found by name, described by it. */
const forHolders = ({ list, terminals }: Running) =>
  ({
    find: Effect.fn(function* ({ query, limit }) {
      const words = (query ?? "").toLowerCase();
      const matches = (yield* list.get).terminals.filter((each) =>
        each.name.toLowerCase().includes(words),
      );
      return {
        items: matches.slice(0, limit).map((each) => ({ id: each.id, title: each.name })),
        more: matches.length > limit,
      };
    }),
    describe: ({ id }) =>
      Effect.map(terminals.saved(id), (saved) =>
        saved ? { title: saved.name } : { gone: true as const },
      ),
  }) satisfies Handlers<typeof TerminalGluon>;

/** Terminal's state and what works on it, for the run. */
const started = Effect.gen(function* () {
  const quark = yield* Quark;
  const machine = yield* Machine;
  const list = yield* State.stored(terminalsService.saved, {
    file: "terminals.json",
    initial: { format: 1, terminals: [], tabs: [] },
  });
  const choices = yield* State.stored(terminalsService.choices, {
    file: "choices.json",
    initial: DEFAULT_CHOICES,
  });
  const settings = readSettings(yield* MatterSettings, choices.get);
  const view = yield* State.memory(terminalsService.view, {
    terminals: [],
    tabs: [],
    proposals: [],
    home: machine.home,
    symbols: machine.symbols,
    shells: [...machine.shells],
  });
  const shell = Effect.gen(function* () {
    const chosen = (yield* choices.get).shell;
    if (chosen === null) return machine.login;
    return existsSync(chosen) ? chosen : yield* new ShellNotFound({ shell: chosen });
  });
  const allowed = quark.allowed("propose");
  const terminals = yield* makeTerminals({
    screens: yield* openScreens(join(quark.dataDir, "screens")),
    runs: join(quark.dataDir, "runs"),
    home: machine.home,
    launch: machine.launch,
    shell,
    settings,
    list,
    view,
  });
  const proposals = yield* makeProposals({ terminals, view, allowed });
  return {
    machine,
    list,
    choices,
    view,
    settings,
    shell,
    allowed,
    terminals,
    proposals,
  } satisfies Running;
});

/** Matter's palette lists the terminals by name and folder, and whoever
 * holds one as a gluon is told when its name changes: once before Terminal
 * is ready, so a Terminal that runs is never one the palette doesn't list
 * yet, and from then on as the list changes. */
const listed = ({ list, machine }: Running) =>
  Effect.gen(function* () {
    const entriesOf = ({ terminals }: { readonly terminals: Parameters<typeof paletteOf>[0] }) =>
      paletteOf(terminals, machine.home);
    const publish = (entries: ReturnType<typeof entriesOf>) =>
      Effect.andThen(Palette.publish(entries), Gluons.changed("terminal")).pipe(
        Effect.catch((failed) => Effect.logWarning("Terminal's palette wasn't updated", failed)),
      );
    const first = entriesOf(yield* list.get);
    yield* publish(first);
    yield* Stream.concat(Stream.make(first), Stream.map(list.changes, entriesOf)).pipe(
      Stream.changesWith((before, now) => JSON.stringify(before) === JSON.stringify(now)),
      // The first is published already.
      Stream.drop(1),
      Stream.runForEach(publish),
      Effect.forkScoped,
    );
  });

export default defineQuark({
  services: [terminalsService, terminalContract.v1, TerminalGluon, Shell],
  settings: rows,
  commands,
  provide: Machine.layer,
  start: Effect.gen(function* () {
    const running = yield* started;
    yield* listed(running);
    return [
      implement(terminalsService, {
        view: running.view,
        saved: running.list,
        choices: running.choices,
        ...forAgents(running),
        ...forTheList(running),
        ...forPanes(running),
        ...forThePerson(running),
      }),
      implement(terminalContract.v1, {
        open: (input) => Effect.map(open(running)(input), ({ id }) => ({ id })),
      }),
      implement(TerminalGluon, forHolders(running)),
      implement(Shell, {
        run: runCode({ home: running.machine.home, terminals: running.terminals, show }),
      }),
    ];
  }),
});
