// The terminals Terminal holds, each in a scope of its own under the run's:
// its row following its state, its folder kept for its next start, its screen
// kept as it prints and as Terminal stops, and its end told when nobody saw.
// Closing one's scope ends its shell.

import type { StateWriteFailed } from "@matter/sdk";
import { Palette, type Person, Processes, type QuarkState } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { views } from "../ui/views.js";
import type { ShellNotFound } from "./errors.js";
import { made, withoutTerminal } from "./layout.js";
import { oneLine, type Settings, type TerminalRow } from "./model.js";
import type { TerminalContext } from "./parts.js";
import type { Screens } from "./screens.js";
import type { terminalsService } from "./service.js";
import { cwdOf, initial, integratedOf, type State, statusOf } from "./state.js";
import type { Saved } from "./stored.js";
import { makeTerminal, type Terminal } from "./terminal.js";

/** How long after it prints a running terminal's screen is kept, so a crash
 * keeps what it showed. */
export const CHECKPOINT_MS = 3_000;
/** The ended terminals kept, with their last screens, until the person clears
 * them; past it the oldest opened goes. */
export const ENDED_KEPT = 50;

export interface TerminalsContext {
  /** Where each terminal's last screen is kept. */
  readonly screens: Screens;
  /** Where each shell keeps its private folder while it runs. */
  readonly runs: string;
  /** The person's home folder, where a terminal opens when nothing says where. */
  readonly home: string;
  readonly launch: TerminalContext["launch"];
  /** The shell new terminals start, as the settings say. */
  readonly shell: Effect.Effect<string, ShellNotFound>;
  readonly settings: Effect.Effect<Settings>;
  readonly list: QuarkState<typeof terminalsService.saved, StateWriteFailed>;
  /** Its `terminals` and `tabs` are the registry's to write. */
  readonly view: QuarkState<typeof terminalsService.view>;
}

/** A terminal held: its scope, and the step of its log its kept screen is at. */
export interface Held {
  readonly terminal: Terminal;
  readonly scope: Scope.Closeable;
  readonly keptAt: Ref.Ref<number>;
}

