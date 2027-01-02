// One terminal drawn in a pane: its screen fed from the backend while it is
// in view, the person's keys, its size, its commands' marks, links, paste and
// drop, its menu, find bar and the proposal waiting at its prompt.

import { Button, ProblemNotice, useInHand, WindowActions, WindowDock } from "@matter/ui";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { TerminalRow } from "../src/model.js";
import { clearUnder } from "./card-top.js";
import type { Shown } from "./catch-up.js";
import { FindBar } from "./FindBar.js";
import { HandKeys } from "./HandKeys.js";
import { HoldTools } from "./HoldTools.js";
import { useMarkFollowed } from "./pane-hooks.js";
import { Floating, LinkTip, type Marked, ProposalAt } from "./pane-layers.js";
import {
  type Drawn,
  ofClipboard,
  type PaneProps,
  type Tools,
  useDrawn,
  useTools,
} from "./pane-state.js";
import { isEnded } from "./rows.js";

const TOO_LARGE_TO_SHOW: Shown = {
  message: "This terminal's screen is too large to show here.",
  guidance: "It shows again when something new prints. Until then, typing here does nothing.",
};
const TOO_LARGE_TO_SAVE: Shown = {
  message: "This terminal's screen is too large to save for after Matter restarts.",
  guidance: "Choose Clear to save it again.",
};

export function Pane(props: PaneProps) {
  const { row, focused } = props;
  const pane = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const findBar = useRef<HTMLElement>(null);
  const [marked, setMarked] = useState<Marked>();
  const drawn = useDrawn(props, host, (block, mark) => {
    const box = pane.current?.getBoundingClientRect();
    const cell = (mark.parentElement ?? mark).getBoundingClientRect();
    if (!box) return;
    const row = cell.height / Number(mark.dataset.rows ?? 1);
    const top = cell.top - box.top;
    setMarked({
      block,
      at: {
        x: cell.right - box.left + 6,
        top,
        bottom: top + row * Number(mark.dataset.typed ?? 1),
      },
    });
  });
  const tools = useTools(props, drawn, host);
  const inHand = useInHand();
  const followed = inHand ? marked?.block.id : undefined;
  useMarkFollowed(drawn.screen, pane, followed, drawn.fed.owner, (to) =>
    setMarked((was) => was && to && { ...was, at: { ...was.at, ...to } }),
  );
  // Find opening takes the pane's top: a command's tools go.
  useEffect(() => {
    if (tools.finding) setMarked(undefined);
  }, [tools.finding]);
  const problem = problemOf(drawn, row, tools.namingProblem);
  const ended = isEnded(row);
  // Start again from here: the focus goes to the terminal once its shell
  // runs, where the button that had it was.
  const restarting = useRef(false);
  useEffect(() => {
    if (ended || !restarting.current) return;
    restarting.current = false;
    if (!inHand) drawn.screen?.term.focus();
  }, [ended, drawn.screen, inHand]);
  const restart = () => {
    restarting.current = true;
    props.onRestart();
  };
  return (
    <section
      ref={pane}
      className={`terminal-pane${focused ? " focused" : ""}${tools.drop.over ? " dropping" : ""}${drawn.away ? " away" : ""}`}
      aria-label={`Terminal ${row.name}`}
      onPointerDownCapture={() => {
        if (!focused) props.onFocus();
        // The desk may have taken its size meanwhile, as a proposal opens it
        // there: a finger on it takes it back.
        if (inHand && !drawn.fed.owner) drawn.claim();
      }}
      // In the hand a hold selects, and the menu is the head's.
      {...(!inHand && tools.menu.target)}
      {...tools.drop.handlers}
    >
      <Screen props={props} drawn={drawn} tools={tools} host={host} pane={pane} findBar={findBar} />
      {problem && (
        <div className={`terminal-pane-problem${ofClipboard(problem) ? " over" : ""}`}>
          <ProblemNotice problem={problem} />
          {drawn.readAgain && (
            <Button size="xs" onClick={drawn.readAgain}>
              Read again
            </Button>
          )}
        </div>
      )}
      {ended && <Ended row={row} onRestart={inHand && props.window ? undefined : restart} />}
      {inHand && props.window && (
        <InHand row={row} drawn={drawn} tools={tools} onRestart={restart} />
      )}
      {drawn.held && drawn.screen && (
        <HoldTools
          at={drawn.held}
          pane={pane}
          screen={drawn.screen}
          onCopy={tools.copy}
          onPaste={tools.onPaste}
          onClose={() => {
            drawn.setHeld(undefined);
            tools.clipboardSaid();
          }}
        />
      )}
      <Floating
        terminal={row.id}
        tools={tools}
        marked={marked}
        clear={tools.finding ? clearUnder(findBar.current) : 8}
        canRerun={!ended && row.status.state === "prompt"}
        onUnmark={() => setMarked(undefined)}
      />
    </section>
  );
}

