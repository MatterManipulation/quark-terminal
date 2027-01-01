// Agents' proposals: one at a time per terminal, put to the person only at a
// clean prompt, taken back when that prompt goes, and run only as the person
// approved it, from the prompt they saw. Only the person answers, by their own
// click on Terminal's card (the window's service, which no agent or other quark
// reaches); no tool can approve one. A proposal lasts as long as its call: the
// call ending takes it away, and a command it started stays the person's.

import { randomBytes } from "node:crypto";
import { Palette, Person, type QuarkState } from "@matter/sdk/backend";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { views } from "../ui/views.js";
import { cardFits } from "./budget.js";
import type { Finish } from "./commands.js";
import { type Binding, commandProblem, NOT_RUN, promptOf, samePrompt } from "./dispatch.js";
import {
  CommandRefused,
  NotAtPrompt,
  NotRun,
  PermissionOff,
  PromptMoved,
  ProposalGone,
  ShellNotIntegrated,
  TerminalEnded,
  type TerminalNotFound,
  TooManyProposals,
} from "./errors.js";
import { type Excerpt, excerptOf } from "./excerpt.js";
import {
  type Agent,
  ANSWER_MARGIN_MS,
  agentLabel,
  oneLine,
  PROPOSE_CALL_MS,
  type ProposalView,
  type ProposeAnswer,
  type ProposeInput,
  RUN_WAIT_MS,
  STAYS_WAIT_MS,
} from "./model.js";
import { outputOf, type Printed } from "./screen.js";
import type { terminalsService } from "./service.js";
import { integratedOf, laneOf, loadsNothing, type State } from "./state.js";
import type { Terminal } from "./terminal.js";
import type { Terminals } from "./terminals.js";

/** How many proposals one terminal holds, the shown one included. */
export const PROPOSALS_PER_TERMINAL = 8;

/** Why a proposal ends with nothing to answer. */
type Refusal = NotRun | ShellNotIntegrated | PermissionOff;

/** How the person's answer left a proposal. */
type Decided =
  | { kind: "denied"; reason: string | undefined }
  | { kind: "unknown"; command: string }
  | { kind: "started"; command: string; completion: Effect.Effect<Finish> };

interface Proposal {
  readonly id: string;
  readonly terminal: string;
  readonly agent: Agent;
  readonly command: string;
  readonly why: string;
  /** The agent's call it answers, which the card under that call names. */
  readonly call: string | undefined;
  readonly state:
    | { readonly state: "waiting"; readonly notice?: "line" }
    | { readonly state: "asking"; readonly binding: Binding; readonly notice?: "line" }
    | { readonly state: "dispatching" }
    | { readonly state: "running" };
  readonly decided: Deferred.Deferred<Decided, Refusal>;
  /** Its call's scope: what is done for it ends with it. */
  readonly scope: Scope.Scope;
}

export interface ProposalsContext {
  readonly terminals: Pick<Terminals, "get" | "need" | "saved">;
  /** Its `proposals` are this module's to write. */
  readonly view: QuarkState<typeof terminalsService.view>;
  /** Whether the person still allows proposals, checked again after they approve. */
  readonly allowed: Effect.Effect<boolean>;
}

export interface Proposals {
  /** Puts `command` to the person at `terminal`'s prompt, and answers once
   * it ran or was denied. */
  readonly propose: (
    input: ProposeInput & { readonly agent: Agent; readonly call: string | undefined },
  ) => Effect.Effect<
    ProposeAnswer,
    TerminalNotFound | TerminalEnded | CommandRefused | TooManyProposals | Refusal,
    Scope.Scope
  >;
  /** The person runs a proposal, as shown or as they edited it, from the
   * prompt their card showed (`at`). Answers the terminal it runs in, once
   * the shell took it or refused it; a refusal for their typed line puts it
   * to them again, saying so. */
  readonly run: (
    id: string,
    command: string,
    at: Binding,
  ) => Effect.Effect<
    string,
    ProposalGone | NotAtPrompt | PromptMoved | CommandRefused | TerminalEnded
  >;
  /** The person denies one that waits for its prompt, with their reason. */
  readonly deny: (id: string, reason: string | undefined) => Effect.Effect<void>;
  /** How many wait in a terminal. */
  readonly waiting: (terminal: string) => Effect.Effect<number>;
}

