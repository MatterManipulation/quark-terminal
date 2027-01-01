// Every terminal Terminal holds: the list that outlives Matter, each one's
// last screen, the tabs, and the rows windows read. Terminals end with Matter;
// when it starts again they are listed with their last screen, to be started
// again in the same folder.

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { QUARK_LIMITS, type StateWriteFailed } from "@matter/sdk";
import { Person, Processes } from "@matter/sdk/backend";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import {
  FolderGone,
  type ShellNotFound,
  SplitFull,
  TerminalNotFound,
  TooManyTabs,
  TooManyTerminals,
} from "./errors.js";
import {
  boundEnded,
  close,
  ended,
  folderName,
  type Held,
  hold,
  isOver,
  keptWholeNext,
  LEFT,
  namesBut,
  numbered,
  type Registry,
  showAll,
  type TerminalsContext,
  watched,
} from "./held.js";
import { type Arrangement, arranged, tabsSchema, tabsWith } from "./layout.js";
import type { Kept } from "./screens.js";
import { cwdOf } from "./state.js";
import type { Saved } from "./stored.js";
import type { Terminal } from "./terminal.js";

/** The size a new terminal starts at when no pane sizes it. */
const COLS = 100;
const ROWS = 30;

const STARTED_AGAIN = "\r\n\x1b[90m── Started again ──\x1b[39m\r\n";
const TOO_LARGE = "\x1b[2m(Its last screen was too large to keep.)\x1b[22m\r\n";
const UNREADABLE = "\x1b[2m(Its last screen couldn't be read.)\x1b[22m\r\n";

/** How a new terminal opens: its name when one was given, and the check that
 * it still may, made at its turn with the shell it will start, right before
 * the list changes: an earlier opening may hold the turn a while, and the
 * shell chosen may change meanwhile. */
export interface CreateOptions<Refused = never> {
  readonly name?: string;
  readonly allowed?: (shell: string) => Effect.Effect<void, Refused>;
}
export interface Beside {
  readonly terminal: string;
  readonly split: "right" | "down";
}
type CreateFailure = TooManyTerminals | ShellNotFound | TooManyTabs | StateWriteFailed;

export interface Terminals {
  readonly get: (id: string) => Effect.Effect<Terminal | undefined>;
  readonly need: (id: string) => Effect.Effect<Terminal, TerminalNotFound>;
  readonly saved: (id: string) => Effect.Effect<Saved | undefined>;
  /** Opens a terminal in `cwd`, in a tab of its own, and answers what it
   * saved of it; its shell starts as its pane sizes it, and one that can't
   * start says why on its row. */
  readonly create: <Refused = never>(
    cwd: string,
    options?: CreateOptions<Refused>,
  ) => Effect.Effect<Saved, Refused | CreateFailure>;
  /** Opens one in `cwd` in the tab of `beside`, split from it. */
  readonly split: (cwd: string, beside: Beside) => Effect.Effect<Saved, SplitFull | CreateFailure>;
  /** Starts its shell again, in its folder or in `cwd` the person chose; a
   * folder that's gone refuses, never swapped for another. */
  readonly restart: (
    id: string,
    cwd?: string,
  ) => Effect.Effect<
    void,
    | TerminalNotFound
    | FolderGone
    | TooManyTerminals
    | ShellNotFound
    | StateWriteFailed
    | Effect.Error<ReturnType<Terminal["restart"]>>
  >;
  /** Ends it if it runs, and takes it off the list with its screen. */
  readonly close: (id: string) => Effect.Effect<void, StateWriteFailed>;
  /** Takes every ended terminal off the list. */
  readonly clearEnded: Effect.Effect<void, StateWriteFailed>;
  readonly rename: (
    id: string,
    name: string,
  ) => Effect.Effect<void, TerminalNotFound | StateWriteFailed>;
  readonly arrange: (change: Arrangement) => Effect.Effect<void, TooManyTabs | StateWriteFailed>;
  /** The folder a new terminal opens in, beside `from`: where its shell is now. */
  readonly folderBeside: (from: string | undefined) => Effect.Effect<string>;
}

const get = (registry: Registry, id: string) =>
  Effect.flatMap(Ref.get(registry.held), (all) => {
    const one = all.get(id);
    return one === "asleep" ? woken(registry, id) : Effect.succeed(one?.terminal);
  });

/** A terminal an earlier run left, held from now on with its last screen,
 * read as someone first needs it. Whoever that is may go away meanwhile. */
