// An agent's proposal at its terminal's prompt: who asks, why, and the exact
// command, any character that hides or changes what it reads drawn as its
// code. The person runs it, edits it first, or denies it; Run waits for the
// shell's prompt, and runs at the prompt and folder the card shows.

import { useCall } from "@matter/sdk/window";
import {
  Button,
  TextAreaField,
  TextField,
  useAsking,
  useEscapeToClose,
  useInHand,
} from "@matter/ui";
import { useEffect, useRef, useState } from "react";
import { commandProblem, deceptive, reveal } from "../src/dispatch.js";
import type { ProposalView } from "../src/model.js";
import { agentLabel, shortPath } from "../src/model.js";
import { terminalsService } from "../src/service.js";
import { Icon } from "./icons.js";
import { moreLine } from "./rows.js";

/** The command as the person reads it: each deceptive character as its code. */
export function Command({ text }: { text: string }) {
  // Each part keyed by where it starts in the command.
  let at = 0;
  return (
    <pre className="terminal-command">
      {reveal(text).map((part) => {
        const key = at;
        at += part.kind === "text" ? part.text.length : part.char.length;
        return part.kind === "text" ? (
          <span key={key}>{part.text}</span>
        ) : (
          <mark
            key={key}
            className={`terminal-revealed ${part.kind}`}
            title={
              part.kind === "bidi"
                ? "Changes the order text is shown in"
                : part.kind === "hidden"
                  ? "Invisible character"
                  : "Looks like an ordinary letter but isn't"
            }
          >
            {part.code}
          </mark>
        );
      })}
    </pre>
  );
}

type Mode =
  | { mode: "card" }
  | { mode: "editing"; text: string }
  | { mode: "denying"; reason: string };

interface CardProps {
  proposal: ProposalView;
  rest: readonly ProposalView[];
  home: string;
  /** Drawn under the agent's own call: its conversation names the agent and
   * Matter's frame opens the terminal, so the card is the proposal alone. */
  inCall?: { terminal: string };
  /** The person ran or denied it. */
  onAnswered?(): void;
}

/** What the person is doing with a proposal, and the calls that answer it. */
function useAnswer(proposal: ProposalView, onAnswered?: () => void) {
  const approve = useCall(terminalsService.approve);
  const deny = useCall(terminalsService.deny);
  const [mode, setMode] = useState<Mode>({ mode: "card" });
  const runButton = useRef<HTMLButtonElement>(null);
  // A new proposal shown starts fresh.
  useEffect(() => {
    setMode({ mode: "card" });
  }, [proposal.id]);
  const answered = (ran: { ok: boolean }) => {
    if (!ran.ok) return;
    setMode({ mode: "card" });
    onAnswered?.();
  };
  return {
    mode,
    setMode,
    runButton,
    sending: approve.busy || deny.busy,
    problem: approve.problem ?? deny.problem,
    /** Runs it as `command`, at the prompt and folder the card shows. */
    run: (command: string) => {
      if (proposal.state.state !== "asking") return;
      const { start, generation, folder: cwd } = proposal.state;
      void approve.run({ proposal: proposal.id, command, start, generation, cwd }).then(answered);
    },
    deny: (reason: string | undefined) =>
      void deny.run({ proposal: proposal.id, ...(reason ? { reason } : {}) }).then(answered),
    back: () => {
      setMode({ mode: "card" });
      runButton.current?.focus();
    },
  };
}
type Answer = ReturnType<typeof useAnswer>;

export function ProposalCard({ proposal, rest, home, inCall, onAnswered }: CardProps) {
  const answer = useAnswer(proposal, onAnswered);
  const { mode } = answer;
  const { state } = proposal;
  const editing = mode.mode === "editing" ? mode.text : undefined;
  // An edit that can't run says why as it's typed; an emptied one just can't.
  const editProblem = editing?.trim() ? commandProblem(editing) : undefined;
  const refused = editing !== undefined && (!editing.trim() || editProblem !== undefined);
  const canRun = state.state === "asking" && !answer.sending;
  const more = moreLine(rest);
  // It waits for the person's answer here: a page opened full size gives way to it.
  const [card, setCard] = useState<HTMLElement | null>(null);
  useAsking(card);
  // Back leaves an edit or a denial, as Cancel does, before it leaves the page.
  useEscapeToClose(answer.back, useInHand() && mode.mode !== "card", () => card);
  return (
    <section
      ref={setCard}
      className={`terminal-proposal${inCall ? " in-call" : ""}`}
      aria-label={`Proposal from ${agentLabel(proposal.agent)}`}
    >
      {!inCall && <Who agent={proposal.agent} />}
      <p className="terminal-proposal-why">{proposal.why}</p>
      <Asked
        command={proposal.command}
        editing={editing}
        problem={editProblem}
        onChange={(text) => answer.setMode({ mode: "editing", text })}
        onBack={answer.back}
        onEnter={() => {
          if (editing !== undefined && canRun && !refused) answer.run(editing);
        }}
      />
      {answer.problem && <p className="terminal-proposal-problem">{answer.problem.message}</p>}
      <footer className="terminal-proposal-foot">
        <span className="terminal-proposal-state" aria-live="polite">
          <StateLine state={state} editing={editing !== undefined} home={home} inCall={inCall} />
        </span>
        {state.state !== "running" &&
          (mode.mode === "denying" ? (
            <DenyForm reason={mode.reason} answer={answer} />
          ) : (
            <Actions proposal={proposal} answer={answer} canRun={canRun} refused={refused} />
          ))}
      </footer>
      {more && <p className="terminal-proposal-more">{more}</p>}
    </section>
  );
}