const unanswered = ({ state }: Proposal) => state.state === "waiting" || state.state === "asking";

/** What a terminal's change means for the first proposal there. */
type Next =
  | { kind: "ask"; proposal: Proposal }
  | { kind: "refuse"; proposal: Proposal; why: Refusal }
  | undefined;

/** The proposals after `terminal` changed to `state` (none: it is gone): its
 * first is asked at a clean prompt, kept while that prompt stays, and taken
 * back when it goes. */
export function followed(
  all: readonly Proposal[],
  terminal: string,
  state: State | undefined,
): readonly [Next, readonly Proposal[]] {
  const head = all.find((each) => each.terminal === terminal);
  // One being sent or running is the shell's to settle.
  if (!head || (head.state.state !== "waiting" && head.state.state !== "asking"))
    return [undefined, all];
  const refuse = (why: Refusal): readonly [Next, readonly Proposal[]] => [
    { kind: "refuse", proposal: head, why },
    all,
  ];
  if (state?.life.state !== "live") return refuse(new NotRun({ why: "ended" }));
  if (loadsNothing(state)) return refuse(new ShellNotIntegrated());
  const lane = laneOf(state);
  if (integratedOf(state) && !lane.takes)
    return head.state.state === "waiting" ? refuse(new ShellNotIntegrated()) : [undefined, all];
  const prompt = promptOf(lane);
  const at = head.state.state === "asking" ? head.state.binding : undefined;
  if (at && prompt && samePrompt(prompt, at)) return [undefined, all];
  const notice = head.state.notice ? { notice: head.state.notice } : {};
  // Asked at the prompt that is there; the one they were asked at is gone.
  const next: Proposal = {
    ...head,
    state: prompt
      ? { state: "asking", binding: prompt, ...notice }
      : { state: "waiting", ...notice },
  };
  return [
    prompt ? { kind: "ask", proposal: next } : undefined,
    all.map((each) => (each === head ? next : each)),
  ];
}

/** What the proposals are made of. */
interface Parts {
  readonly context: ProposalsContext;
  readonly person: (typeof Person)["Service"];
  readonly all: Ref.Ref<readonly Proposal[]>;
  /** One at a time on what windows read: what is written last is what was
   * read last. */
  readonly showing: Semaphore.Semaphore;
}

const stateOf = (terminal: Terminal | undefined) =>
  terminal ? SubscriptionRef.get(terminal.state) : Effect.succeed(undefined);

/** Shows the proposals as they are now, oldest first per terminal. */
const show = ({ context, all, showing }: Parts) =>
  Effect.gen(function* () {
    const shown: ProposalView[] = [];
    for (const each of yield* Ref.get(all))
      shown.push(viewOf(each, yield* stateOf(yield* context.terminals.get(each.terminal))));
    if (Equal.equals(shown, (yield* context.view.get).proposals)) return;
    yield* context.view.change((draft) => {
      draft.proposals = shown;
    });
  }).pipe(Semaphore.withPermits(showing, 1));

const become = ({ all }: Parts, id: string, state: Proposal["state"]) =>
  Ref.update(all, (was) => was.map((each) => (each.id === id ? { ...each, state } : each)));

