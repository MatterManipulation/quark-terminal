// Terminal's window: the sidebar of every terminal, the tabs in view, and the
// terminals of the tab in front, split as the person arranged them.

import type { PlaceProps, QuarkClient } from "@matter/sdk/window";
import { useCommand, useLive } from "@matter/sdk/window";
import {
  ConfirmModal,
  ListState,
  ProblemNotice,
  SidebarLayout,
  TextField,
  useCompact,
  useInHand,
  WindowActions,
} from "@matter/ui";
import { useMemo, useState } from "react";
import { newView } from "../src/ids.js";
import { terminalsOf } from "../src/layout.js";
import type { TerminalRow, TerminalsView } from "../src/model.js";
import { commands, terminalsService } from "../src/service.js";
import type { Shown } from "./catch-up.js";
import { type KeptScreens, useKeptScreens } from "./kept-screens.js";
import { Pane } from "./Pane.js";
import {
  type Focus,
  useClose,
  useCreate,
  useFocus,
  useListOnceClosed,
  useRows,
} from "./place-hooks.js";
import { closingAsks } from "./rows.js";
import { Sidebar } from "./Sidebar.js";
import { SplitView } from "./SplitView.js";
import { Tabs } from "./Tabs.js";
import type { views } from "./views.js";

/** What the person does to a terminal from its pane or its tab. */
interface Actions {
  restart(id: string): void;
  split(direction: "right" | "down", from: string): void;
  rename(id: string): void;
  /** Keeps `name` for it. */
  named(id: string, name: string): void;
  close(row: TerminalRow): void;
  find(): void;
}

export function TerminalsPlace({ params, client }: PlaceProps<typeof views, "terminals">) {
  const view = useLive(terminalsService.view);
  const inHand = useInHand();
  const at = useFocus(view, params, inHand);
  const opening = useCreate(at, params, view.terminals.length, inHand);
  const closing = useClose(view, at, inHand);
  const rows = useRows(client);
  const { on, naming, named, findRequest } = useActions(view, rows, opening, closing);
  const shownIn = useMemo(newView, []);
  const kept = useKeptScreens(view.terminals, useCompact());
  const front = view.tabs[at.tabbed.active];
  const inFront = front ? terminalsOf(front) : [];
  const problem = opening.problem ?? closing.problem ?? rows.problem ?? at.tabbed.problem;
  const sidebar = (
    <Sidebar
      rows={view.terminals}
      proposals={view.proposals}
      home={view.home}
      focused={at.focused}
      inFront={inFront}
      onOpen={at.focus}
      onClose={closing.ask}
      onRestart={(id) => {
        at.focus(id);
        rows.restart(id);
      }}
      onClearEnded={rows.clearEnded}
      onRename={rows.rename}
      onCreate={() => opening.create()}
      problem={problem}
    />
  );
  return (
    <SidebarLayout sidebar={sidebar} width={220}>
      {!inHand && <NewActions create={opening.create} splits={at.focused !== undefined} />}
      <Stage {...{ view, shownIn, kept, client, at, findRequest, problem, on }} />
      {closing.asks && (
        <ConfirmClose row={closing.asks} onConfirm={closing.close} onCancel={closing.cancel} />
      )}
      {naming && (
        <RenameAsk row={naming} onRename={(name) => rows.rename(naming.id, name)} onClose={named} />
      )}
    </SidebarLayout>
  );
}

/** What the person does to a terminal from its pane or its tab, and what
 * that leaves the window showing: the terminal being named from its menu,
 * and each ask to find. */
function useActions(
  view: TerminalsView,
  rows: ReturnType<typeof useRows>,
  opening: ReturnType<typeof useCreate>,
  closing: ReturnType<typeof useClose>,
) {
  const [naming, setNaming] = useState<string>();
  const [findRequest, setFindRequest] = useState(0);
  const on: Actions = {
    restart: rows.restart,
    split: (direction, from) => void opening.create(direction, from),
    rename: setNaming,
    named: rows.rename,
    close: closing.ask,
    find: () => setFindRequest((count) => count + 1),
  };
  useCommand(commands.find, on.find);
  return {
    on,
    findRequest,
    naming: view.terminals.find((row) => row.id === naming),
    /** Named, or left as it was. */
    named: () => setNaming(undefined),
  };
}

/** The window's own buttons: a new terminal, or one split from the one in front. */
function NewActions(props: { create(split?: "right" | "down"): void; splits: boolean }) {
  const { create } = props;
  return (
    <WindowActions
      actions={[
        { label: "New terminal", icon: "add", onSelect: () => create() },
        {
          label: "Split right",
          icon: "splitVertical",
          onSelect: () => create("right"),
          disabled: !props.splits,
        },
        {
          label: "Split down",
          icon: "splitHorizontal",
          onSelect: () => create("down"),
          disabled: !props.splits,
        },
      ]}
    />
  );
}

