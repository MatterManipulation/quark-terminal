// What a pane holds while it is drawn: its screen and what feeds it, and what
// the person does there beside typing (its menu, find, a paste, files dropped).

import type { QuarkClient } from "@matter/sdk/window";
import { useCall, useComputer, useHere, useRead } from "@matter/sdk/window";
import {
  type MenuAction,
  type MenuGroups,
  type RenameEntry,
  useActionMenu,
  useInHand,
  useRename,
  useWindowInSight,
} from "@matter/ui";
import {
  type DragEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { paneOf } from "../src/ids.js";
import type { BlockInfo, ProposalView, TerminalRow } from "../src/model.js";
import { typedPaths } from "../src/quoting.js";
import { commands, terminalsService } from "../src/service.js";
import { shellKind } from "../src/shells.js";
import { type Heard, type Shown, useCatchUp } from "./catch-up.js";
import { handActs } from "./hand-acts.js";
import { useHandSize } from "./hand-size.js";
import type { KeptScreens } from "./kept-screens.js";
import { type HeldAt, withCtrl } from "./pane-hand.js";
import {
  useAway,
  useFingers,
  useFit,
  useKeys,
  usePaste,
  useScreen,
  useVisible,
  useWriting,
} from "./pane-hooks.js";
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

/** The bar's ctrl: pressed, it holds until the next key typed, and goes with
 * it; `take` hears only those, never a paste or what a terminal reports. */
function useCtrl() {
  const [on, setOn] = useState(false);
  const holds = useRef(false);
  const set = useCallback((next: boolean) => {
    holds.current = next;
    setOn(next);
  }, []);
  /** What was typed, with ctrl where it holds: of a word put in at once, its
   * first letter alone, the rest as it is, as Termux has it. */
  const take = (typed: string) => {
    if (!holds.current) return typed;
    set(false);
    const [first = "", ...rest] = typed;
    return withCtrl(first) + rest.join("");
  };
  return { on, set, take };
}
export type Ctrl = ReturnType<typeof useCtrl>;

/** The pane's screen and what feeds it: the person's keys out, its terminal's
 * steps in, its size, and what went wrong with any of them. */
export function useDrawn(
  props: PaneProps,
  host: RefObject<HTMLDivElement | null>,
  onMark: (block: BlockInfo, mark: HTMLElement) => void,
) {
  const { row, focused } = props;
  const inHand = useInHand();
  const chosen = useLookSettings();
  const words = useHandSize(inHand);
  const fontSize = words.size ?? chosen.fontSize;
  const settings = useMemo(() => ({ ...chosen, fontSize }), [chosen, fontSize]);
  const ctrl = useCtrl();
  // Where a finger's hold left words selected, for what is offered there.
  const [held, setHeld] = useState<HeldAt>();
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
    cwd: () => row.cwd,
    onMark,
    // Keys meant for a screen the person can't see go nowhere.
    onTyped: (data) => {
      if (!unavailable) send(data);
    },
  });
  const { fed, seen, feedProblem, readAgain } = useFed(row.id, me, screen, host, (said) => {
    if (said.kind === "failed") return setReadProblem(said.problem);
    setReadProblem(undefined);
    setUnavailable(said.unavailable);
  });
  const { set: setCtrl } = ctrl;
  useEffect(() => {
    if (!seen) setCtrl(false);
  }, [seen, setCtrl]);
  useAway(screen, away);
  const reading = readProblem ?? feedProblem;
  // In the hand a terminal behind the list keeps the size it has elsewhere,
  // and one shown brings no keyboard: the person's tap does.
  const { fit, claim } = useFit(screen, host, {
    id: row.id,
    pane: me,
    focused: focused && (seen || !inHand),
    types: !inHand,
  });
  useFingers(screen, host, inHand, {
    types: () => !isEnded(row) && !away && !unavailable,
    held: setHeld,
    size: () => fontSize,
    resize: words.resize,
  });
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
    ctrl,
    held,
    setHeld,
  };
}
export type Drawn = ReturnType<typeof useDrawn>;

/** The terminal's feed, read while the person can see this pane (`seen`: its
 * window in sight, the pane with a box on screen) and caught up with as it moves:
 * whether this pane sizes the terminal, and why the feed failed, if it did. */