const woken = (registry: Registry, id: string) =>
  Effect.gen(function* () {
    // Another may have woken it, or taken it off the list, before its turn.
    const now = (yield* Ref.get(registry.held)).get(id);
    if (now !== "asleep") return now?.terminal;
    const was = yield* saved(registry, id);
    if (!was) return undefined;
    const kept = yield* registry.context.screens.read(id);
    // Terminal stopped meanwhile: nothing is made that its end wouldn't take.
    if (registry.scope.state._tag === "Closed") return undefined;
    const one = yield* hold(registry, was, LEFT, shownOf(kept));
    yield* Ref.set(one.keptAt, keptWholeNext((yield* SubscriptionRef.get(one.terminal.log)).seq));
    yield* watched(registry, one);
    return one.terminal;
  }).pipe(registry.waking, Effect.uninterruptible);

/** What a terminal shows of its last screen. */
function shownOf(kept: Kept): string {
  if (kept.kind === "screen") return kept.data;
  if (kept.kind === "too-large") return TOO_LARGE;
  return kept.kind === "unreadable" ? UNREADABLE : "";
}

const need = (registry: Registry, id: string) =>
  Effect.flatMap(get(registry, id), (terminal) =>
    terminal ? Effect.succeed(terminal) : Effect.fail(new TerminalNotFound()),
  );
const saved = ({ context }: Registry, id: string) =>
  Effect.map(context.list.get, ({ terminals }) => terminals.find((each) => each.id === id));

/** Refuses another shell past Matter's limit, in the person's words. */
const roomForOneMore = ({ held }: Registry) =>
  Effect.gen(function* () {
    let running = 0;
    for (const one of (yield* Ref.get(held)).values())
      if (one !== "asleep" && !isOver(yield* SubscriptionRef.get(one.terminal.state))) running += 1;
    if (running >= QUARK_LIMITS.ptys) return yield* new TooManyTerminals();
  });

/** Opens a terminal, or answers undefined, nothing made, when its tab doesn't fit. */
const open = <Refused>(
  registry: Registry,
  cwd: string,
  options: CreateOptions<Refused>,
  beside?: Beside,
) =>
  Effect.gen(function* () {
    const shell = yield* registry.context.shell;
    if (options.allowed) yield* options.allowed(shell);
    yield* roomForOneMore(registry);
    const id = `t${randomBytes(5).toString("hex")}`;
    const made = { id, named: options.name !== undefined, cwd, shell };
    // The list and what Terminal holds change together or not at all: whoever
    // asked may go away, and neither is left without the other.
    return yield* Effect.uninterruptible(listed(registry, made, options.name, beside));
  });

/** Lists a new terminal, its tab checked as the list changes, before anything
 * is made of it; then holds it and starts its shell. */
const listed = (
  registry: Registry,
  made: Pick<Saved, "id" | "named" | "cwd" | "shell">,
  named: string | undefined,
  beside: Beside | undefined,
) =>
  Effect.gen(function* () {
    const { list, home } = registry.context;
    let name: string | undefined;
    yield* list.change((draft) => {
      const tabs = tabsWith(draft.tabs, made.id, beside);
      if (!Schema.is(tabsSchema)(tabs)) return;
      name = named ?? numbered(folderName(made.cwd, home), namesBut(draft.terminals, made.id));
      draft.terminals.push({ ...made, name, cols: COLS, rows: ROWS });
      draft.tabs = tabs;
    });
    if (name === undefined) return undefined;
    const kept: Saved = { ...made, name, cols: COLS, rows: ROWS };
    const one = yield* hold(registry, kept, { state: "starting" });
    yield* watched(registry, one);
    yield* showAll(registry);
    // The window shows it once it has its ID, and its pane says the size its
    // shell starts at. One that can't start says why on its row.
    yield* one.terminal.start(made.cwd).pipe(Effect.ignoreCause, Effect.forkIn(one.scope));
    return kept;
  });

const restart = (registry: Registry, id: string, cwd?: string) =>
  Effect.gen(function* () {
    const terminal = yield* need(registry, id);
    const was = yield* saved(registry, id);
    if (!was) return yield* new TerminalNotFound();
    if (!isOver(yield* SubscriptionRef.get(terminal.state))) return;
    const folder = cwd ?? was.cwd;
    if (!existsSync(folder)) return yield* new FolderGone({ cwd: folder });
    yield* roomForOneMore(registry);
    const shell = yield* registry.context.shell;
    yield* registry.context.list.change((draft) => {
      const each = draft.terminals.find((one) => one.id === id);
      if (each) Object.assign(each, { cwd: folder, shell });
    });
    yield* terminal.restart(shell, folder, STARTED_AGAIN);
  });

