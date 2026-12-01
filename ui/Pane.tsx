// One terminal drawn in a pane: its screen fed from the backend while it is
// in view, the person's keys, its size, its commands' marks, links, paste and
// drop, its menu, find bar and the proposal waiting at its prompt.

import { Button, ProblemNotice } from "@matter/ui";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { TerminalRow } from "../src/model.js";
import { clearUnder } from "./card-top.js";
import type { Shown } from "./catch-up.js";
import { FindBar } from "./FindBar.js";
import { Floating, LinkTip, type Marked, ProposalAt } from "./pane-layers.js";
import { type Drawn, type PaneProps, type Tools, useDrawn, useTools } from "./pane-state.js";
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
  // Find opening takes the pane's top: a command's tools go.
  useEffect(() => {
    if (tools.finding) setMarked(undefined);
  }, [tools.finding]);
  const ended = isEnded(row);
  // Start again from here: the focus goes to the terminal once its shell
  // runs, where the button that had it was.
  const restarting = useRef(false);
  useEffect(() => {
    if (ended || !restarting.current) return;
    restarting.current = false;
    drawn.screen?.term.focus();
  }, [ended, drawn.screen]);
  return (
    <section
      ref={pane}
      className={`terminal-pane${focused ? " focused" : ""}${tools.drop.over ? " dropping" : ""}${drawn.away ? " away" : ""}`}
      aria-label={`Terminal ${row.name}`}
      onPointerDownCapture={() => {
        if (!focused) props.onFocus();
      }}
      {...tools.menu.target}
      {...tools.drop.handlers}
    >
      <Screen props={props} drawn={drawn} tools={tools} host={host} pane={pane} findBar={findBar} />
      {problemOf(drawn, row, tools.namingProblem) && (
        <div className="terminal-pane-problem">
          <ProblemNotice problem={problemOf(drawn, row, tools.namingProblem)} />
          {drawn.readAgain && (
            <Button size="xs" onClick={drawn.readAgain}>
              Read again
            </Button>
          )}
        </div>
      )}
      {ended && (
        <Ended
          row={row}
          onRestart={() => {
            restarting.current = true;
            props.onRestart();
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
          Fit to this window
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

/** An ended terminal says how it ended, or why it couldn't start, with the
 * way to start it again. */
function Ended({ row, onRestart }: { row: TerminalRow; onRestart(): void }) {
  const { status } = row;
  return (
    <div className="terminal-ended">
      {status.state === "failed" ? (
        <ProblemNotice problem={status.problem} />
      ) : (
        <span>{status.state === "ended" ? status.how : ""}</span>
      )}
      <Button size="sm" variant="primary" onClick={onRestart}>
        {status.state === "failed" ? "Try again" : "Start again"}
      </Button>
    </div>
  );
}
