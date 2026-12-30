// Every terminal, running ones first, one line each: its name (renamed in
// place, by hand or by the agent, from a double-click or its right-click
// menu), the program running in it, and a mark when it needs the person.
// Where it is shows on hover. With Terminal on more than one computer, each
// computer's terminals are a block under its name, in the kit's order, as
// last read and quiet while that computer is away: they open, and take no act.
// In the hand it is a page: each terminal with its folder and what runs there
// or waits for the person, and under them the last rows of its screen; its
// acts in the menu a hold opens, and the search and New terminal in the bar.

import { OnEach, useCall, useEverywhere, useNavigate, useUnreached } from "@matter/sdk/window";
import {
  ActionMenu,
  Button,
  ListState,
  ProblemNotice,
  SearchField,
  StatusDot,
  Tooltip,
  useActionMenu,
  useInHand,
  useRename,
  useSidebar,
  WindowDock,
} from "@matter/ui";
import { type ReactNode, useRef, useState } from "react";
import type { ProposalView, TerminalRow, TerminalsView } from "../src/model.js";
import { terminalsService } from "../src/service.js";
import type { Shown } from "./catch-up.js";
import { again, handActs } from "./hand-acts.js";
import { Icon } from "./icons.js";
import { RowScreen, RowScreens } from "./RowScreen.js";
import { isEnded, lineOf, markOf, ordered, programOf, subtitle } from "./rows.js";
import type { views } from "./views.js";

/** What the person does to a terminal of the window's own computer from its row. */
interface Acts {
  close(row: TerminalRow): void;
  restart(id: string): void;
  rename(id: string, name: string): void;
  clearEnded(): void;
}

const NONE: readonly string[] = [];
const bare = (lists: ReactNode) => lists;

export function Sidebar({
  rows,
  proposals,
  home,
  symbols,
  focused,
  inFront,
  onOpen,
  onClose,
  onRestart,
  onClearEnded,
  onRename,
  onCreate,
  problem,
}: {
  rows: readonly TerminalRow[];
  proposals: readonly ProposalView[];
  home: string;
  /** Where the page finds Terminal's symbols font, for the hand's small screens. */
  symbols?: string;
  focused: string | undefined;
  /** The terminals of the tab in front, drawn in the window now. */
  inFront: readonly string[];
  onOpen(id: string): void;
  onClose(row: TerminalRow): void;
  onRestart(id: string): void;
  onClearEnded(): void;
  onRename(id: string, name: string): void;
  /** Answers whether it opened one. */
  onCreate(): Promise<boolean> | undefined;
  /** What went wrong, said here in the hand, where the page beside is unseen. */
  problem?: Shown | undefined;
}) {
  const inHand = useInHand();
  // A pick puts a terminal in front: a drawer the sidebar lies in on a
  // narrow window closes on it.
  const { picked } = useSidebar();
  const pick = (then: () => void) => () => {
    then();
    picked();
  };
  // In the hand the new terminal's page comes once it is that terminal's.
  const create = inHand
    ? () => void onCreate()?.then((made) => made && picked())
    : pick(() => void onCreate());
  const [query, setQuery] = useState("");
  const everywhere = useEverywhere(terminalsService.view);
  const unreached = useUnreached();
  const isAway = ({ on }: { on: string }) => unreached.some((each) => each.on === on);
  const others = everywhere.filter((each) => !each.own);
  const searchable =
    rows.length > 0 ||
    others.some((each) => each.read.state === "ready" && each.read.value.terminals.length > 0);
  const own = (away: boolean, wrap: (lists: ReactNode) => ReactNode) => (
    <Terminals
      rows={rows}
      proposals={proposals}
      home={home}
      query={query}
      away={away}
      focused={focused}
      inFront={inFront}
      open={(id) => pick(() => onOpen(id))()}
      acts={{
        close: onClose,
        restart: (id) => pick(() => onRestart(id))(),
        rename: onRename,
        clearEnded: onClearEnded,
      }}
      onCreate={create}
      wrap={wrap}
    />
  );

  // Escape empties it first, as the kit's search does.
  const search = searchable && (
    <SearchField
      variant="quiet"
      className="terminal-search"
      label="Search terminals"
      value={query}
      onValue={setQuery}
    />
  );

  const page = (
    <nav className="terminal-sidebar" aria-label="Terminals">
      {inHand ? (
        <>
          <WindowDock
            label="Terminals"
            lead={{ label: "New terminal", icon: "add", onSelect: create }}
          >
            {search}
          </WindowDock>
          <ProblemNotice className="terminal-place-problem" problem={problem} />
        </>
      ) : (
        search
      )}
      {others.length === 0 ? (
        own(false, (lists) => <div className="terminal-rows-scroll">{lists}</div>)
      ) : (
        <div className="terminal-rows-scroll">
          <OnEach
            of={everywhere}
            beside={(computer) =>
              !isAway(computer) && <NewOn name={computer.name} {...(computer.own && { create })} />
            }
          >
            {(computer) =>
              computer.own ? (
                own(isAway(computer), bare)
              ) : (
                <Elsewhere
                  view={computer.value as TerminalsView}
                  query={query}
                  away={isAway(computer)}
                  picked={picked}
                />
              )
            }
          </OnEach>
        </div>
      )}
    </nav>
  );
  return inHand ? <RowScreens symbols={symbols}>{page}</RowScreens> : page;
}

