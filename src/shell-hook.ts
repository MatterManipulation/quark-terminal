// Terminal's side of Matter's `Shell` hook, Run on a shell code block in a
// conversation: a new terminal in the conversation's folder, shown, and the
// block's code run at its first prompt as the person's own command, one
// payload as Run again sends one. What refuses says in the block whether the
// code ran; a terminal that opened stays for the person to look at.

import { randomBytes } from "node:crypto";
import { realpath } from "node:fs/promises";
import { QUARK_LIMITS, type StateWriteFailed } from "@matter/sdk";
import { ShellRefused } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Dispatched } from "./commands.js";
import { type Binding, type CommandFault, commandFault, type NotRun } from "./dispatch.js";
import {
  FolderNotFound,
  type ShellNotFound,
  type TooManyTabs,
  type TooManyTerminals,
} from "./errors.js";
import { folderAt } from "./machine.js";
import { DISPATCH_START_MS } from "./sending.js";
import { integrates, shellKind, shellTitle } from "./shells.js";
import type { State } from "./state.js";
import type { Terminal } from "./terminal.js";
import type { Terminals } from "./terminals.js";

/** How long Run has, from its start, to open its terminal, show it and reach
 * a prompt in the chat's folder. Matter gives the call `QUARK_LIMITS.callMs`;
 * the dispatch after (`DISPATCH_START_MS`) and a margin take the rest, so
 * Terminal says what happened before Matter ends the call. */
export const READY_MS = QUARK_LIMITS.callMs - DISPATCH_START_MS - 5_000;

/** What Run works with; showing a terminal needs `R`. */
interface Hooked<R> {
  readonly home: string;
  readonly terminals: Pick<Terminals, "create" | "get">;
  /** Brings Terminal's window to a terminal, whether or not it comes. */
  readonly show: (terminal: string) => Effect.Effect<void, never, R>;
}

const refused = (description: string) => new ShellRefused({ description });

const ENDED = "The terminal's shell ended before the code could run.";

/** The block's words for code no terminal could take as it is. */
const CODE: Record<CommandFault["kind"], string> = {
  empty: "There's no code to run.",
  long: "The code is too long for Terminal to run.",
  control: "The code has a character the terminal would act on, so it didn't run.",
};

type BeforeOpening =
  | FolderNotFound
  | ShellNotFound
  | TooManyTabs
  | TooManyTerminals
  | StateWriteFailed;
/** The block's words for what refused before a terminal opened; 16 terminals
 * running keeps its own. */
const BEFORE_OPENING: Record<Exclude<BeforeOpening["_tag"], "TOO_MANY_TERMINALS">, string> = {
  FOLDER_NOT_FOUND: "Terminal can't find this chat's folder.",
  SHELL_NOT_FOUND: "The shell chosen in Terminal's settings isn't there anymore.",
  TOO_MANY_TABS: "Terminal has as many tabs as it can hold.",
  STATE_WRITE_FAILED: "Terminal couldn't save its list of terminals, so the code didn't run.",
};
const beforeOpening = (failed: BeforeOpening | ShellRefused) =>
  failed._tag === "SHELL_REFUSED"
    ? failed
    : refused(failed._tag === "TOO_MANY_TERMINALS" ? failed.message : BEFORE_OPENING[failed._tag]);

/** Whether Run can put code to `shell`: one Terminal integrates. */
const takesCode = (shell: string) =>
  integrates(shellKind(shell))
    ? Effect.void
    : Effect.fail(refused(`Terminal can't run code in ${shellTitle(shell)}.`));

/** The block's words for a dispatch nothing sent. */
const NOT_SENT: Record<NotRun, string> = {
  ended: ENDED,
  "not-integrated": "This shell can't take code from Terminal, so the code didn't run.",
  line: "Something was typed in the terminal first, so the code didn't run.",
  entered: "Something was typed in the terminal first, so the code didn't run.",
  continuation: "Something was typed in the terminal first, so the code didn't run.",
  drift: "The terminal moved on before the code could run.",
  "another-prompt": "The terminal moved on before the code could run.",
  moved: "The terminal moved on before the code could run.",
  busy: "The terminal moved on before the code could run.",
  sending: "The terminal moved on before the code could run.",
  unknown: "The terminal moved on before the code could run.",
};

