// The screens of the terminals the person was just at, kept drawn for when
// they are back: a pane then goes on from the step its screen is at, instead
// of drawing the whole history again. A kept screen is out of the page, with
// no pane: nothing feeds it, it draws nothing, and no key, focus or menu can
// reach it.

import { useLayoutEffect, useState } from "react";
import type { PaneScreen } from "./pane-screen.js";

/** What the kept screens of the whole page take at most, the oldest going
 * first: five of 10,000 lines 130 columns wide, or one of 50,000. */
export const KEPT_BYTES = 100_000_000;
/** And on a phone's page. */
export const KEPT_BYTES_COMPACT = 20_000_000;
/** And how many: a screen drawn with WebGL holds one of the page's 16 or so
 * contexts. */
export const KEPT_SCREENS = 6;
/** What xterm takes for a cell, and for a line beside its cells. */
const CELL_BYTES = 12;
const LINE_BYTES = 200;

const bytesOf = ({ term }: PaneScreen) =>
  term.buffer.normal.length * (term.cols * CELL_BYTES + LINE_BYTES);

interface Kept {
  readonly window: KeptScreens;
  readonly id: string;
  readonly screen: PaneScreen;
}
/** The page's, the newest last. */
let kept: readonly Kept[] = [];

/** Keeps what `stays` says and lets go of the rest. */
function keep(stays: (one: Kept) => boolean) {
  const gone = kept.filter((one) => !stays(one));
  kept = kept.filter(stays);
  for (const { screen } of gone) screen.dispose();
}

/** Keeps those that fit in `most` bytes together, the newest first. */
function trim(most: number) {
  let left = most;
  const fits = new Set<Kept>();
  for (const one of kept.slice(-KEPT_SCREENS).reverse()) {
    const bytes = bytesOf(one.screen);
    if (bytes > left) continue;
    left -= bytes;
    fits.add(one);
  }
  keep((one) => fits.has(one));
}

/** One window's kept screens, by terminal. */
export class KeptScreens {
  /** The window is drawn: closed, or its quark between runs, it keeps none. */
  private open = false;
  private most = KEPT_BYTES;

  /** A pane leaves its screen: kept if it fits, else gone, in place of one
   * the terminal already has here. */
  leave(id: string, screen: PaneScreen): void {
    keep((one) => one.window !== this || one.id !== id);
    // One that couldn't be shown has nothing worth keeping.
    if (!this.open || screen.unavailable()) {
      screen.dispose();
      return;
    }
    kept = [...kept, { window: this, id, screen }];
    trim(this.most);
  }

  /** The screen a pane of terminal `id` goes on with, if it is kept. One that
   * turned out too large to show just after its pane left is gone: a new one
   * asks again, and says so. */
  take(id: string): PaneScreen | undefined {
    const one = kept.find((each) => each.window === this && each.id === id);
    kept = kept.filter((each) => each !== one);
    if (!one?.screen.unavailable()) return one?.screen;
    one.screen.dispose();
    return undefined;
  }

  /** Lets go of the screens of terminals that are no longer there. */
  only(rows: readonly { readonly id: string }[]): void {
    keep((one) => one.window !== this || rows.some((row) => row.id === one.id));
  }

  /** Keeps screens, up to `most` bytes on the page, until it is closed. */
  opened(most: number): () => void {
    this.open = true;
    this.most = most;
    return () => {
      this.open = false;
      this.only([]);
    };
  }
}

/** The kept screens of the window that draws this, of the terminals
 * there are. */
export function useKeptScreens(
  rows: readonly { readonly id: string }[],
  compact: boolean,
): KeptScreens {
  const [screens] = useState(() => new KeptScreens());
  // A layout effect: React ends it as the window suspends too, when its quark
  // stops. The next run numbers each terminal's steps anew.
  useLayoutEffect(
    () => screens.opened(compact ? KEPT_BYTES_COMPACT : KEPT_BYTES),
    [screens, compact],
  );
  useLayoutEffect(() => screens.only(rows), [screens, rows]);
  return screens;
}
