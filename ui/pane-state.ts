// What a pane holds while it is drawn: its screen and what feeds it, and what
// the person does there beside typing (its menu, find, a paste, files dropped).

import type { QuarkClient } from "@matter/sdk/window";
import { useCall, useComputer, useHere, useRead } from "@matter/sdk/window";
import {
  type MenuAction,
  type MenuGroups,
  type RenameEntry,
  useActionMenu,
  useRename,
  useWindowInSight,
} from "@matter/ui";
import { type DragEvent, type RefObject, useEffect, useState } from "react";
import { paneOf } from "../src/ids.js";
import type { BlockInfo, ProposalView, TerminalRow } from "../src/model.js";
import { typedPaths } from "../src/quoting.js";
import { commands, terminalsService } from "../src/service.js";
import { shellKind } from "../src/shells.js";
import { type Heard, type Shown, useCatchUp } from "./catch-up.js";
import type { KeptScreens } from "./kept-screens.js";
import { useAway, useFit, useKeys, usePaste, useScreen, useVisible } from "./pane-hooks.js";
import { isEnded } from "./rows.js";
import { useLookSettings } from "./settings.js";
import { restyle, useLook } from "./xterm.js";

export interface PaneProps {
  /** The window or gluon the pane is in (`newView`). */
  view: string;
  row: TerminalRow;
  /** The proposals waiting at this terminal, the one shown first. */
  proposals: readonly ProposalView[];
  client: QuarkClient;
  focused: boolean;
  home: string;
  /** Terminal's symbols font on disk. */
  symbols: string;
  /** Each time it changes while this pane is in front, the find bar opens. */
  findRequest: number;
  onFocus(): void;
  /** Start again, choosing another folder when its own is gone. */
  onRestart(): void;
  /** Where its window keeps the screens of panes that left. */
  kept?: KeptScreens;
  /** What Terminal's own window offers on a terminal; a pane held in another
   * quark has none of it. */
  window?: WindowActions;
}

interface WindowActions {
  onSplit(direction: "right" | "down"): void;
  /** Rename…, in a dialog: the pane has no name of its own to type over. */
  onRename(): void;
  /** Keeps a name for it: the agent's, from Generate name. */
  rename(name: string): void;
  onClose(): void;
}

/** The pane's screen and what feeds it: the person's keys out, its terminal's
 * steps in, its size, and what went wrong with any of them. */
export function useDrawn(
  props: PaneProps,
  host: RefObject<HTMLDivElement | null>,
  onMark: (block: BlockInfo, mark: HTMLElement) => void,
) {
  const { row, focused } = props;
  const settings = useLookSettings();
  const me = paneOf(props.view, row.id);
  const look = useLook(settings.fontFamily, host);
  // Whether its screen can be shown, as its last pull said.
  const [unavailable, setUnavailable] = useState(false);
  const [problem, setProblem] = useState<Shown>();
  // Why the pane stopped reading its terminal, which Read again answers.
  const [readProblem, setReadProblem] = useState<Shown>();
  // A test's port alone says nothing of it: reached.
  const away = useComputer()?.reached === false;
  const send = useKeys(row.id, me, away, setProblem);
  const screen = useScreen(host, {
    id: row.id,
    kept: props.kept,
    settings,
    look,
    client: props.client,
    symbols: props.symbols,
    cwd: () => row.cwd,
    onMark,
    // Keys meant for a screen the person can't see go nowhere.
    onTyped: (data) => {
      if (!unavailable) send(data);
    },
  });
  const { fed, feedProblem, readAgain } = useFed(row.id, me, screen, host, (said) => {
    if (said.kind === "failed") return setReadProblem(said.problem);
    setReadProblem(undefined);
    setUnavailable(said.unavailable);
  });
  useAway(screen, away);
  const reading = readProblem ?? feedProblem;
  const { fit, claim } = useFit(screen, host, { id: row.id, pane: me, focused });
  // Its look follows the person's settings and appearance; text of another
  // size fits other rows and columns.
  useEffect(() => {
    if (!screen) return;
    restyle(screen.term, settings, look);
    if (fed.owner) fit();
  }, [screen, settings, look, fed.owner, fit]);
  return {
    me,
    look,
    screen,
    /** Its computer can't be reached now: the pane takes nothing typed. */
    away,
    fed: { owner: fed.owner, unavailable },
    problem: problem ?? reading,
    // Offered while what the pane shows is why it stopped reading.
    readAgain:
      !problem && reading
        ? () => {
            setReadProblem(undefined);
            readAgain();
          }
        : undefined,
    setProblem,
    send,
    claim,
  };
}
export type Drawn = ReturnType<typeof useDrawn>;

/** The terminal's feed, read while the person can see this pane (its window
 * in sight, the pane with a box on screen) and caught up with as it moves:
 * whether this pane sizes the terminal, and why the feed failed, if it did. */