/** A terminal changed: its first proposal is asked, kept, or taken back. */
const follow = (parts: Parts, id: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const terminal = yield* parts.context.terminals.get(id);
    const state = yield* stateOf(terminal);
    const next = yield* Ref.modify(parts.all, (was) => followed(was, id, state));
    yield* show(parts);
    if (next?.kind === "refuse") yield* Deferred.fail(next.proposal.decided, next.why);
    // The card at the prompt shows it; a person who isn't looking there hears of it.
    if (next?.kind === "ask" && terminal && !(yield* terminal.shown))
      yield* asking(parts, next.proposal);
  });

const asking = ({ context, person }: Parts, proposal: Proposal) =>
  Effect.gen(function* () {
    const name = (yield* context.terminals.saved(proposal.terminal))?.name ?? "";
    yield* person
      .notify({
        title: `${agentLabel(proposal.agent)} wants to run ${oneLine(proposal.command, 48)}`,
        body: name,
        key: `proposal-${proposal.terminal}`,
        place: Palette.open(views.terminals, { terminal: proposal.terminal }),
      })
      .pipe(
        Effect.catch((failed) => Effect.logInfo("A notification wasn't shown", failed.message)),
      );
  });

/** Sends the approved command to the shell, and says how it was taken. */
const dispatch = (
  parts: Parts,
  proposal: Proposal,
  terminal: Terminal,
  binding: Binding,
  approved: string,
) =>
  Effect.gen(function* () {
    const { decided } = proposal;
    if (!(yield* parts.context.allowed)) return yield* Deferred.fail(decided, new PermissionOff());
    const dispatched = yield* terminal.dispatch(proposal.id, approved, binding, proposal.agent);
    if (dispatched.kind === "unknown")
      return yield* Deferred.succeed(decided, { kind: "unknown", command: approved });
    if (dispatched.kind === "started") {
      yield* become(parts, proposal.id, { state: "running" });
      yield* show(parts);
      const { completion } = dispatched;
      return yield* Deferred.succeed(decided, { kind: "started", command: approved, completion });
    }
    const { why } = dispatched;
    if (!NOT_RUN[why].askAgain) return yield* Deferred.fail(decided, new NotRun({ why }));
    // A line the person had typed, or a prompt that moved on: ask again
    // there; their line stays as it was.
    yield* become(parts, proposal.id, {
      state: "waiting",
      ...(why === "line" ? { notice: "line" as const } : {}),
    });
    yield* follow(parts, proposal.terminal);
  });

/** The answer to a proposal's call, once the person has decided: by `due`
 * at the latest, the call's end less a margin. */
const answered = (
  input: ProposeInput,
  id: string,
  terminal: Terminal,
  decided: Decided,
  due: number,
) =>
  Effect.gen(function* () {
    if (decided.kind === "denied")
      return { outcome: { kind: "denied" as const, ...reasoned(decided.reason) } };
    if (decided.kind === "unknown")
      return answerOf(input, id, decided.command, { kind: "unknown" }, undefined);
    // Its call may end before the command does; the answer then names the run.
    const left = due - (yield* Clock.currentTimeMillis);
    const finish = yield* Effect.timeoutOption(
      decided.completion,
      Math.max(0, Math.min(input.stays ? STAYS_WAIT_MS : RUN_WAIT_MS, left)),
    );
    const state = yield* SubscriptionRef.get(terminal.state);
    const run = state.runs.get(id);
    const printed =
      run && "block" in run && run.block !== undefined
        ? outputOf(terminal.twin.xterm.buffer.normal, state.blocks, state.numbered, run.block)
        : undefined;
    const how = Option.getOrElse(finish, () => "waiting" as const);
    return answerOf(input, id, decided.command, how, printed);
  });

type Asked = Parameters<Proposals["propose"]>[0];

/** A terminal's state once its shell has started or couldn't: one just
 * opened is proposed to as soon as it has its shell. */
const started = (terminal: Terminal) =>
  SubscriptionRef.changes(terminal.state).pipe(
    Stream.filter(({ life }) => life.state !== "starting"),
    Stream.runHead,
    Effect.map(Option.getOrUndefined),
  );

