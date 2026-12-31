// What a command's mark offers: its line, with Copy command, Copy output and
// Run again as icons at its end, then how it ended and who proposed it. It
// shows while the pointer is on a mark or on it, and stays while focus is in
// it. It sits above the command's line, or below it at the screen's top, so
// it never covers what it is about, and goes on Escape, a phone's Back, a press
// elsewhere, a scroll, or its pane changing size.

import { useCall } from "@matter/sdk/window";
import { Button, CopyButton, Tooltip, useEscapeToClose, useInHand } from "@matter/ui";
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { agentLabel, type BlockInfo } from "../src/model.js";
import { terminalsService } from "../src/service.js";
import { Icon, type IconName } from "./icons.js";

export function MarkTools({
  terminal,
  block,
  at,
  clear,
  canRerun,
  onRerun,
  onClose,
}: {
  terminal: string;
  block: BlockInfo;
  /** Where the command is in its pane: its mark's right edge, and the top and
   * bottom of its prompt and the line the person typed. */
  at: CommandAt;
  /** The bottom of what floats at the pane's top (the find bar), which the
   * tools stay below. */
  clear: number;
  canRerun: boolean;
  /** The command was put to the shell again. */
  onRerun(): void;
  onClose(): void;
}) {
  const output = useCall(terminalsService.output);
  const rerun = useCall(terminalsService.rerun);
  const ref = useRef<HTMLDivElement>(null);
  const problem = output.problem ?? rerun.problem;
  const place = usePlace(ref, at, clear, onClose);
  useLeaving(ref, onClose);
  useDismiss(ref, onClose);
  // Back closes them before it leaves the terminal.
  useEscapeToClose(onClose, useInHand(), () => ref.current);

  // What a refusal said is said beside the tools; the kit's Copy says it couldn't copy.
  const copyOutput = async () => {
    const printed = await output.run({ id: terminal, block: block.id });
    if (!printed.ok) throw new Error("The output couldn't be read.");
    return printed.value.output;
  };
  const runAgain = async () => {
    const ran = await rerun.run({ id: terminal, block: block.id });
    if (!ran.ok) return;
    onRerun();
    onClose();
  };

  const ended =
    block.exit === undefined
      ? "Running"
      : block.exit === 0
        ? "Succeeded"
        : `Failed (code ${block.exit})`;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Command"
      className="terminal-mark-tools"
      style={place ?? { visibility: "hidden" }}
    >
      <div className="terminal-mark-line">
        <code title={block.command}>{block.command}</code>
        <CopyButton text={block.command ?? ""} label="Copy command" />
        {/* Its output is asked of the terminal at the press; a running command has none yet. */}
        <CopyButton text={copyOutput} label="Copy output" disabled={block.exit === undefined} />
        <Tool
          label="Run again"
          icon="rerun"
          disabled={!canRerun}
          why="Available at the prompt"
          onClick={() => void runAgain()}
        />
      </div>
      <div className="terminal-mark-about">
        <span
          data-state={block.exit === undefined ? "running" : block.exit === 0 ? "ok" : "failed"}
        >
          {ended}
        </span>
        {block.by && <span>Proposed by {agentLabel(block.by)}</span>}
      </div>
      {problem && <p className="terminal-mark-problem">{problem.message}</p>}
    </div>
  );
}

/** One of the tools: an icon named by its tooltip. Disabled, Matter's tooltip
 * stays quiet, so its name, or why it waits, is the browser's. */
function Tool(props: {
  label: string;
  icon: IconName;
  disabled?: boolean;
  why?: string;
  onClick(): void;
}) {
  const button = (
    <Button
      type="button"
      aria-label={props.label}
      title={props.disabled ? (props.why ?? props.label) : undefined}
      disabled={props.disabled}
      onClick={props.onClick}
      icon={<Icon name={props.icon} />}
    />
  );
  return props.disabled ? button : <Tooltip label={props.label}>{button}</Tooltip>;
}

/** Where a command is in its pane, in pixels from the pane's corner. */
export interface CommandAt {
  x: number;
  top: number;
  bottom: number;
}

/** The room kept between the tools and their pane's edges, and their command. */
const EDGE = 8;
const GAP = 4;