export function useFed(
  id: string,
  me: string,
  screen: ReturnType<typeof useScreen>,
  host: RefObject<HTMLElement | null>,
  onHeard: (heard: Heard) => void,
) {
  const drawn = useVisible(host);
  const seen = useWindowInSight() && drawn;
  const read = useRead(terminalsService.feed, screen && seen ? { id } : undefined);
  const pane = useCatchUp(id, screen, read.kind === "ready" ? read.value : undefined, onHeard);
  const feed = read.kind === "ready" ? read.value : read.kind === "idle" ? undefined : read.last;
  return {
    // No pane, or this one, sizes it; unread, it is nobody else's to say.
    fed: { owner: feed?.owner == null || feed.owner === me },
    seen,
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

/** Said over the pane, not under it: a terminal resized lets go of its selection. */
const NOT_COPIED: Shown = {
  message: "This browser couldn't copy the selection.",
  guidance: "Allow Matter to use the clipboard in the browser's settings, then copy again.",
};
const NOT_PASTED: Shown = {
  message: "Couldn't paste.",
  guidance: "Use the keyboard's own paste.",
};
/** What a copy or a paste refused says. */
export const ofClipboard = (said: Shown | undefined) => said === NOT_COPIED || said === NOT_PASTED;

/** What the person does at a pane beside typing: its menu, find, a paste,
 * files dropped on it. */
export function useTools(props: PaneProps, drawn: Drawn, host: RefObject<HTMLDivElement | null>) {
  const { row, client } = props;
  const { screen, away, send, setProblem } = drawn;
  const inHand = useInHand();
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
  useWriting(screen, host, inHand, { paste: paste.ask, ctrl: drawn.ctrl.take });
  const ended = isEnded(row);
  // In the hand the focus is the keyboard, which only the person brings.
  const focus = () => {
    if (!inHand) screen?.term.focus();
  };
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
  /** A copy or a paste refused is no longer said. */
  const clipboardSaid = () => setProblem((now) => (ofClipboard(now) ? undefined : now));
  /** Answers whether it copied; a browser that refuses, or has no clipboard, says so. */
  const copy = async () => {
    if (!screen?.term.hasSelection()) return false;
    try {
      await navigator.clipboard.writeText(screen.term.getSelection());
      clipboardSaid();
      return true;
    } catch {
      setProblem(NOT_COPIED);
      return false;
    }
  };
  const selectAll = () => {
    screen?.term.selectAll();
    // In the hand, Copy comes with it, in the middle of what is selected.
    const box = host.current?.getBoundingClientRect();
    if (!inHand || !box) return;
    const middle = box.top + box.height / 2;
    drawn.setHeld({ x: box.left + box.width / 2, top: middle, bottom: middle });
  };
  const pastes = !ended && !away;
  /** Answers whether the clipboard could be read; one that refuses says so. */
  const onPaste = async () => {
    const read = await paste.fromClipboard();
    if (read) clipboardSaid();
    else setProblem(NOT_PASTED);
    return read;
  };
  const onClear = () =>
    void clear({ id: row.id }).then((cleared) => {
      if (!cleared.ok) setProblem(cleared.problem);
    });
  const groups: MenuGroups = [
    [
      { label: "Copy", onSelect: () => void copy(), disabled: !screen?.term.hasSelection() },
      { label: "Paste", onSelect: () => void onPaste(), disabled: !pastes },
      { label: "Select all", onSelect: selectAll },
    ],
    [
      {
        label: "Find…",
        keys: props.focused ? commands.find : undefined,
        onSelect: () => setFinding(true),
      },
      { label: "Clear", onSelect: onClear },
    ],
    ...windowGroups(props.window, ended, props.focused, renaming.entries[1]),
  ];
  // Its page's sheet in the hand, where a hold on the output copies and Find
  // is the head's.
  const handGroups: MenuGroups = [
    [
      { label: "Paste", icon: "paste", onSelect: () => void onPaste(), disabled: !pastes },
      { label: "Select all", icon: "selectAll", onSelect: selectAll },
      { label: "Clear", icon: "clear", onSelect: onClear },
    ],
    ...(props.window
      ? handActs({
          onRename: props.window.onRename,
          byAgent: renaming.entries[1],
          ended,
          onClose: props.window.onClose,
        })
      : []),
  ];
  return {
    menu,
    finding,
    setFinding,
    paste,
    focus,
    drop,
    groups,
    handGroups,
    copy,
    clipboardSaid,
    /** Pastes what the clipboard holds; none where nothing can be typed. */
    onPaste: pastes ? onPaste : undefined,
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