/** What the proposal runs: the command as proposed, or as the person edits
 * it, with what is wrong with the edit and any character that deceives. */
function Asked(props: {
  command: string;
  editing: string | undefined;
  problem: string | undefined;
  onChange(text: string): void;
  onBack(): void;
  onEnter(): void;
}) {
  const { command, editing } = props;
  const tricky = deceptive(reveal(editing ?? command));
  return (
    <>
      {editing === undefined ? (
        <section aria-label="Command">
          <Command text={command} />
        </section>
      ) : (
        <Editor
          text={editing}
          onChange={props.onChange}
          onBack={props.onBack}
          onEnter={props.onEnter}
        />
      )}
      {props.problem && <p className="terminal-proposal-problem">{props.problem}</p>}
      {editing !== undefined && tricky && (
        <section aria-label="Hidden characters">
          <Command text={editing} />
        </section>
      )}
      {tricky && (
        <p className="terminal-proposal-warn">
          <Icon name="warn" />
          This command has hidden or look-alike characters, shown here as codes.
        </p>
      )}
    </>
  );
}

function Who({ agent }: { agent: ProposalView["agent"] }) {
  return (
    <header className="terminal-proposal-who">
      <Icon name="agent" />
      <span className="terminal-proposal-asks">
        <strong>{agentLabel(agent)}</strong> wants to run
      </span>
    </header>
  );
}

/** The command being edited, the caret at its end as it opens. In the hand
 * Enter writes a line: a phone's keyboard has no Shift+Enter. */
function Editor(props: {
  text: string;
  onChange(text: string): void;
  onBack(): void;
  onEnter(): void;
}) {
  const inHand = useInHand();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.setSelectionRange(field.current.value.length, field.current.value.length);
  }, []);
  return (
    <TextAreaField
      ref={field}
      mono
      className="terminal-proposal-edit"
      aria-label="Command to run"
      value={props.text}
      onChange={(event) => props.onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          props.onBack();
        } else if (event.key === "Enter" && !event.shiftKey && !inHand) {
          // An input method's Enter takes its word; Safari says so by the code alone.
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          props.onEnter();
        }
      }}
    />
  );
}

/** Where the proposal stands: what it waits for, or where Run runs it. */
function StateLine(props: {
  state: ProposalView["state"];
  editing: boolean;
  home: string;
  inCall: CardProps["inCall"];
}) {
  const { state, inCall } = props;
  const inHand = useInHand();
  if (state.state === "running") return "Running";
  if (state.state === "waiting")
    return state.for ? (
      <>
        Waits for <code>{state.for}</code> to finish
      </>
    ) : (
      "Waits for the prompt"
    );
  if (state.notice === "line")
    return "Your prompt has something typed on it: clear the line, then run it.";
  if (props.editing && !inHand) return "Enter runs it, Escape goes back";
  const folder = shortPath(state.folder, props.home);
  // One line beside the buttons: a long folder is cut at its start, where
  // it says least, and shown whole on hover.
  return (
    <span className="terminal-proposal-where" title={folder}>
      Runs in{" "}
      <code>
        <bdi>{folder}</bdi>
      </code>
      {inCall && ` · ${inCall.terminal}`}
    </span>
  );
}

/** Denying, with a word for the agent if the person has one: in the hand the
 * keyboard comes only for that word, and Deny is a press away. */
function DenyForm({ reason, answer }: { reason: string; answer: Answer }) {
  const inHand = useInHand();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!inHand) field.current?.focus();
  }, [inHand]);
  return (
    <form
      className="terminal-proposal-deny"
      onSubmit={(event) => {
        event.preventDefault();
        answer.deny(reason.trim() || undefined);
      }}
    >
      <TextField
        ref={field}
        size="sm"
        aria-label="Tell the agent why (optional)"
        placeholder="Tell the agent why (optional)"
        value={reason}
        maxLength={1_000}
        onChange={(event) => answer.setMode({ mode: "denying", reason: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            answer.back();
          }
        }}
      />
      <Button type="submit" size="sm" variant="danger" disabled={answer.sending}>
        Deny
      </Button>
      {inHand && <Back answer={answer} />}
    </form>
  );
}

/** The way back to the card where no key says Escape. */
const Back = ({ answer }: { answer: Answer }) => (
  <Button size="sm" onClick={answer.back}>
    Cancel
  </Button>
);

function Actions(props: {
  proposal: ProposalView;
  answer: Answer;
  canRun: boolean;
  refused: boolean;
}) {
  const { proposal, answer, canRun } = props;
  const { mode } = answer;
  const command = mode.mode === "editing" ? mode.text : proposal.command;
  const inHand = useInHand();
  return (
    <div className="terminal-proposal-actions">
      {inHand && mode.mode === "editing" ? (
        <Back answer={answer} />
      ) : (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => answer.setMode({ mode: "denying", reason: "" })}
        >
          Deny…
        </Button>
      )}
      {mode.mode === "card" && (
        <Button
          size="sm"
          disabled={answer.sending}
          onClick={() => answer.setMode({ mode: "editing", text: proposal.command })}
        >
          Edit
        </Button>
      )}
      <Button
        ref={answer.runButton}
        size="sm"
        variant="primary"
        disabled={!canRun || props.refused}
        title={canRun ? undefined : "Available once the shell is back at its prompt"}
        onClick={() => answer.run(command)}
      >
        {command === proposal.command ? "Run" : "Run edited"}
      </Button>
    </div>
  );
}