const propose = (parts: Parts, input: Asked) =>
  Effect.gen(function* () {
    // One deadline as the call begins: the answer comes before the call ends.
    const due = (yield* Clock.currentTimeMillis) + PROPOSE_CALL_MS - ANSWER_MARGIN_MS;
    const terminal = yield* parts.context.terminals.need(input.terminal);
    const state = yield* started(terminal);
    if (state?.life.state !== "live") return yield* new TerminalEnded();
    if (loadsNothing(state) || (integratedOf(state) && !laneOf(state).takes))
      return yield* new ShellNotIntegrated();
    const problem = commandProblem(input.command);
    if (problem) return yield* new CommandRefused({ problem });
    // Its call went: it goes with it, and the next there is looked at.
    const proposal = yield* Effect.acquireRelease(waiting(parts, input), ({ id }) =>
      Ref.update(parts.all, (was) => was.filter((each) => each.id !== id)).pipe(
        Effect.andThen(follow(parts, input.terminal)),
      ),
    );
    // It follows its terminal while its call lasts, from how it is now.
    yield* SubscriptionRef.changes(terminal.state).pipe(
      Stream.runForEach(() => follow(parts, input.terminal)),
      Effect.forkScoped,
    );
    const decided = yield* Deferred.await(proposal.decided);
    // The call's input, as its card keeps it.
    const { agent: _agent, call: _call, ...asked } = input;
    return yield* answered(asked, proposal.id, terminal, decided, due);
  });

/** A new proposal among those waiting at its terminal, while there is room. */
const waiting = ({ all }: Parts, input: Asked) =>
  Effect.gen(function* () {
    const proposal: Proposal = {
      id: `p${randomBytes(6).toString("hex")}`,
      terminal: input.terminal,
      agent: input.agent,
      command: input.command,
      why: input.why,
      call: input.call,
      state: { state: "waiting" },
      decided: yield* Deferred.make<Decided, Refusal>(),
      scope: yield* Effect.scope,
    };
    const room = yield* Ref.modify(all, (was) =>
      was.filter((each) => each.terminal === input.terminal).length >= PROPOSALS_PER_TERMINAL
        ? [false, was]
        : [true, [...was, proposal]],
    );
    return room ? proposal : yield* new TooManyProposals();
  });

const run = (parts: Parts, id: string, command: string, at: Binding) =>
  Effect.gen(function* () {
    const problem = commandProblem(command);
    if (problem) return yield* new CommandRefused({ problem });
    // Taken from asking in one step: a second Run finds it gone.
    const taken = yield* Ref.modify(parts.all, (was) => taking(was, id, at));
    if ("refused" in taken) return yield* taken.refused;
    yield* show(parts);
    const { proposal, binding } = taken;
    const terminal = yield* parts.context.terminals.get(proposal.terminal);
    if (!terminal) {
      yield* Deferred.fail(proposal.decided, new NotRun({ why: "ended" }));
      return yield* new TerminalEnded();
    }
    // Sent for the proposal, not for this call: a window that goes away as
    // the person clicks Run leaves the agent its answer.
    const sending = yield* Effect.forkIn(
      dispatch(parts, proposal, terminal, binding, command),
      proposal.scope,
    );
    const sent = yield* Fiber.await(sending);
    // Its call went as it was sent: nobody is left to answer. Anything else
    // that stopped it is a fault, and the agent and the person both hear it
    // as one: the proposal goes with its call, and the next there is asked.
    if (Exit.isFailure(sent) && !Cause.hasInterruptsOnly(sent.cause)) {
      yield* Deferred.failCause(proposal.decided, sent.cause);
      return yield* Effect.failCause(sent.cause);
    }
    return proposal.terminal;
  });

