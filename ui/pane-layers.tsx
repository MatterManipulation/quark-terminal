// What floats over a pane's screen: the proposal waiting at its prompt, the
// tip of the link under the pointer, its menu, a command's tools, and the
// lines a paste is about to enter.

import type { QuarkClient } from "@matter/sdk/window";
import { ActionMenu, ConfirmModal, useInHand } from "@matter/ui";
import { type RefObject, useRef } from "react";
import type { BlockInfo, ProposalView } from "../src/model.js";
import { type CommandAt, MarkTools } from "./MarkTools.js";
import { ProposalCard } from "./ProposalCard.js";
import { useCardTop, useLinks } from "./pane-hooks.js";
import type { PaneScreen } from "./pane-screen.js";
import type { Tools } from "./pane-state.js";

export const MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

/** A command's mark the person reached, and where its command is. */
export interface Marked {
  block: BlockInfo;
  at: CommandAt;
}

/** The first proposal waiting, in line with the prompt; none while its
 * command runs, which prints where the card would float (the card under the
 * agent's call says it runs, with what it prints last). */
export function ProposalAt(props: {
  screen: PaneScreen | undefined;
  host: RefObject<HTMLDivElement | null>;
  proposals: readonly ProposalView[];
  home: string;
  /** What floats at the pane's top, which the card is placed below while open. */
  over: { readonly box: RefObject<HTMLElement | null>; readonly open: boolean };
  onAnswered(): void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const [first, ...rest] = props.proposals;
  const asking = first?.state.state === "running" ? undefined : first;
  const inHand = useInHand();
  const top = useCardTop(props.screen, props.host, card, asking !== undefined, props.over, inHand);
  if (!asking) return null;
  return (
    <div
      ref={card}
      className="terminal-proposal-at"
      style={{
        top: inHand ? undefined : (top ?? 0),
        visibility: top === undefined ? "hidden" : "visible",
      }}
    >
      <ProposalCard
        key={asking.id}
        proposal={asking}
        rest={rest}
        home={props.home}
        onAnswered={props.onAnswered}
      />
    </div>
  );
}

/** What the link under the pointer opens. */
export function LinkTip(props: {
  screen: PaneScreen | undefined;
  pane: RefObject<HTMLElement | null>;
  client: QuarkClient;
  cwd(): string;
}) {
  const { client, cwd } = props;
  const link = useLinks(props.screen, props.pane, { mac: MAC, client, cwd });
  if (!link) return null;
  return (
    <div className="terminal-link-tip" style={{ left: link.x + 12, top: link.y + 16 }}>
      {link.text}
    </div>
  );
}

/** The pane's menu, a pressed mark's tools, and a paste waiting for a yes. */
export function Floating(props: {
  terminal: string;
  tools: Tools;
  marked: Marked | undefined;
  /** The bottom of what floats at the pane's top, which the tools stay below. */
  clear: number;
  canRerun: boolean;
  onUnmark(): void;
}) {
  const { tools, marked } = props;
  const { paste } = tools;
  return (
    <>
      <ActionMenu menu={tools.menu} label="Terminal" groups={tools.groups} />
      {marked && (
        <MarkTools
          terminal={props.terminal}
          block={marked.block}
          at={marked.at}
          clear={props.clear}
          canRerun={props.canRerun}
          onRerun={tools.focus}
          onClose={props.onUnmark}
        />
      )}
      {paste.asking !== undefined && (
        <PasteAsk
          text={paste.asking}
          onAnswer={(yes) => {
            paste.answer(yes);
            tools.focus();
          }}
        />
      )}
    </>
  );
}

/** Several lines about to go into the shell's prompt, shown first. */
function PasteAsk({ text, onAnswer }: { text: string; onAnswer(paste: boolean): void }) {
  const lines = text.replace(/\s+$/, "");
  const count = lines.split(/\r?\n/).length;
  return (
    <ConfirmModal
      title={`Paste ${count} ${count === 1 ? "line" : "lines"}?`}
      body={<pre className="terminal-paste-preview">{lines}</pre>}
      confirmLabel="Paste"
      onConfirm={() => onAnswer(true)}
      onCancel={() => onAnswer(false)}
    />
  );
}