/** What Terminal's window has of a terminal in the hand: Find and the rest in
 * the page's head, and in its bar the keys, or the way to start it again.
 * While Find is open both are its own. */
function InHand(props: { row: TerminalRow; drawn: Drawn; tools: Tools; onRestart(): void }) {
  const { drawn, tools } = props;
  if (tools.finding) return null;
  return (
    <>
      <WindowActions
        actions={[{ label: "Find", icon: "search", onSelect: () => tools.setFinding(true) }]}
        more={tools.handGroups}
      />
      {isEnded(props.row) ? (
        <WindowDock
          label="Terminal"
          lead={{ label: againOf(props.row), icon: "restart", onSelect: props.onRestart }}
        />
      ) : (
        <HandKeys screen={drawn.screen} ctrl={drawn.ctrl} />
      )}
    </>
  );
}

/** What the pane says is wrong: its own problem first, then what its
 * terminal says of its screen. */
const problemOf = (drawn: Drawn, row: TerminalRow, naming?: Shown): Shown | undefined =>
  drawn.problem ??
  naming ??
  (drawn.fed.unavailable ? TOO_LARGE_TO_SHOW : row.screenTooLarge ? TOO_LARGE_TO_SAVE : undefined);

/** The terminal's screen, fed while the person can see it, and what sits on
 * it: the way to size it here, the find bar, a proposal, a link's tip. */
function Screen(at: {
  props: PaneProps;
  drawn: Drawn;
  tools: Tools;
  host: RefObject<HTMLDivElement | null>;
  pane: RefObject<HTMLDivElement | null>;
  findBar: RefObject<HTMLElement | null>;
}) {
  const { props, drawn, tools, host, findBar } = at;
  const { screen, look } = drawn;
  const inHand = useInHand();
  const finding = tools.finding && screen !== undefined;
  return (
    <div className="terminal-screen" style={{ background: look.ground }}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: xterm owns this interactive surface and its hidden input. */}
      <div
        ref={host}
        className="terminal-xterm"
        onContextMenu={(event) => {
          // xterm's hidden textarea is the terminal, not a text field's own menu.
          if (event.target instanceof HTMLTextAreaElement) {
            event.preventDefault();
            tools.menu.target.onContextMenu({
              ...event,
              target: event.currentTarget,
              preventDefault: () => event.preventDefault(),
            });
          }
        }}
        onKeyDownCapture={(event) => {
          const opens = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
          if (!opens || !(event.target instanceof HTMLTextAreaElement)) return;
          // A pane fills its window: placing the menu under that box leaves no
          // room. Its cursor row anchors the menu beside the text. The row
          // stays when xterm redraws its cursor on blur; the cursor span does not.
          const at =
            event.currentTarget.querySelector(".xterm-cursor")?.closest(".xterm-rows > div") ??
            event.currentTarget.querySelector(".xterm-rows > div");
          tools.menu.target.onKeyDown({
            ...event,
            target: at ?? event.currentTarget,
            preventDefault: () => event.preventDefault(),
          });
          event.stopPropagation();
        }}
      />
      {!drawn.fed.owner && (
        <button
          type="button"
          className="terminal-elsewhere"
          onClick={() => {
            props.onFocus();
            drawn.claim();
          }}
        >
          {inHand ? "Fit to this screen" : "Fit to this window"}
        </button>
      )}
      {finding && screen && (
        <FindBar
          search={screen.search}
          colors={look.matches}
          box={findBar}
          onClose={() => {
            tools.setFinding(false);
            tools.focus();
          }}
        />
      )}
      <ProposalAt
        screen={screen}
        host={host}
        proposals={props.proposals}
        home={props.home}
        over={{ box: findBar, open: finding }}
        onAnswered={tools.focus}
      />
      <LinkTip screen={screen} pane={at.pane} client={props.client} cwd={() => props.row.cwd} />
    </div>
  );
}

const againOf = (row: TerminalRow) => (row.status.state === "failed" ? "Try again" : "Start again");

/** An ended terminal says how it ended, or why it couldn't start, with the
 * way to start it again, but where the bar has it. */
function Ended({ row, onRestart }: { row: TerminalRow; onRestart: (() => void) | undefined }) {
  const { status } = row;
  return (
    <div className="terminal-ended">
      {status.state === "failed" ? (
        <ProblemNotice problem={status.problem} />
      ) : (
        <span>{status.state === "ended" ? status.how : ""}</span>
      )}
      {onRestart && (
        <Button size="sm" variant="primary" onClick={onRestart}>
          {againOf(row)}
        </Button>
      )}
    </div>
  );
}
