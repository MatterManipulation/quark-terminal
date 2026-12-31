// What a finger's hold on the output offers, beside the words it selected.

import { Button, usePopover } from "@matter/ui";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toolsPlace } from "./MarkTools.js";
import type { HeldAt } from "./pane-hand.js";
import type { PaneScreen } from "./pane-screen.js";

export function HoldTools(props: {
  /** Where the words are, on the page. */
  at: HeldAt;
  pane: RefObject<HTMLElement | null>;
  screen: PaneScreen;
  /** Answers whether it copied: what couldn't be stays selected. */
  onCopy(): Promise<boolean>;
  /** Answers whether the clipboard could be read. None where nothing can be typed. */
  onPaste: (() => Promise<boolean>) | undefined;
  onClose(): void;
}) {
  const { at, pane, screen, onCopy, onPaste, onClose } = props;
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number }>();
  usePopover([box], true, onClose);
  useLayoutEffect(() => {
    const room = pane.current?.getBoundingClientRect();
    if (!room || !box.current) return;
    const { offsetWidth: width, offsetHeight: height } = box.current;
    setPlace(
      toolsPlace({
        command: {
          x: at.x - room.left - width / 2,
          top: at.top - room.top,
          bottom: at.bottom - room.top,
        },
        width,
        height,
        room,
        clear: 0,
      }),
    );
  }, [at, pane]);
  const { term } = screen;
  const [selected, setSelected] = useState(term.hasSelection());
  useEffect(() => {
    const changed = term.onSelectionChange(() => setSelected(term.hasSelection()));
    return () => changed.dispose();
  }, [term]);
  return (
    <div
      ref={box}
      role="toolbar"
      aria-label="Selection"
      className="terminal-hold"
      style={place ?? { visibility: "hidden" }}
      // A press leaves the focus, and so the keyboard, where it is.
      onMouseDown={(event) => event.preventDefault()}
    >
      {selected && (
        <Button
          variant="ghost"
          onClick={async () => {
            if (!(await onCopy())) return;
            term.clearSelection();
            onClose();
          }}
        >
          Copy
        </Button>
      )}
      {onPaste && (
        <Button
          variant="ghost"
          onClick={async () => {
            if (!(await onPaste())) return;
            term.clearSelection();
            onClose();
          }}
        >
          Paste
        </Button>
      )}
      <Button variant="ghost" onClick={() => term.selectAll()}>
        Select all
      </Button>
    </div>
  );
}