/** What the registry is made of. */
export interface Registry {
  readonly context: TerminalsContext;
  /** The run's scope, which every terminal's is under. */
  readonly scope: Scope.Scope;
  readonly person: (typeof Person)["Service"];
  readonly processes: (typeof Processes)["Service"];
  /** Every terminal, those an earlier run left asleep until someone needs
   * one: listed as ended, with nothing made of them. */
  readonly held: Ref.Ref<ReadonlyMap<string, Held | "asleep">>;
  /** One at a time on waking a terminal or letting one go. */
  readonly waking: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  /** One at a time on the rows and tabs windows read: what is written last
   * is what was read last. */
  readonly showing: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

export const isOver = (state: State) =>
  state.life.state === "ended" || state.life.state === "failed";
export const namesBut = (terminals: readonly Saved[], id: string) =>
  new Set(terminals.filter((each) => each.id !== id).map((each) => each.name));

/** The life of a terminal an earlier run left. */
export const LEFT: State["life"] = { state: "ended", how: "Ended when Terminal stopped" };
const stateOf = (one: Held | "asleep", { shell }: Saved) =>
  one === "asleep" ? Effect.succeed(initial(shell, LEFT)) : SubscriptionRef.get(one.terminal.state);

/** The folder a terminal is named after: its last part, and Home for the
 * person's home folder, whose name is their user name. */
export const folderName = (cwd: string, home: string) =>
  cwd === home
    ? "Home"
    : cwd
        .replace(/[\\/]+$/, "")
        .split(/[\\/]/)
        .pop() || cwd;

/**
 * A name for a terminal no other has: `base`, else `base 2`, `base 3`… as
 * they open. A terminal already named `base` or `base N` keeps its name while
 * no other takes it, so a name never shifts under the person.
 */
export function numbered(base: string, taken: ReadonlySet<string>, current?: string): string {
  const ours =
    current !== undefined &&
    (current === base ||
      (current.startsWith(`${base} `) && /^\d+$/.test(current.slice(base.length + 1))));
  if (ours && !taken.has(current)) return current;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

export const rowOf = (saved: Saved, state: State): TerminalRow => ({
  id: saved.id,
  name: saved.name,
  cwd: cwdOf(state) ?? saved.cwd,
  shell: state.program,
  status: statusOf(state),
  integrated: integratedOf(state),
  failed: state.failed,
  unseen: state.unseen,
  screenTooLarge: state.screenTooLarge,
});

/** Every row and the tabs, as the list and each terminal are now. */
export const showAll = (registry: Registry) => registry.showing(shownAll(registry));

const shownAll = ({ context, held }: Registry) =>
  Effect.gen(function* () {
    const { terminals, tabs } = yield* context.list.get;
    const all = yield* Ref.get(held);
    const rows: TerminalRow[] = [];
    for (const each of terminals) {
      const one = all.get(each.id);
      if (one) rows.push(rowOf(each, yield* stateOf(one, each)));
    }
    yield* context.view.change((draft) => {
      draft.terminals = rows;
      draft.tabs = tabs.map(made);
    });
  });

/** A terminal's state changed: its row follows, and its folder is kept for
 * its next start, naming it while the person hasn't. */
const noted = (registry: Registry, id: string, state: State) =>
  Effect.gen(function* () {
    const { list, view, home } = registry.context;
    const was = (yield* list.get).terminals.find((each) => each.id === id);
    if (!was) return;
    const cwd = cwdOf(state);
    if (cwd !== undefined && cwd !== was.cwd) {
      yield* list.change((draft) => {
        const each = draft.terminals.find((one) => one.id === id);
        if (!each) return;
        each.cwd = cwd;
        if (!each.named)
          each.name = numbered(folderName(cwd, home), namesBut(draft.terminals, id), each.name);
      });
      return yield* shownAll(registry);
    }
    const row = rowOf(was, state);
    const shown = (yield* view.get).terminals.find((each) => each.id === id);
    if (Equal.equals(shown, row)) return;
    yield* view.change((draft) => {
      const at = draft.terminals.findIndex((each) => each.id === id);
      if (at >= 0) draft.terminals[at] = row;
    });
  }).pipe(
    registry.showing,
    Effect.catch((failed) => Effect.logWarning("A terminal's folder wasn't kept", failed)),
  );

/** Keeps its screen as the twin holds it now, with the size it is drawn at. */
const keep = ({ context }: Registry, { terminal, keptAt }: Held) =>
  Effect.gen(function* () {
    const { seq } = yield* SubscriptionRef.get(terminal.log);
    yield* context.screens.keep(terminal.id, yield* terminal.screen);
    yield* Ref.set(keptAt, seq);
    const { cols, rows } = terminal.twin.xterm;
    yield* context.list
      .change((draft) => {
        const each = draft.terminals.find((one) => one.id === terminal.id);
        if (each) Object.assign(each, { cols, rows });
      })
      .pipe(Effect.catch((failed) => Effect.logWarning("A terminal's size wasn't kept", failed)));
  });

/** What it printed since its screen was last kept is kept `CHECKPOINT_MS`
 * later, however much more it prints meanwhile. */
const checkpointed = (registry: Registry, one: Held) =>
  Effect.gen(function* () {
    const at = yield* Ref.get(one.keptAt);
    yield* SubscriptionRef.changes(one.terminal.log).pipe(
      Stream.filter((log) => log.seq !== at),
      Stream.runHead,
    );
    yield* Effect.sleep(CHECKPOINT_MS);
    yield* keep(registry, one);
  }).pipe(Effect.forever);

/** While a terminal is held: its row follows its state, and what it prints
 * is kept, soon after and as Terminal stops. */
export const watched = (registry: Registry, one: Held) =>
  Effect.gen(function* () {
    const { terminal, scope, keptAt } = one;
    yield* SubscriptionRef.changes(terminal.state).pipe(
      Stream.zipWithPrevious,
      Stream.runForEach(([before, state]) =>
        Effect.andThen(
          noted(registry, terminal.id, state),
          // As it ends, once. The registry's own work: the one dropped may
          // be this very one.
          Option.isSome(before) && !isOver(before.value) && state.life.state === "ended"
            ? Effect.forkIn(boundEnded(registry), registry.scope)
            : Effect.void,
        ),
      ),
      Effect.forkIn(scope),
    );
    // As the scope closes its screen is kept once more, after the keeping
    // below has stopped (nothing else writes its file then) and before its
    // twin goes.
    yield* Scope.addFinalizer(
      scope,
      Effect.gen(function* () {
        const { seq } = yield* SubscriptionRef.get(terminal.log);
        if (seq !== (yield* Ref.get(keptAt))) yield* keep(registry, one);
      }),
    );
    yield* Effect.forkIn(checkpointed(registry, one), scope);
  });

/** A long command ended in a terminal nobody was looking at. */
const tellEnded = ({ context, person }: Registry, id: string, command: string, exit: number) =>
  Effect.gen(function* () {
    const saved = (yield* context.list.get).terminals.find((each) => each.id === id);
    yield* person
      .notify({
        title: `${oneLine(command)} ${exit === 0 ? "finished" : `failed (code ${exit})`}`,
        body: saved?.name ?? "",
        key: id,
        place: Palette.open(views.terminals, { terminal: id }),
      })
      .pipe(
        Effect.catch((failed) => Effect.logInfo("A notification wasn't shown", failed.message)),
      );
  });

/** Makes the terminal of `saved`, in a scope of its own, and holds it once it
 * shows `screen`: nobody finds it with less. */
export const hold = (registry: Registry, saved: Saved, life: State["life"], screen = "") =>
  Effect.gen(function* () {
    const { context, processes, held } = registry;
    const scope = yield* Scope.fork(registry.scope);
    const terminal = yield* makeTerminal(
      saved.id,
      {
        runs: context.runs,
        launch: context.launch,
        settings: context.settings,
        endedUnseen: (command, exit) => tellEnded(registry, saved.id, command, exit),
      },
      { cols: saved.cols, rows: saved.rows, program: saved.shell, life },
    ).pipe(Scope.provide(scope), Effect.provideService(Processes, processes));
    if (screen) yield* terminal.print(screen);
    const one: Held = { terminal, scope, keptAt: yield* Ref.make(0) };
    yield* Ref.update(held, (all) => new Map(all).set(saved.id, one));
    return one;
  });

/** Ends it if it runs, and takes it off the list with its screen: all of it
 * or, when the list can't be written, none; whoever asked may go away. */
export const close = (registry: Registry, id: string) =>
  Effect.gen(function* () {
    const { context, held } = registry;
    yield* context.list.change((draft) => {
      draft.terminals = draft.terminals.filter((each) => each.id !== id);
      draft.tabs = withoutTerminal(draft.tabs, id);
    });
    const one = yield* registry.waking(
      Ref.modify(held, (all) => [all.get(id), new Map([...all].filter(([each]) => each !== id))]),
    );
    if (one && one !== "asleep") yield* Scope.close(one.scope, Exit.void);
    yield* context.screens.remove(id);
    yield* showAll(registry);
  }).pipe(Effect.uninterruptible);

/** The ended terminals, oldest opened first. */
export const ended = ({ context, held }: Registry) =>
  Effect.gen(function* () {
    const all = yield* Ref.get(held);
    const ids: string[] = [];
    for (const each of (yield* context.list.get).terminals) {
      const one = all.get(each.id);
      if (one && isOver(yield* stateOf(one, each))) ids.push(each.id);
    }
    return ids;
  });

/** Keeps at most `ENDED_KEPT` ended terminals, dropping the oldest opened. */
export const boundEnded = (registry: Registry): Effect.Effect<void> =>
  Effect.gen(function* () {
    const ids = yield* ended(registry);
    for (const id of ids.slice(0, Math.max(0, ids.length - ENDED_KEPT))) yield* close(registry, id);
  }).pipe(Effect.catch((failed) => Effect.logWarning("An ended terminal wasn't cleared", failed)));