const rename = (registry: Registry, id: string, name: string) =>
  Effect.gen(function* () {
    if (!(yield* saved(registry, id))) return yield* new TerminalNotFound();
    yield* registry.context.list.change((draft) => {
      const each = draft.terminals.find((one) => one.id === id);
      if (each) Object.assign(each, { name, named: true });
    });
    yield* showAll(registry);
  });

const arrange = (registry: Registry, change: Arrangement) =>
  Effect.gen(function* () {
    let fits = true;
    yield* registry.context.list.change((draft) => {
      const tabs = arranged(draft.tabs, change);
      fits = Schema.is(tabsSchema)(tabs);
      if (fits) draft.tabs = tabs;
    });
    if (!fits) return yield* new TooManyTabs();
    yield* showAll(registry);
  });

const folderBeside = (registry: Registry, from: string | undefined) =>
  Effect.gen(function* () {
    const { home } = registry.context;
    if (from === undefined) return home;
    const terminal = yield* get(registry, from);
    const cwd =
      (terminal ? cwdOf(yield* SubscriptionRef.get(terminal.state)) : undefined) ??
      (yield* saved(registry, from))?.cwd;
    return cwd && existsSync(cwd) ? cwd : home;
  });

/** Lists the terminals an earlier run left, ended, each asleep until needed. */
const restore = (registry: Registry) =>
  Effect.gen(function* () {
    const { terminals } = yield* registry.context.list.get;
    yield* Ref.set(registry.held, new Map(terminals.map(({ id }) => [id, "asleep"])));
    yield* boundEnded(registry);
    yield* showAll(registry);
  });

export const makeTerminals = (
  context: TerminalsContext,
): Effect.Effect<Terminals, never, Scope.Scope | Processes | Person> =>
  Effect.gen(function* () {
    // What a run that crashed left of its shells' folders.
    yield* Effect.promise(() => rm(context.runs, { recursive: true, force: true }));
    const registry: Registry = {
      context,
      scope: yield* Effect.scope,
      person: yield* Person,
      processes: yield* Processes,
      held: yield* Ref.make<ReadonlyMap<string, Held | "asleep">>(new Map()),
      waking: Semaphore.withPermits(yield* Semaphore.make(1), 1),
      showing: Semaphore.withPermits(yield* Semaphore.make(1), 1),
    };
    /** One opening at a time: from its check of Matter's limit to its
     * terminal counting toward it, nothing else opens one. */
    const opening = Semaphore.withPermits(yield* Semaphore.make(1), 1);
    /** An opening is the registry's own work, which its asker waits for and
     * may stop waiting for (a deadline, a cancelled call, a closed window).
     * One whose asker left before its turn opens nothing; one that has
     * begun at its turn finishes, its terminal listed and held as one step. */
    const owned = <A, E>(work: Effect.Effect<A, E>) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const left = yield* Deferred.make<void>();
          const atItsTurn = Effect.flatMap(Deferred.isDone(left), (gone) =>
            gone ? Effect.interrupt : work,
          );
          const fiber = yield* Effect.forkIn(opening(atItsTurn), registry.scope);
          return yield* restore(Fiber.join(fiber)).pipe(
            Effect.onInterrupt(() => Deferred.succeed(left, undefined)),
          );
        }),
      );
    const fitted = <E>(failed: E) =>
      Effect.flatMap((opened: Saved | undefined) =>
        opened ? Effect.succeed(opened) : Effect.fail(failed),
      );
    yield* restore(registry);
    return {
      get: (id) => get(registry, id),
      need: (id) => need(registry, id),
      saved: (id) => saved(registry, id),
      create: <Refused = never>(cwd: string, options: CreateOptions<Refused> = {}) =>
        owned(open(registry, cwd, options)).pipe(fitted(new TooManyTabs())),
      split: (cwd, beside) =>
        owned(open<never>(registry, cwd, {}, beside)).pipe(fitted(new SplitFull())),
      restart: (id, cwd) => opening(restart(registry, id, cwd)),
      close: (id) => close(registry, id),
      clearEnded: Effect.gen(function* () {
        for (const id of yield* ended(registry)) yield* close(registry, id);
      }),
      rename: (id, name) => rename(registry, id, name),
      arrange: (change) => arrange(registry, change),
      folderBeside: (from) => folderBeside(registry, from),
    };
  });