/** A computer's heading's New terminal, on it: the window's own computer's is
 * the window's (`create`); another's opens there asking for one, as Matter's
 * palette does. */
function NewOn({ name, create }: { name: string; create?: () => void }) {
  const navigate = useNavigate<typeof views>();
  const { picked } = useSidebar();
  const there = () => {
    navigate("terminals", { new: true });
    picked();
  };
  return (
    <Tooltip label={`New terminal on ${name}`}>
      <Button
        size="xs"
        variant="ghost"
        icon={<Icon name="plus" size={14} />}
        onClick={create ?? there}
      />
    </Tooltip>
  );
}

/** Another computer's terminals: a press opens one there, through the kit,
 * which brings that computer's Terminal window forward or takes this one
 * there. What else is done to them is done there. */
function Elsewhere(props: { view: TerminalsView; query: string; away: boolean; picked(): void }) {
  const { view } = props;
  const navigate = useNavigate<typeof views>();
  return (
    <Terminals
      rows={view.terminals}
      proposals={view.proposals}
      home={view.home}
      query={props.query}
      away={props.away}
      focused={undefined}
      inFront={NONE}
      open={(terminal) => {
        navigate("terminals", { terminal });
        props.picked();
      }}
      wrap={bare}
    />
  );
}

/** One computer's terminals, running ones first and the ended folded away;
 * `acts` and `onCreate` only for the window's own. */
function Terminals({
  rows,
  proposals,
  home,
  query,
  away,
  focused,
  inFront,
  open,
  acts,
  onCreate,
  wrap,
}: {
  rows: readonly TerminalRow[];
  proposals: readonly ProposalView[];
  home: string;
  query: string;
  /** Its computer isn't reached: these are its last read, quiet and taking no
   * act, and a search doesn't look among them. */
  away: boolean;
  focused: string | undefined;
  inFront: readonly string[];
  open(id: string): void;
  acts?: Acts;
  onCreate?: () => void;
  /** What holds the lists: the scroll, unless it holds every computer's. */
  wrap(lists: ReactNode): ReactNode;
}) {
  // Ended terminals fold away, unless a search looks among them or one in
  // front is there, until the person folds or unfolds them.
  const [openEnded, setOpenEnded] = useState<boolean>();
  const inHand = useInHand();
  const shown = ordered(rows, query);
  const live = shown.filter((row) => !isEnded(row));
  const ended = shown.filter(isEnded);
  const showEnded =
    query.trim() !== "" || (openEnded ?? ended.some((row) => inFront.includes(row.id)));
  const item = (row: TerminalRow) => (
    <li key={row.id}>
      <Row
        row={row}
        home={home}
        mark={markOf(row, proposals)}
        waiting={proposals.filter((each) => each.terminal === row.id)}
        current={row.id === focused}
        shown={row.id !== focused && inFront.includes(row.id)}
        onOpen={() => open(row.id)}
        away={away}
        {...(acts && {
          acts: {
            onClose: () => acts.close(row),
            onRestart: () => acts.restart(row.id),
            onRename: (name: string) => acts.rename(row.id, name),
          },
        })}
      />
    </li>
  );

  if (away && (rows.length === 0 || query.trim())) return null;
  if (rows.length === 0)
    return !onCreate ? (
      <ListState tone="muted" className="terminal-none">
        No terminals.
      </ListState>
    ) : inHand ? (
      <ListState className="terminal-none">Terminals you open are listed here.</ListState>
    ) : (
      <ListState>
        <Button size="sm" onClick={onCreate}>
          New terminal
        </Button>
      </ListState>
    );
  if (shown.length === 0)
    return (
      <ListState tone="muted" className="terminal-none">
        No terminal matches “{query.trim()}”.
      </ListState>
    );
  return wrap(
    <>
      {live.length > 0 && (
        <ul className="terminal-rows" data-away={away || undefined}>
          {live.map(item)}
        </ul>
      )}
      {ended.length > 0 && (
        <section
          className="terminal-ended-group"
          aria-label="Ended terminals"
          data-away={away || undefined}
        >
          <div className="terminal-ended-head">
            <Button
              size="xs"
              variant="ghost"
              className="terminal-ended-toggle"
              icon={<Icon name={showEnded ? "down" : "right"} size={14} />}
              aria-expanded={showEnded}
              onClick={() => setOpenEnded(!showEnded)}
            >
              Ended <span className="terminal-ended-count">{ended.length}</span>
            </Button>
            {showEnded && acts && !away && (
              <Tooltip label="Remove ended terminals">
                <Button
                  size="xs"
                  variant="ghost"
                  icon={<Icon name="trash" size={14} />}
                  onClick={acts.clearEnded}
                />
              </Tooltip>
            )}
          </div>
          {showEnded && <ul className="terminal-rows">{ended.map(item)}</ul>}
        </section>
      )}
    </>,
  );
}

