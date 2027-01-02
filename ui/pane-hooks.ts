// What a pane keeps going around its screen: the xterm itself, the person's
// keys on their way to the shell, its size, and where a proposal sits.

import type { QuarkClient } from "@matter/sdk/window";
import { useCall, useHere } from "@matter/sdk/window";
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { BlockInfo, Look } from "../src/model.js";
import { piecesOf } from "../src/pieces.js";
import { terminalsService } from "../src/service.js";
import { cardTop, clearUnder } from "./card-top.js";
import type { Shown } from "./catch-up.js";
import { useDrawnLane } from "./lane.js";
import {
  type HeldAt,
  selectsByHold,
  sizesByPinch,
  typesAsWritten,
  typesByTap,
} from "./pane-hand.js";
import { linksIn } from "./pane-links.js";
import { pasteClipboard, previews, readClipboard, refused } from "./pane-paste.js";
import { type PaneScreen, paneScreen } from "./pane-screen.js";
import { scrollsByTouch } from "./pane-touch.js";
import { draw, loadSymbols, type useLook } from "./xterm.js";

/** The most one input call carries; a longer paste goes in pieces, in order. */
const INPUT_PIECE = 128 * 1024;

const watchVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};
/** The nearest thing around `element` that scrolls; the page when none does. */
function scrollerOf(element: Element): Element | null {
  const around = element.parentElement;
  if (!around || /auto|scroll/.test(getComputedStyle(around).overflowY)) return around;
  return scrollerOf(around);
}
/** Whether the person can see what `host` draws: Matter is on screen, and the
 * pane has a box there (a window minimized, or behind another's tab, stays
 * mounted and draws none). With `margin`, as CSS writes one, whether it is in
 * what scrolls it or that far past its edges, once the browser has said so. */