export const makeProposals = (context: ProposalsContext): Effect.Effect<Proposals, never, Person> =>
  Effect.gen(function* () {
    const parts: Parts = {
      context,
      person: yield* Person,
      all: yield* Ref.make<readonly Proposal[]>([]),
      showing: yield* Semaphore.make(1),
    };
    return {
      waiting: (terminal) =>
        Effect.map(
          Ref.get(parts.all),
          (was) => was.filter((each) => each.terminal === terminal).length,
        ),
      propose: (input) => propose(parts, input),
      deny: (id, reason) =>
        Effect.gen(function* () {
          const proposal = (yield* Ref.get(parts.all)).find((each) => each.id === id);
          if (proposal && unanswered(proposal))
            yield* Deferred.succeed(proposal.decided, { kind: "denied", reason });
        }),
      run: (id, command, at) => run(parts, id, command, at),
    };
  });

type Taken =
  | { readonly refused: ProposalGone | NotAtPrompt | PromptMoved }
  | { readonly proposal: Proposal; readonly binding: Binding };

/** The proposal `id` taken to be run from the prompt `at`, which must be the
 * one it is asked at; or why it can't be. */
function taking(
  all: readonly Proposal[],
  id: string,
  at: Binding,
): readonly [Taken, readonly Proposal[]] {
  const found = all.find((each) => each.id === id);
  if (!found || !unanswered(found)) return [{ refused: new ProposalGone() }, all];
  if (found.state.state !== "asking") return [{ refused: new NotAtPrompt() }, all];
  const { binding } = found.state;
  if (!samePrompt(binding, at)) return [{ refused: new PromptMoved() }, all];
  const proposal: Proposal = { ...found, state: { state: "dispatching" } };
  return [{ proposal, binding }, all.map((each) => (each === found ? proposal : each))];
}

const reasoned = (reason: string | undefined) => (reason ? { reason } : {});

function viewOf(proposal: Proposal, state: State | undefined): ProposalView {
  const { id, terminal, agent, command, why, call } = proposal;
  const phase = state?.life.state === "live" ? state.life.shell.phase : undefined;
  const shown: ProposalView["state"] =
    proposal.state.state === "asking"
      ? {
          state: "asking",
          folder: proposal.state.binding.cwd,
          start: proposal.state.binding.start,
          generation: proposal.state.binding.generation,
          ...(proposal.state.notice ? { notice: proposal.state.notice } : {}),
        }
      : proposal.state.state === "waiting"
        ? { state: "waiting", ...(phase?.phase === "running" ? { for: phase.line } : {}) }
        : { state: "running" };
  return { id, terminal, agent, command, why, ...(call ? { call } : {}), state: shown };
}

/** The agent's answer for a run's outcome and what it printed, a long output
 * by its end, as it fits beside the call's `input` in its card. */
export function answerOf(
  input: ProposeInput,
  run: string,
  command: string,
  finish: Finish | "waiting",
  printed: Printed | undefined,
): ProposeAnswer {
  const answer = ({ output, note }: Excerpt): ProposeAnswer => {
    const ran = { run, command };
    // Reading is an allowed action of its own, which may be off; another
    // command there would wait for one that still runs.
    const instead =
      finish === "waiting"
        ? ""
        : " If reading is off, propose a command that prints only what you need.";
    const rest = note ? { note: `${note}${instead}` } : {};
    if (finish === "waiting") return { outcome: { kind: "running", ...ran, output, ...rest } };
    if (finish.kind === "unknown")
      return { outcome: { kind: "unknown", ...ran, ...(printed ? { output } : {}), ...rest } };
    // 130 is a shell's status for a command Ctrl+C stopped.
    return finish.exit === 130
      ? { outcome: { kind: "interrupted", ...ran, output, ...rest } }
      : { outcome: { kind: "ran", ...ran, exit: finish.exit, output, ...rest } };
  };
  const fits = cardFits(input);
  return answer(
    excerptOf(printed ?? { output: "", truncated: false }, {}, (part) => fits(answer(part))),
  );
}