/** Where the tools go, from the left and top of their pane: above the
 * command's line when there is room, else under it, never above `clear`,
 * moved in from the sides as far as it takes to fit. */
export function toolsPlace(at: {
  command: CommandAt;
  width: number;
  height: number;
  room: { width: number; height: number };
  clear: number;
}): { left: number; top: number } {
  const { command, width, height, room } = at;
  const above = command.top - GAP - height;
  const top =
    above >= Math.max(EDGE, at.clear)
      ? above
      : Math.min(Math.max(command.bottom + GAP, at.clear), room.height - height - EDGE);
  const left = Math.max(EDGE, Math.min(command.x, room.width - width - EDGE));
  return { left, top: Math.max(EDGE, top) };
}

/** Where the tools go, measured once they are drawn and again when they
 * change size; their pane changing size moves the command, so they go. */
function usePlace(
  tools: RefObject<HTMLElement | null>,
  at: CommandAt,
  clear: number,
  onClose: () => void,
) {
  const close = useEffectEvent(onClose);
  const [place, setPlace] = useState<{ left: number; top: number }>();
  useLayoutEffect(() => {
    const box = tools.current;
    const pane = box?.offsetParent;
    if (!box || !(pane instanceof HTMLElement)) return;
    const size = { width: pane.clientWidth, height: pane.clientHeight };
    const fit = () => {
      if (pane.clientWidth !== size.width || pane.clientHeight !== size.height) {
        close();
        return;
      }
      const next = toolsPlace({
        command: at,
        width: box.offsetWidth,
        height: box.offsetHeight,
        room: size,
        clear,
      });
      setPlace((was) => (was?.left === next.left && was.top === next.top ? was : next));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(pane);
    observer.observe(box);
    return () => observer.disconnect();
  }, [tools, at, clear]);
  return place;
}

/** The tools go on Escape, a press outside them and the marks, a wheel over
 * the screen (the command moves), or Matter's window losing focus. Escape is
 * kept from the shell only when focus is in the tools or on a mark. */
function useDismiss(tools: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const inside = (target: EventTarget | null) =>
      target instanceof Node && tools.current?.contains(target) === true;
    const onMark = (target: EventTarget | null) =>
      target instanceof Element && target.closest(".terminal-mark") !== null;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (inside(document.activeElement) || onMark(document.activeElement)) {
        event.preventDefault();
        event.stopPropagation();
      }
      close();
    };
    const press = ({ target }: PointerEvent) => {
      if (!inside(target) && !onMark(target)) close();
    };
    const wheel = ({ target }: WheelEvent) => {
      if (!inside(target)) close();
    };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", press, true);
    const blur = () => close();
    document.addEventListener("wheel", wheel, { capture: true, passive: true });
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("wheel", wheel, { capture: true });
      window.removeEventListener("blur", blur);
    };
  }, [tools]);
}

/** How long the pointer may be off the tools and every mark before they go. */
const LEAVE_MS = 300;

/** Closes the tools a moment after the pointer is on neither them nor a mark,
 * unless focus is in them. Told by where the pointer is, not by the marks
 * there were as they opened: marks are drawn again as the terminal prints. */
function useLeaving(tools: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const stay = () => {
      clearTimeout(leaving);
      leaving = undefined;
    };
    const away = () => {
      leaving ??= setTimeout(() => {
        leaving = undefined;
        if (!tools.current?.contains(document.activeElement)) close();
      }, LEAVE_MS);
    };
    const moved = ({ target }: PointerEvent) => {
      const on =
        target instanceof Element &&
        (tools.current?.contains(target) || target.closest(".terminal-mark") !== null);
      if (on) stay();
      else away();
    };
    // A finger lifted has gone nowhere: a press elsewhere closes them for it.
    const left = ({ pointerType }: PointerEvent) => {
      if (pointerType !== "touch") away();
    };
    document.addEventListener("pointermove", moved);
    document.documentElement.addEventListener("pointerleave", left);
    return () => {
      stay();
      document.removeEventListener("pointermove", moved);
      document.documentElement.removeEventListener("pointerleave", left);
    };
  }, [tools]);
}