interface StageProps {
  view: TerminalsView;
  /** This window, as its panes name themselves to Terminal. */
  shownIn: string;
  /** The screens of the panes it showed last. */
  kept: KeptScreens;
  client: QuarkClient;
  at: Focus;
  findRequest: number;
  problem: Shown | undefined;
  on: Actions;
}

/** In the hand, the terminal the person picked by itself, whatever it shares a
 * tab with at the desk. */
function OnePane(props: StageProps) {
  const { focused } = props.at;
  useListOnceClosed(props.view.terminals, focused);
  return (
    <div className="terminal-main">
      <ProblemNotice className="terminal-place-problem" problem={props.problem} />
      <div className="terminal-stage">
        {focused && <PaneOf key={focused} id={focused} {...props} />}
      </div>
    </div>
  );
}

/** The tabs, and the terminals of the one in front. */
function Stage(props: StageProps) {
  const inHand = useInHand();
  const { view, at, on } = props;
  const { tabs } = view;
  const { focused, tabbed } = at;
  const tab = tabs[tabbed.active];
  if (inHand) return <OnePane {...props} />;
  return (
    <div className="terminal-main">
      {tabs.length > 1 && (
        <Tabs
          tabs={tabs}
          rows={view.terminals}
          proposals={view.proposals}
          active={tabbed.active}
          focused={focused}
          onPick={(index) => {
            const ids = tabs[index] ? terminalsOf(tabs[index]) : [];
            const keep = focused && ids.includes(focused) ? focused : ids[0];
            if (keep) at.focus(keep);
          }}
          onClose={tabbed.hide}
          onMove={tabbed.move}
          onFind={on.find}
        />
      )}
      <ProblemNotice className="terminal-place-problem" problem={props.problem} />
      {tab ? (
        <div className="terminal-stage">
          <SplitView
            key={tabbed.active}
            layout={tab}
            onResize={tabbed.share}
            pane={(id) => <PaneOf key={id} id={id} {...props} />}
          />
        </div>
      ) : view.terminals.length > 0 ? (
        <ListState tone="muted">Pick a terminal in the sidebar, or open a new one.</ListState>
      ) : null}
    </div>
  );
}

/** One terminal of the tab in front, with what Terminal's window offers on it. */
function PaneOf(props: StageProps & { id: string }) {
  const { id, view, shownIn, kept, client, at, findRequest, on } = props;
  const row = view.terminals.find((each) => each.id === id);
  if (!row) return null;
  return (
    <Pane
      view={shownIn}
      kept={kept}
      row={row}
      proposals={view.proposals.filter((each) => each.terminal === id)}
      client={client}
      focused={id === at.focused}
      home={view.home}
      findRequest={findRequest}
      onFocus={() => at.focus(id)}
      onRestart={() => on.restart(id)}
      window={{
        onSplit: (direction) => on.split(direction, id),
        onRename: () => on.rename(id),
        rename: (name) => on.named(id, name),
        onClose: () => on.close(row),
      }}
    />
  );
}

/** A program still runs in the terminal being closed: the person says so first. */
function ConfirmClose(props: {
  row: TerminalRow;
  onConfirm(row: TerminalRow): void;
  onCancel(): void;
}) {
  const { row } = props;
  return (
    <ConfirmModal
      title={`Close ${row.name}?`}
      body={`${closingAsks(row)} is still running and will stop.`}
      destructive
      confirmLabel="Close terminal"
      onConfirm={() => props.onConfirm(row)}
      onCancel={props.onCancel}
    />
  );
}

/** A terminal's new name, asked from its menu: it shows wherever the sidebar
 * is, put away or not. */
export function RenameAsk(props: {
  row: TerminalRow;
  onRename(name: string): void;
  onClose(): void;
}) {
  const { row } = props;
  const [name, setName] = useState(row.name);
  const next = name.trim();
  const rename = () => {
    if (next && next !== row.name) props.onRename(next);
    props.onClose();
  };
  return (
    <ConfirmModal
      title={`Rename ${row.name}`}
      body={
        <TextField
          aria-label="Terminal name"
          data-modal-initial-focus=""
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          onFocus={(event) => event.target.select()}
          onKeyDown={(event) => {
            if (event.key === "Enter" && next) rename();
          }}
        />
      }
      confirmLabel="Rename"
      confirmDisabled={!next}
      onConfirm={rename}
      onCancel={props.onClose}
    />
  );
}