function Row({
  row,
  home,
  mark,
  waiting,
  current,
  shown,
  away,
  onOpen,
  acts: given,
}: {
  row: TerminalRow;
  home: string;
  mark: ReturnType<typeof markOf>;
  /** The proposals that wait there. */
  waiting: readonly ProposalView[];
  current: boolean;
  /** Beside the current one in a split. */
  shown: boolean;
  /** Its computer isn't reached: it opens, and its acts aren't offered. */
  away: boolean;
  onOpen(): void;
  /** Its close, Start again and naming: the window's own computer's terminal alone. */
  acts?: { onClose(): void; onRestart(): void; onRename(name: string): void };
}) {
  const acts = away ? undefined : given;
  const inHand = useInHand();
  const opener = useRef<HTMLButtonElement>(null);
  const naming = useCall(terminalsService.nameTerminal, { latest: true });
  const renaming = useRename({
    name: row.name,
    label: "Terminal name",
    focusBack: opener,
    // A name being typed as its computer goes away is still sent, and fails there.
    rename: (name) => given?.onRename(name),
    nameByAgent: () => naming.run({ id: row.id }),
  });
  const [byHand, byAgent] = renaming.entries;
  const menu = useActionMenu({ disabled: renaming.editing || !acts });

  const ended = isEnded(row);
  const job = row.status.state === "running" ? programOf(row.status.command) : undefined;
  const waits =
    waiting.length === 1 ? "A command waits for you" : `${waiting.length} commands wait for you`;

  return (
    <>
      <div
        {...menu.target}
        data-menu={menu.open || undefined}
        className={`terminal-row${current ? " current" : ""}${shown ? " shown" : ""}${ended ? " ended" : ""}`}
      >
        {renaming.field ?? (
          <button
            ref={opener}
            type="button"
            className="terminal-row-open"
            aria-current={current ? "page" : undefined}
            title={`${row.name}\n${subtitle(row, home)}`}
            onClick={onOpen}
            onDoubleClick={acts && byHand.onSelect}
          >
            {!inHand && (
              <span className="terminal-row-glyph" data-state={row.status.state}>
                <Icon name="terminal" />
              </span>
            )}
            <span
              className={`terminal-row-name${renaming.naming ? " matter-naming" : ""}`}
              aria-busy={renaming.naming || undefined}
            >
              {row.name}
            </span>
            {inHand && (
              <span className="terminal-row-line" data-mark={mark}>
                {lineOf(row, waiting, home)}
              </span>
            )}
            {job && !mark && !inHand && <span className="terminal-row-job">{job}</span>}
            {mark === "proposal" && (
              <span className="terminal-needs-you" role="img" aria-label={waits} title={waits} />
            )}
            {mark === "failed" && (
              <StatusDot tone="danger" size="sm" title="Its last command failed" />
            )}
            {mark === "unseen" && (
              <span className="terminal-row-unseen" title="Finished while you were away" />
            )}
            {inHand && !ended && <RowScreen id={row.id} away={away} row={opener} />}
          </button>
        )}
        {acts && !inHand && !renaming.editing && ended && (
          <Tooltip label="Start again">
            <Button
              size="xs"
              variant="ghost"
              className="terminal-row-restart"
              icon={<Icon name="restart" size={14} />}
              aria-label={`Start ${row.name} again`}
              onClick={acts.onRestart}
            />
          </Tooltip>
        )}
        {acts && !inHand && !renaming.editing && (
          <Tooltip label={ended ? "Remove from the list" : "Close"}>
            <Button
              size="xs"
              variant="ghost"
              className="terminal-row-close"
              icon={<Icon name="close" size={14} />}
              aria-label={ended ? `Remove ${row.name}` : `Close ${row.name}`}
              onClick={acts.onClose}
            />
          </Tooltip>
        )}
      </div>
      <ProblemNotice className="terminal-row-problem" problem={renaming.problem} />
      {acts && (
        <ActionMenu
          menu={menu}
          label={`Options for ${row.name}`}
          name={row.name}
          detail={subtitle(row, home)}
          groups={
            inHand
              ? [
                  ...(ended ? [again(acts.onRestart)] : []),
                  ...handActs({ onRename: byHand.onSelect, byAgent, ended, onClose: acts.onClose }),
                ]
              : [[{ ...byHand, label: "Rename terminal…" }, byAgent]]
          }
        />
      )}
    </>
  );
}