/** The block's words for a dispatch that didn't start, or undefined when it
 * did: an outcome Terminal can't see stays unknown. */
export function notRun(dispatched: Dispatched): ShellRefused | undefined {
  if (dispatched.kind === "started") return undefined;
  if (dispatched.kind === "unknown")
    return refused("The terminal didn't say whether the code ran.");
  return refused(NOT_SENT[dispatched.why]);
}

/** Where a new terminal's shell stands: at its first prompt, never to reach
 * one, or undefined while it starts. */
export function standing(state: State): Binding | ShellRefused | undefined {
  const { life } = state;
  if (life.state === "ended") return refused(ENDED);
  // Its own words, which say why it couldn't start.
  if (life.state === "failed") return refused(life.problem.message);
  if (life.state === "starting") return undefined;
  const { phase } = life.shell;
  return phase.phase === "input"
    ? { start: state.starts, generation: phase.generation, cwd: phase.cwd }
    : undefined;
}

/** The binding of the first prompt `terminal` reaches, read from its state as
 * it changes. */
export const firstPrompt = (terminal: Terminal) =>
  SubscriptionRef.changes(terminal.state).pipe(
    Stream.map(standing),
    Stream.filter((now) => now !== undefined),
    Stream.runHead,
    Effect.flatMap((first) => {
      const now = Option.getOrElse(first, () => refused(ENDED));
      return now instanceof ShellRefused ? Effect.fail(now) : Effect.succeed(now);
    }),
  );

/** Whether the folder a prompt reports is the one Run was asked for, however
 * each is spelled (a link, `/tmp` on macOS). */
const sameFolder = (prompt: string, asked: string) =>
  Effect.all(
    [
      Effect.tryPromise({
        try: () => realpath(prompt),
        catch: () => new FolderNotFound({ cwd: prompt }),
      }),
      Effect.tryPromise({
        try: () => realpath(asked),
        catch: () => new FolderNotFound({ cwd: asked }),
      }),
    ],
    { concurrency: 2 },
  ).pipe(
    Effect.map(([one, other]) => one === other),
    Effect.orElseSucceed(() => false),
  );

/** Everything before the code is sent: what Terminal can tell beforehand
 * refuses before a terminal opens; once one has, it is shown, and its first
 * prompt must be in the chat's folder. */
const ready = <R>({ home, terminals, show }: Hooked<R>, code: string, folder: string) =>
  Effect.gen(function* () {
    const fault = commandFault(code);
    if (fault) return yield* refused(CODE[fault.kind]);
    const cwd = yield* folderAt(folder, home).pipe(Effect.mapError(beforeOpening));
    // Checked at the opening's turn, against the shell it starts.
    const { id } = yield* terminals
      .create(cwd, { allowed: takesCode })
      .pipe(Effect.mapError(beforeOpening));
    yield* show(id);
    const terminal = yield* terminals.get(id);
    if (!terminal) return yield* refused(ENDED);
    const binding = yield* firstPrompt(terminal);
    if (!(yield* sameFolder(binding.cwd, cwd)))
      return yield* refused(
        "The terminal's shell started in another folder, so the code didn't run.",
      );
    return { terminal, binding };
  });

/** Run: ready within `READY_MS` of its start, or nothing is sent; then the
 * code, as one dispatch. */
export const runCode = <R>(hooked: Hooked<R>) =>
  Effect.fn(function* ({ code, folder }: { readonly code: string; readonly folder: string }) {
    const { terminal, binding } = yield* ready(hooked, code, folder).pipe(
      Effect.timeoutOrElse({
        duration: READY_MS,
        orElse: () =>
          Effect.fail(
            refused("The terminal's shell wasn't ready in time, so the code didn't run."),
          ),
      }),
    );
    const ran = notRun(
      yield* terminal.dispatch(`s${randomBytes(6).toString("hex")}`, code, binding),
    );
    if (ran) return yield* ran;
  });
