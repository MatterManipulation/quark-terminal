// The card under an agent's `propose` call in its conversation, drawn in
// Terminal's scope. While the proposal waits it is the same card as at the
// terminal's prompt, Terminal's own state, so answering either closes both;
// while its command runs it shows what it has printed so far, from the
// terminal's own screen; once answered it shows how the command came out.

import type { CardPropsOf } from "@matter/sdk/window";
import { useLive, useRead } from "@matter/sdk/window";
import { StatusDot, useWindowInSight, Working } from "@matter/ui";
import { useLayoutEffect, useRef } from "react";
import type { ProposalView, ProposeAnswer } from "../src/model.js";
import { terminalsService } from "../src/service.js";
import { Command, ProposalCard } from "./ProposalCard.js";
import type { views } from "./views.js";

/** The most of a command's output the card shows, from its end. */
const SHOWN_LINES = 40;

const tail = (output: string) => {
  const lines = output.split("\n");
  return lines.length > SHOWN_LINES ? lines.slice(-SHOWN_LINES).join("\n") : output;
};

export function ProposalCall({ input, result, call }: CardPropsOf<typeof views, "proposal">) {
  const view = useLive(terminalsService.view);
  const row = view.terminals.find((each) => each.id === input.terminal);
  const name = row?.name ?? "a terminal that's gone";
  // Its proposal, while Terminal still holds it: the one this call made.
  const live = call ? view.proposals.find((each) => each.call === call.id) : undefined;
  const answered = result?.outcome;

  if (!answered && live?.state.state === "running") return <Running proposal={live} name={name} />;
  if (!answered && live) {
    const rest = view.proposals.filter((each) => each.terminal === input.terminal && each !== live);
    return (
      <div className="terminal-call">
        <ProposalCard proposal={live} rest={rest} home={view.home} inCall={{ terminal: name }} />
      </div>
    );
  }
  if (!answered) return null;
  const outcome = shownOutcome(answered, name, input.command);

  return (
    <div className="terminal-call">
      <p className="terminal-call-outcome">
        {outcome.tone && <StatusDot tone={outcome.tone} size="sm" />}
        {outcome.line}
      </p>
      <Command text={outcome.command} />
      {outcome.output && <Output text={tail(outcome.output)} />}
    </div>
  );
}

/** Its command while it runs, and the last rows it has printed, read only
 * while the card is in sight. */
function Running({ proposal, name }: { proposal: ProposalView; name: string }) {
  const inSight = useWindowInSight();
  const read = useRead(
    terminalsService.tail,
    inSight ? { terminal: proposal.terminal, run: proposal.id } : undefined,
  );
  const tail = read.kind === "ready" ? read.value : read.kind === "idle" ? undefined : read.last;
  return (
    <div className="terminal-call">
      <p className="terminal-call-outcome">
        <Working label="Running" />
        Running in {name}
      </p>
      {/* As the shell runs it: the person may have edited it. */}
      <Command text={tail?.command ?? proposal.command} />
      {tail?.output && <Output text={tail.output} />}
    </div>
  );
}

/** What it printed, scrolled to its end: the rows it printed last, which
 * the card showed while it ran, stay in view as its answer replaces it. */
function Output({ text }: { text: string }) {
  const box = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    if (box.current && text) box.current.scrollTop = box.current.scrollHeight;
  }, [text]);
  return (
    <pre ref={box} className="terminal-call-output">
      {text}
    </pre>
  );
}

/** How a proposal came out, as its card says it. */
function shownOutcome(
  outcome: ProposeAnswer["outcome"],
  name: string,
  proposed: string,
): { tone?: "ok" | "danger" | "warn"; line: string; command: string; output: string } {
  switch (outcome.kind) {
    case "ran":
      return outcome.exit === 0
        ? { tone: "ok", line: `Ran in ${name}`, ...outcome }
        : { tone: "danger", line: `Failed (code ${outcome.exit}) in ${name}`, ...outcome };
    case "interrupted":
      return { tone: "warn", line: `Stopped in ${name}`, ...outcome };
    case "running":
      return { line: `Still running in ${name}`, ...outcome };
    case "unknown":
      return {
        tone: "warn",
        line: `Can't tell whether it ran in ${name}`,
        command: outcome.command,
        output: outcome.output ?? "",
      };
    case "denied":
      return {
        line: outcome.reason ? `You denied it: ${outcome.reason}` : "You denied it",
        command: proposed,
        output: "",
      };
  }
}
