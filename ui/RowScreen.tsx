// A running terminal's own screen in small, under its lines in a phone's list:
// its last rows in its typeface and colours, as plain spans, read from its
// computer only while the list is in sight and the row in view or near it.

import { useRead } from "@matter/sdk/window";
import { useWindowInSight } from "@matter/ui";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { GlimpseRun } from "../src/model.js";
import { terminalsService } from "../src/service.js";
import { hex, runColors } from "./palette.js";
import { useVisible } from "./pane-hooks.js";
import { useLookSettings } from "./settings.js";
import { loadSymbols, useLook } from "./xterm.js";

interface ScreenLook {
  readonly look: ReturnType<typeof useLook>;
  readonly exact: boolean;
  /** Where the symbols font is, for a prompt that draws icons. */
  readonly symbols: string | undefined;
}
const LookContext = createContext<ScreenLook | undefined>(undefined);

/** How the small screens in it are drawn, worked out once for all of them. */
export function RowScreens(props: { symbols: string | undefined; children: ReactNode }) {
  const { fontFamily, exactColors } = useLookSettings();
  const look = useLook(fontFamily, useRef(null));
  return (
    <LookContext value={{ look, exact: exactColors, symbols: props.symbols }}>
      {props.children}
    </LookContext>
  );
}

/** Private use, where the symbols font has its icons. */
const ICONS = /[\ue000-\uf8ff]|[\u{f0000}-\u{fffff}]/u;

/** How far out of view a row is read: about a screen, so a scroll finds it drawn. */
const NEAR = "100% 0px";

/** The last rows of terminal `id`, whose row is `row`. Its room is kept until
 * they are first read and it is always three rows high, so the list moves for
 * neither; one with nothing on its screen has none. Out of sight, scrolled
 * away, or its computer `away`, they stay as last read. */
export function RowScreen(props: {
  id: string;
  away: boolean;
  row: RefObject<HTMLElement | null>;
}) {
  const { id, away } = props;
  const drawn = useContext(LookContext);
  const near = useVisible(props.row, NEAR);
  const inSight = useWindowInSight() && near;
  const read = useRead(terminalsService.glimpse, inSight && !away ? { id } : undefined);
  const now = read.kind === "ready" ? read.value : read.kind === "idle" ? undefined : read.last;
  const [kept, keep] = useState(now);
  if (now && now !== kept) keep(now);
  const rows = (now ?? kept)?.rows;
  const symbols = drawn?.symbols;
  const hasIcons = rows?.some((row) => row.some(({ text }) => ICONS.test(text)));
  useEffect(() => {
    if (hasIcons && symbols) void loadSymbols(symbols);
  }, [hasIcons, symbols]);

  if (!drawn || rows?.length === 0) return null;
  if (!rows && (away || read.kind === "failed")) return null;
  const { look, exact } = drawn;
  const colors = (run: GlimpseRun) => runColors(run, look.theme, look.small, exact);
  return (
    <span
      className="terminal-row-screen"
      aria-hidden="true"
      style={{ background: hex(look.small), fontFamily: look.font }}
    >
      {rows?.map((row, at) => (
        // A row is its place on the screen.
        // biome-ignore lint/suspicious/noArrayIndexKey: rows have no other name
        <span key={at} className="terminal-row-screen-line">
          {row.map((run, nth) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: nor have runs
            <span key={nth} style={{ ...colors(run), ...strokes(run) }}>
              {run.text}
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}

const strokes = (run: GlimpseRun) => ({
  ...(run.bold && { fontWeight: 700 }),
  ...(run.italic && { fontStyle: "italic" }),
  ...((run.underline || run.strike) && {
    textDecoration: [run.underline && "underline", run.strike && "line-through"]
      .filter(Boolean)
      .join(" "),
  }),
});
