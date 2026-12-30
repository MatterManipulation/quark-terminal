// What Terminal's window keeps going around its panes: which terminal it is
// at, the tabs' changes, terminals opened and closed, and the one a window
// starts as it arrives.

import type { QuarkClient } from "@matter/sdk/window";
import { useCall, useCommand, useNavigate, useWindowName } from "@matter/sdk/window";
import { useSidebar } from "@matter/ui";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { afterClosing, type Layout, tabOf, terminalsOf } from "../src/layout.js";
import type { TerminalRow, TerminalsView } from "../src/model.js";
import { commands, terminalsService } from "../src/service.js";
import { useLane } from "./lane.js";
import { closingAsks, startsOnArrival } from "./rows.js";
import { useStartAgain } from "./start-again.js";
import type { views } from "./views.js";

type Params = { new?: true; terminal?: string };

/** Which terminal the window is at: the one its place names, else the first
 * of the first tab; and the way to another, on the window's own computer. In
 * the hand one its place names that isn't there is none: another in its stead
 * would take the phone's size. */
export function useFocus(view: TerminalsView, params: Params, inHand = false) {
  const navigate = useNavigate<typeof views>();
  const { terminals: rows, tabs } = view;
  const known = rows.some((row) => row.id === params.terminal);
  const first = inHand && params.terminal ? undefined : firstOf(tabs[0]);
  const focused = known ? params.terminal : first;
  const go = (terminal: string | undefined) => navigate("terminals", terminal ? { terminal } : {});
  const focus = (id: string) => {
    if (id !== params.terminal) go(id);
  };
  const tabbed = useTabs(tabs, focused, go, inHand);
  useWindowName(rows.find((row) => row.id === focused)?.name ?? "Terminal");
  return { focused, go, focus, tabbed };
}
export type Focus = ReturnType<typeof useFocus>;

/** New terminals, beside the one in front: in a tab of their own or split
 * from it, as the window's commands ask, and one as the window arrives. */
export function useCreate(at: Focus, params: Params, terminals: number, inHand = false) {
  const creating = useCall(terminalsService.create);
  const create = async (split?: "right" | "down", from = at.focused) => {
    const made = await creating.run({
      ...(from ? { from } : {}),
      ...(split && from ? { split } : {}),
    });
    if (made.ok) at.go(made.value.id);
    return made.ok;
  };
  useCommand(commands.splitRight, () => void create("right"));
  useCommand(commands.splitDown, () => void create("down"));
  useArrival(params, terminals, at.go, () => void create(), inHand);
  return { create, problem: creating.problem };
}

/** In the hand, returns to the list once the terminal that shows is closed,
 * here or anywhere else. Called inside the window's `SidebarLayout`. */
export function useListOnceClosed(rows: readonly TerminalRow[], focused: string | undefined) {
  const { showList } = useSidebar();
  const shown = useRef(focused);
  const look = useEffectEvent(() => {
    const closed = shown.current && !rows.some((row) => row.id === shown.current);
    shown.current = focused;
    if (closed) showList();
  });
  useLayoutEffect(() => look(), [rows, focused]);
}

/** Closing a terminal: asked first while a program runs in it; the window
 * then goes to the one beside it, in the hand to the list
 * (`useListOnceClosed`). */
export function useClose(view: TerminalsView, at: Focus, inHand = false) {
  const closing = useCall(terminalsService.close);
  // Rows closed one after another each take their turn.
  const closeIt = useLane(closing.run);
  const [asks, setAsks] = useState<TerminalRow>();
  const close = async (row: TerminalRow) => {
    setAsks(undefined);
    const closed = await closeIt({ id: row.id });
    if (!closed.ok || inHand || row.id !== at.focused) return;
    at.go(afterClosing(view.tabs, row.id) ?? view.terminals.find((each) => each.id !== row.id)?.id);
  };
  return {
    /** The terminal the person is asked about, a program still running in it. */
    asks,
    cancel: () => setAsks(undefined),
    close,
    ask: (row: TerminalRow) => (closingAsks(row) ? setAsks(row) : void close(row)),
    problem: closing.problem,
  };
}

/** What the person does to terminals from the sidebar: start one again,
 * rename it, clear the ended. */
export function useRows(client: QuarkClient) {
  const clearing = useCall(terminalsService.clearEnded);
  const renaming = useCall(terminalsService.rename);
  // Rows renamed one after another each take their turn.
  const rename = useLane(renaming.run);
  const again = useStartAgain(client);
  return {
    restart: (id: string) => void again.startAgain(id),
    rename: (id: string, name: string) => void rename({ id, name }),
    clearEnded: () => void clearing.run(),
    problem: clearing.problem ?? renaming.problem ?? again.problem,
  };
}

/** The first terminal a tab shows. */
const firstOf = (tab: Layout | undefined) => (tab ? terminalsOf(tab)[0] : undefined);

/** The person's changes to the tabs, each sent as the change it is, named by
 * the terminals it is about, one after another: two made quickly never undo
 * each other. */
function useTabs(
  tabs: readonly Layout[],
  focused: string | undefined,
  go: (terminal: string | undefined) => void,
  inHand: boolean,
) {
  const arranging = useCall(terminalsService.arrange);
  const arrange = useLane(arranging.run);
  const active = focused ? tabOf(tabs, focused) : -1;

  // A terminal brought forward that no tab shows gets one; in the hand there
  // are no tabs, and the desk's stay as they are.
  const hidden = !inHand && focused !== undefined && active < 0;
  const show = useEffectEvent(() => {
    if (focused) void arrange({ change: { kind: "show", terminal: focused } });
  });
  useEffect(() => {
    if (hidden) show();
  }, [hidden, focused]);

  return {
    active,
    problem: arranging.problem,
    /** Hides a tab; its terminals keep running in the sidebar. */
    hide: (index: number) => {
      const ids = tabs[index] ? terminalsOf(tabs[index]) : [];
      if (!ids[0]) return;
      void arrange({ change: { kind: "hide", tab: ids[0] } });
      if (focused && ids.includes(focused)) go(firstOf(tabs[index + 1] ?? tabs[index - 1]));
    },
    move: (from: number, to: number) => {
      const tab = firstOf(tabs[from]);
      const onto = firstOf(tabs[to]);
      if (tab && onto) void arrange({ change: { kind: "move", tab, onto } });
    },
    /** New shares for the split at `path` of the tab in front. */
    share: (path: readonly number[], shares: readonly number[]) => {
      if (focused) void arrange({ change: { kind: "share", tab: focused, path, shares } });
    },
  };
}

/** Asked for a new terminal (`new`, as Matter's palette asks), or opened
 * with none at all: one, once. The window then shows it, its place without
 * `new`, so it never starts again. In the hand it opens at its list, which
 * starts none unasked. */
function useArrival(
  params: Params,
  terminals: number,
  go: (terminal: string | undefined) => void,
  create: () => void,
  inHand: boolean,
): void {
  const arrived = useRef(false);
  const asked = params.new === true;
  const arrive = useEffectEvent(() => {
    if (arrived.current && !asked) return;
    arrived.current = true;
    if (!startsOnArrival(params, terminals) || (inHand && !asked)) return;
    if (asked) go(params.terminal);
    create();
  });
  useEffect(() => arrive(), [asked]);
}