export function useFed(
  id: string,
  me: string,
  screen: ReturnType<typeof useScreen>,
  host: RefObject<HTMLElement | null>,
  onHeard: (heard: Heard) => void,
) {
  const drawn = useVisible(host);
  const inSight = useWindowInSight();
  const read = useRead(terminalsService.feed, screen && drawn && inSight ? { id } : undefined);
  const pane = useCatchUp(id, screen, read.kind === "ready" ? read.value : undefined, onHeard);
  const feed = read.kind === "ready" ? read.value : read.kind === "idle" ? undefined : read.last;
  return {
    // No pane, or this one, sizes it; unread, it is nobody else's to say.
    fed: { owner: feed?.owner == null || feed.owner === me },
    feedProblem:
      read.kind === "failed"
        ? { message: read.problem.message, guidance: read.problem.guidance }
        : undefined,
    // A lost feed is followed again; else the pane pulls its whole screen anew.
    readAgain: read.kind === "failed" ? read.again : pane.again,
  };
}

const FROM_ANOTHER_DEVICE: Shown = {
  message: "A file from this device can't be given to a shell on another computer.",
};

/** What the person does at a pane beside typing: its menu, find, a paste,
 * files dropped on it. */
export function useTools(props: PaneProps, drawn: Drawn, host: RefObject<HTMLDivElement | null>) {
  const { row, client } = props;
  const { screen, away, send, setProblem } = drawn;
  const { run: clear } = useCall(terminalsService.clear);
  const naming = useCall(terminalsService.nameTerminal, { latest: true });
  // Generate name: the pane's Rename… is its dialog, so its field goes unused.
  const renaming = useRename({
    name: row.name,
    label: "Terminal name",
    rename: (name) => props.window?.rename(name),
    nameByAgent: () => naming.run({ id: row.id }),
  });
  const menu = useActionMenu();
  const [finding, setFinding] = useFinding(props.findRequest, props.focused);
  const paste = usePaste(
    screen,
    host,
    away,
    () => row.status.state === "prompt",
    () => setProblem(FROM_ANOTHER_DEVICE),
  );
  const ended = isEnded(row);
  const focus = () => screen?.term.focus();
  const here = useHere();
  const drop = useDrop(!ended, away, (files) => {
    // A file on the person's device is no path on the terminal's computer.
    if (!here) {
      setProblem(FROM_ANOTHER_DEVICE);
      return true;
    }
    const paths = files.flatMap((file) => client.pathOf(file) ?? []);
    if (paths.length === 0) return false;
    const dropped = typedPaths(paths, shellKind(row.shell));
    if ("refused" in dropped) setProblem({ message: dropped.refused });
    else {
      send(dropped.typed);
      focus();
    }
    return true;
  });
  const copy = () => {
    if (screen?.term.hasSelection()) void navigator.clipboard.writeText(screen.term.getSelection());
  };
  const groups: MenuGroups = [
    [
      { label: "Copy", onSelect: copy, disabled: !screen?.term.hasSelection() },
      { label: "Paste", onSelect: () => void paste.fromClipboard(), disabled: ended || away },
      { label: "Select all", onSelect: () => screen?.term.selectAll() },
    ],
    [
      {
        label: "Find…",
        keys: props.focused ? commands.find : undefined,
        onSelect: () => setFinding(true),
      },
      {
        label: "Clear",
        onSelect: () =>
          void clear({ id: row.id }).then((cleared) => {
            if (!cleared.ok) setProblem(cleared.problem);
          }),
      },
    ],
    ...windowGroups(props.window, ended, props.focused, renaming.entries[1]),
  ];
  return {
    menu,
    finding,
    setFinding,
    paste,
    focus,
    drop,
    groups,
    /** Why the agent couldn't name it. */
    namingProblem: renaming.problem,
  };
}
export type Tools = ReturnType<typeof useTools>;

/** What Terminal's own window adds to a terminal's menu. */
function windowGroups(
  window: WindowActions | undefined,
  ended: boolean,
  focused: boolean,
  byAgent: RenameEntry,
): readonly (readonly MenuAction[])[] {
  if (!window) return [];
  return [
    [{ label: "Rename terminal…", onSelect: window.onRename }, byAgent],
    [
      {
        label: "Split right",
        keys: focused ? commands.splitRight : undefined,
        onSelect: () => window.onSplit("right"),
      },
      {
        label: "Split down",
        keys: focused ? commands.splitDown : undefined,
        onSelect: () => window.onSplit("down"),
      },
    ],
    [
      {
        label: ended ? "Remove from list" : "Close terminal",
        onSelect: window.onClose,
        danger: true,
      },
    ],
  ];
}

/** Whether the find bar is open. Each new ask to find opens it in the pane in
 * front; one asked before this pane was made isn't its own. */
function useFinding(request: number, focused: boolean) {
  const [finding, setFinding] = useState(false);
  const [asked, setAsked] = useState(request);
  if (request !== asked) {
    setAsked(request);
    if (focused) setFinding(true);
  }
  return [finding, setFinding] as const;
}

/** Files dragged over a pane that takes them, and dropped on it; `taken`
 * answers whether any was the pane's to take. Its computer away, they go
 * nowhere: the pane still takes the drag, or a browser would open the file
 * in Matter's place. */
function useDrop(takes: boolean, away: boolean, taken: (files: File[]) => boolean) {
  const [over, setOver] = useState(false);
  return {
    over: over && !away,
    handlers: {
      onDragOver: (event: DragEvent) => {
        if (!takes || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = away ? "none" : "copy";
        setOver(!away);
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: DragEvent) => {
        setOver(false);
        if (takes && (away || taken([...event.dataTransfer.files]))) event.preventDefault();
      },
    },
  };
}