export function useVisible(host: RefObject<HTMLElement | null>, margin?: string): boolean {
  const onScreen = useSyncExternalStore(
    watchVisibility,
    () => document.visibilityState === "visible",
  );
  const [drawn, setDrawn] = useState(margin === undefined);
  useEffect(() => {
    if (!host.current) return;
    const near = margin && { root: scrollerOf(host.current), rootMargin: margin };
    const observer = new IntersectionObserver((seen) => {
      const last = seen[seen.length - 1];
      if (last) setDrawn(last.isIntersecting);
    }, near || undefined);
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [host, margin]);
  return onScreen && drawn;
}

/** The pane's screen, made once its element is there and gone with it. Its
 * look follows the person's settings and appearance. */
export function useScreen(
  host: RefObject<HTMLDivElement | null>,
  made: {
    settings: Look;
    look: ReturnType<typeof useLook>;
    client: QuarkClient;
    /** Terminal's symbols font on disk. */
    symbols: string;
    cwd(): string;
    onMark(block: BlockInfo, mark: HTMLElement): void;
    onTyped(data: string): void;
  },
): PaneScreen | undefined {
  const { settings, look, client, symbols } = made;
  const [screen, setScreen] = useState<PaneScreen>();
  const cwd = useEffectEvent(made.cwd);
  const onMark = useEffectEvent(made.onMark);
  const onTyped = useEffectEvent(made.onTyped);
  const copiesOnSelect = useEffectEvent(() => settings.copyOnSelect);
  const drawHere = useEffectEvent((element: HTMLElement) =>
    paneScreen(
      draw(element, settings, look),
      () => cwd(),
      (block, mark) => onMark(block, mark),
    ),
  );
  useEffect(() => {
    if (!host.current) return;
    const element = host.current;
    const now = drawHere(element);
    const { term } = now;
    const listening = [
      scrollsByTouch(
        element,
        term,
        () => (element.querySelector(".xterm-screen")?.clientHeight ?? 0) / Math.max(1, term.rows),
      ),
      term.onData((data) => onTyped(data)),
      term.onBinary((data) => onTyped(data)),
      term.onSelectionChange(() => {
        if (copiesOnSelect() && term.hasSelection())
          void navigator.clipboard.writeText(term.getSelection()).catch(() => undefined);
      }),
    ];
    setScreen(now);
    return () => {
      for (const each of listening) each.dispose();
      now.dispose();
      setScreen(undefined);
    };
  }, [host]);
  useSymbols(screen, symbols, client);
  return screen;
}

/** The pane under a finger, in the hand: a tap types, a hold selects, two
 * fingers size its words. */
export function useFingers(
  screen: PaneScreen | undefined,
  host: RefObject<HTMLDivElement | null>,
  inHand: boolean,
  does: {
    /** Whether anything can be typed there. */
    types(): boolean;
    held(at: HeldAt): void;
    size(): number;
    resize(size: number): void;
  },
): void {
  const types = useEffectEvent(does.types);
  const held = useEffectEvent(does.held);
  const size = useEffectEvent(does.size);
  const resize = useEffectEvent(does.resize);
  useEffect(() => {
    const element = host.current;
    if (!element || !screen || !inHand) return;
    const { term } = screen;
    const listening = [
      selectsByHold(element, term, (at) => held(at)),
      typesByTap(element, term, () => types()),
      sizesByPinch(
        element,
        () => size(),
        (next) => resize(next),
      ),
    ];
    return () => {
      for (const each of listening) each.dispose();
    };
  }, [screen, host, inHand]);
}

/** What the person writes in the hand, heard as it is written. */
export function useWriting(
  screen: PaneScreen | undefined,
  host: RefObject<HTMLDivElement | null>,
  inHand: boolean,
  to: { paste(text: string, back: string): void; ctrl(typed: string): string },
): void {
  const paste = useEffectEvent(to.paste);
  const ctrl = useEffectEvent(to.ctrl);
  useEffect(() => {
    if (!host.current || !screen || !inHand) return;
    const writing = typesAsWritten(host.current, screen.term, {
      paste: (text, back) => paste(text, back),
      ctrl: (typed) => ctrl(typed),
    });
    return () => writing.dispose();
  }, [screen, host, inHand]);
}

/** The symbols font, once loaded, draws icons the text font lacks: glyphs
 * drawn before it came are drawn again. */
function useSymbols(screen: PaneScreen | undefined, symbols: string, client: QuarkClient) {
  useEffect(() => {
    if (!symbols || !screen) return;
    let current = true;
    void loadSymbols(client.fileUrl(symbols)).then((loaded) => {
      if (!loaded || !current) return;
      screen.term.clearTextureAtlas();
      screen.term.refresh(0, screen.term.rows - 1);
    });
    return () => {
      current = false;
    };
  }, [symbols, client, screen]);
}

/** A pane whose computer is away takes nothing typed: xterm itself refuses
 * every key, paste, composition and report, and its hidden input is read-only,
 * so its screen still scrolls, is selected and copied, and keeps the focus. A
 * composition under way outlives that in Chromium, to be sent once it ends:
 * the focus leaving ends it, here, where it is refused. */
export function useAway(screen: PaneScreen | undefined, away: boolean): void {
  useLayoutEffect(() => {
    if (!screen) return;
    const { term } = screen;
    term.options.disableStdin = away;
    if (!away || document.activeElement !== term.textarea) return;
    term.blur();
    term.focus();
  }, [screen, away]);
}

/** The person's keys on their way to the shell: one call at a time, in order,
 * what was typed meanwhile going together in the next. As its computer goes
 * away what still waits is dropped, never sent later by itself; back, what
 * was refused then is no longer said. */
export function useKeys(
  id: string,
  pane: string,
  away: boolean,
  heard: Dispatch<SetStateAction<Shown | undefined>>,
): (data: string) => void {
  const { run } = useCall(terminalsService.input);
  const waiting = useRef("");
  const sending = useRef(false);
  const refusal = useRef<Shown>(undefined);
  useLayoutEffect(() => {
    if (!away) return;
    waiting.current = "";
    return () => heard((now) => (now === refusal.current ? undefined : now));
  }, [away, heard]);
  return useCallback(
    (data: string) => {
      waiting.current += data;
      if (sending.current) return;
      sending.current = true;
      void (async () => {
        for (;;) {
          const [piece] = piecesOf(waiting.current, INPUT_PIECE);
          if (piece === undefined) break;
          waiting.current = waiting.current.slice(piece.length);
          const sent = await run({ id, pane, data: piece });
          refusal.current = sent.ok ? undefined : sent.problem;
          heard(refusal.current);
        }
        sending.current = false;
      })();
    },
    [run, id, pane, heard],
  );
}

/** How long a pane's size must hold before it reaches the shell: Matter's
 * layout passes through widths nobody chose, and a shell redraws its prompt,
 * over a line of output, at each one it is given. */
export const SETTLE_MS = 150;

/** The pane sizes its terminal: as its own size changes, and from the moment
 * the person works in it. A drawing that has left sends no more: drawn again,
 * the same pane's new size must be the last. */
export function useFit(
  screen: PaneScreen | undefined,
  host: RefObject<HTMLDivElement | null>,
  /** `focused`, the pane the person is at; `types`, whether that alone takes
   * the keys: in the hand it would bring the keyboard over what they read. */
  pane: { id: string; pane: string; focused: boolean; types?: boolean },
): { fit(): void; claim(): void } {
  const { id, pane: me, focused, types = true } = pane;
  const resize = useDrawnLane(useCall(terminalsService.resize).run);
  const claimed = useDrawnLane(useCall(terminalsService.claim).run);
  // Whether it took is the feed's to say: it names the pane that sizes it.
  const fitNow = useCallback(() => {
    const size = screen?.fit.proposeDimensions();
    if (!screen || !size || !Number.isFinite(size.cols) || size.cols < 2 || size.rows < 1) return;
    if (size.cols === screen.term.cols && size.rows === screen.term.rows) return;
    void resize({ id, pane: me, cols: size.cols, rows: size.rows });
  }, [screen, resize, id, me]);
  // The size it has once it has held `SETTLE_MS`, whichever changed it.
  const settling = useRef<ReturnType<typeof setTimeout>>(undefined);
  const fit = useCallback(() => {
    clearTimeout(settling.current);
    settling.current = setTimeout(fitNow, SETTLE_MS);
  }, [fitNow]);
  useEffect(() => () => clearTimeout(settling.current), []);
  // The person's own pick: the size is theirs at once.
  const claim = useCallback(() => {
    void claimed({ id, pane: me }).then((mine) => {
      if (mine?.ok) fitNow();
    });
  }, [claimed, id, me, fitNow]);

  useEffect(() => {
    if (!host.current) return;
    const observer = new ResizeObserver(fit);
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [host, fit]);
  useEffect(() => {
    if (!focused || !screen) return;
    if (types) screen.term.focus();
    claim();
  }, [focused, screen, claim, types]);
  return { fit, claim };
}

/** Follows the command whose tools are open in the hand as its pane changes
 * size. The terminal takes the new size a moment later, which moves its lines:
 * only then is it known where the command is, or that it is out of the pane
 * (`moved` hears undefined). A terminal that keeps its size says so at once.
 * Measured as the pane is laid out again, after a proposal's card in it: that
 * moves the screen (`useCardTop`). */
export function useMarkFollowed(
  screen: PaneScreen | undefined,
  pane: RefObject<HTMLElement | null>,
  /** The command; none while no tools are open, or at the desk, where they go. */
  block: number | undefined,
  /** Whether this pane sizes the terminal. */
  owner: boolean,
  moved: (to: { top: number; bottom: number } | undefined) => void,
): void {
  const sizes = useEffectEvent(() => owner);
  const [sized, setSized] = useState(0);
  const follow = useEffectEvent(() => {
    const box = pane.current;
    if (!screen || !box || block === undefined) return;
    const { term, marks } = screen;
    const rows = marks.rowsOf(block);
    const drawn = box.querySelector(".xterm-screen");
    if (!rows || !drawn) return moved(undefined);
    const height = drawn.clientHeight / term.rows;
    const from = drawn.getBoundingClientRect().top - box.getBoundingClientRect().top;
    // The line itself, under however many rows its prompt has.
    const line = rows.bottom - 1;
    const isOut = line < 0 || line >= term.rows || from + line * height >= box.clientHeight;
    moved(
      isOut ? undefined : { top: from + rows.top * height, bottom: from + rows.bottom * height },
    );
  });
  useLayoutEffect(() => {
    if (sized > 0) follow();
  }, [sized]);
  useEffect(() => {
    const box = pane.current;
    if (!screen || !box || block === undefined) return;
    const { term, fit } = screen;
    const again = () => setSized((was) => was + 1);
    const resized = () => {
      const next = fit.proposeDimensions();
      if (sizes() && next && (next.cols !== term.cols || next.rows !== term.rows)) return;
      again();
    };
    const observer = new ResizeObserver(resized);
    observer.observe(box);
    const taken = term.onResize(again);
    return () => {
      observer.disconnect();
      taken.dispose();
    };
  }, [screen, pane, block]);
}

/** Where a proposal's card sits (`cardTop`): in line with the prompt, under
 * it when there is room, else over the lines above it, and below `over`
 * while it is open. In the hand it stands at the pane's foot (the style
 * sheet's), and the screen moves up by what it would cover of the prompt. It
 * never resizes the terminal. */
export function useCardTop(
  screen: PaneScreen | undefined,
  host: RefObject<HTMLDivElement | null>,
  card: RefObject<HTMLDivElement | null>,
  asking: boolean,
  over: { readonly box: RefObject<HTMLElement | null>; readonly open: boolean },
  atFoot: boolean,
): number | undefined {
  const [cursor, setCursor] = useState<{ top: number; row: number }>();
  const [top, setTop] = useState<number>();
  useEffect(() => {
    if (!screen || !asking) return;
    const { term } = screen;
    const follow = () => {
      const drawn = host.current?.querySelector<HTMLElement>(".xterm-screen");
      if (!drawn || term.rows === 0) return;
      const height = drawn.clientHeight / term.rows;
      const buffer = term.buffer.active;
      const row = buffer.baseY + buffer.cursorY - buffer.viewportY;
      setCursor((now) =>
        now?.row === row && now.top === row * height ? now : { top: row * height, row },
      );
    };
    follow();
    const listening = [term.onCursorMove(follow), term.onScroll(follow), term.onResize(follow)];
    return () => {
      for (const each of listening) each.dispose();
    };
  }, [screen, host, asking]);

  // Placed as the prompt moves, and again whenever the card's own height (it
  // grows as it is edited) or the room around it changes.
  useLayoutEffect(() => {
    const box = card.current;
    const frame = host.current?.parentElement;
    if (!asking || !box || !frame || !screen || !cursor) return setTop(undefined);
    const place = () => {
      const offset = host.current?.offsetTop ?? 0;
      const row =
        (host.current?.querySelector<HTMLElement>(".xterm-screen")?.clientHeight ?? 0) /
        Math.max(1, screen.term.rows);
      if (atFoot && host.current) {
        const covered = offset + cursor.top + row + clearUnder(null) - box.offsetTop;
        host.current.style.translate = `0 ${Math.min(0, -covered)}px`;
        return setTop(0);
      }
      setTop(
        cardTop({
          prompt: offset + cursor.top,
          row,
          card: box.offsetHeight,
          room: frame.clientHeight,
          // Nothing a person reads to judge a command is under the find bar.
          clear: clearUnder(over.open ? over.box.current : null),
        }),
      );
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(box);
    observer.observe(frame);
    if (over.open && over.box.current) observer.observe(over.box.current);
    return () => {
      observer.disconnect();
      if (host.current) host.current.style.translate = "";
    };
  }, [screen, host, card, cursor, asking, over.box, over.open, atFoot]);
  return top;
}

/** Web addresses and the paths a line shows that are on disk: what the
 * pointer is over, for its tip. A click with ⌘ or Ctrl held opens it. A path
 * opens on the terminal's computer's own screen, so it is a link only where
 * the person is at that computer; elsewhere it stays text, to select and copy. */
export function useLinks(
  screen: PaneScreen | undefined,
  pane: RefObject<HTMLElement | null>,
  links: { mac: boolean; client: QuarkClient; cwd(): string },
): { x: number; y: number; text: string } | undefined {
  const { mac, client } = links;
  const here = useHere();
  const { run: pathsOnDisk } = useCall(terminalsService.paths);
  const [over, setOver] = useState<{ x: number; y: number; text: string }>();
  const cwd = useEffectEvent(links.cwd);
  useEffect(() => {
    if (!screen) return;
    const provider = linksIn(screen.term, {
      mac,
      here,
      onDisk: async (from, candidates) => {
        const found = await pathsOnDisk({ cwd: from, candidates });
        return found.ok ? found.value : [];
      },
      cwdAt: (y) => screen.marks.cwdAt(y) ?? cwd(),
      openUrl: (url) => void client.openExternal(url),
      openPath: (path) => void client.openPath(path),
      hover: (event, text) => {
        const box = pane.current?.getBoundingClientRect();
        if (box) setOver({ x: event.clientX - box.left, y: event.clientY - box.top, text });
      },
      leave: () => setOver(undefined),
    });
    return () => provider.dispose();
  }, [screen, pane, mac, client, pathsOnDisk, here]);
  return over;
}

/** Paste: several lines into the shell's prompt show first, for the person
 * to paste or not; anything else goes to the terminal. */
export function usePaste(
  screen: PaneScreen | undefined,
  host: RefObject<HTMLDivElement | null>,
  /** Its computer is away: no lines wait for a yes there. */
  away: boolean,
  prompt: () => boolean,
  /** A paste of files away from the terminal's computer, which types nothing. */
  refuse: () => void,
) {
  const [asking, setAsking] = useState<{ text: string; back?: string }>();
  if (away && asking !== undefined) setAsking(undefined);
  const here = useHere();
  const atPrompt = useEffectEvent(prompt);
  const refuseIt = useEffectEvent(refuse);
  const isHere = useEffectEvent(() => here);
  const put = (text: string) => {
    if (previews(text, prompt())) setAsking({ text });
    else screen?.term.paste(text);
  };
  const putIt = useEffectEvent(put);
  useEffect(() => {
    const element = host.current;
    if (!element || !screen) return;
    const pasted = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      event.preventDefault();
      event.stopImmediatePropagation();
      // Files first: their text is the device's path.
      const clipped = {
        text: data?.getData("text/plain") ?? "",
        files: (data?.files.length ?? 0) > 0 || (data?.types.includes("Files") ?? false),
      };
      if (refused(clipped, isHere())) return refuseIt();
      if (clipped.text) putIt(clipped.text);
    };
    element.addEventListener("paste", pasted, true);
    return () => element.removeEventListener("paste", pasted, true);
  }, [screen, host]);
  return {
    /** Pastes `text` once the person says so, whatever runs there; `back` goes
     * right before it. */
    ask: (text: string, back: string) => setAsking({ text, back }),
    /** The lines waiting for the person's yes. */
    asking: asking?.text,
    answer: (paste: boolean) => {
      if (paste && asking?.back) screen?.term.input(asking.back);
      if (paste && asking) screen?.term.paste(asking.text);
      setAsking(undefined);
    },
    /** The menu's Paste: what the clipboard holds once it answers, and whether it did. */
    fromClipboard: () =>
      pasteClipboard(
        readClipboard,
        () => atPrompt(),
        {
          preview: (text) => setAsking({ text }),
          paste: (text) => screen?.term.paste(text),
          refuse: refuseIt,
        },
        here,
      ),
  };
}
