// The bar under a terminal in the hand: the keys a phone's keyboard hasn't,
// and the keyboard itself. A press leaves the focus, and so the keyboard,
// where it is; the arrows go on for as long as they are held.

import { Icon as MatterIcon, WindowDock } from "@matter/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "./icons.js";
import { raise } from "./pane-hand.js";
import type { PaneScreen } from "./pane-screen.js";
import type { Ctrl } from "./pane-state.js";

const ARROWS = [
  { name: "Up", icon: "arrowUp", letter: "A" },
  { name: "Down", icon: "arrowDown", letter: "B" },
  { name: "Left", icon: "arrowLeft", letter: "D" },
  { name: "Right", icon: "arrowRight", letter: "C" },
] as const;

/** How long an arrow is held before it goes on, and how often then. */
const REPEAT_AFTER_MS = 400;
const REPEAT_MS = 60;

export function HandKeys({ screen, ctrl }: { screen: PaneScreen | undefined; ctrl: Ctrl }) {
  const typing = useTyping(screen);
  // The line may change under what the keyboard last wrote: it starts anew.
  const anew = () => {
    if (screen?.term.textarea) screen.term.textarea.value = "";
  };
  const send = (keys: string) => {
    anew();
    ctrl.set(false);
    screen?.term.input(keys);
  };
  const arrow = (letter: string) => {
    if (ctrl.on) return send(`\x1b[1;5${letter}`);
    send(screen?.term.modes.applicationCursorKeysMode ? `\x1bO${letter}` : `\x1b[${letter}`);
  };
  return (
    <WindowDock label="Keys">
      <div className="terminal-keys">
        <Key name="Escape" onPress={() => send("\x1b")}>
          esc
        </Key>
        <Key name="Tab" onPress={() => send("\t")}>
          tab
        </Key>
        <Key
          name="Control"
          pressed={ctrl.on}
          onPress={() => {
            anew();
            ctrl.set(!ctrl.on);
            // The key it goes with is the keyboard's.
            if (!ctrl.on && screen && !typing) raise(screen.term);
          }}
        >
          ctrl
        </Key>
        {ARROWS.map(({ name, icon, letter }) => (
          <Key key={name} name={name} repeats onPress={() => arrow(letter)}>
            <MatterIcon name={icon} />
          </Key>
        ))}
        <Key
          name="Keyboard"
          pressed={typing}
          onPress={() => {
            if (typing) screen?.term.blur();
            else if (screen) raise(screen.term);
          }}
        >
          <Icon name="keyboard" size={20} />
        </Key>
      </div>
    </WindowDock>
  );
}

function Key(props: {
  name: string;
  pressed?: boolean;
  repeats?: boolean;
  onPress(): void;
  children: ReactNode;
}) {
  const { onPress } = props;
  const press = useRef(onPress);
  press.current = onPress;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const repeated = useRef(false);
  const again = () => {
    repeated.current = true;
    press.current();
    timer.current = setTimeout(again, REPEAT_MS);
  };
  const lift = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className="terminal-key"
      aria-label={props.name}
      aria-pressed={props.pressed}
      onMouseDown={(event) => event.preventDefault()}
      onContextMenu={(event) => event.preventDefault()}
      {...(props.repeats && {
        onPointerDown: () => {
          repeated.current = false;
          timer.current = setTimeout(again, REPEAT_AFTER_MS);
        },
        onPointerUp: lift,
        onPointerCancel: lift,
        onPointerLeave: lift,
      })}
      onClick={() => {
        if (!repeated.current) onPress();
        repeated.current = false;
      }}
    >
      {props.children}
    </button>
  );
}

/** Whether the terminal has the focus, and so the keyboard. */
function useTyping(screen: PaneScreen | undefined): boolean {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const field = screen?.term.textarea;
    if (!field) return;
    const told = () => setTyping(document.activeElement === field);
    told();
    field.addEventListener("focus", told);
    field.addEventListener("blur", told);
    return () => {
      field.removeEventListener("focus", told);
      field.removeEventListener("blur", told);
      setTyping(false);
    };
  }, [screen]);
  return typing;
}
