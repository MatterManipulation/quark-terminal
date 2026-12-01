// Where a proposal's card goes in its pane: one rule, from the prompt's place,
// the card's height, the pane's room and what floats at the pane's top.

/** The room kept between a proposal's card and what it must not cover. */
const GAP = 6;
const EDGE = 8;

/** Where a proposal's card goes in its pane, in pixels from its top: under
 * the prompt's row when it fits there, else over it, and never above
 * `clear`, the bottom of what floats at the pane's top. */
export function cardTop(at: {
  prompt: number;
  row: number;
  card: number;
  room: number;
  clear: number;
}): number {
  const below = Math.max(at.prompt + at.row + GAP, at.clear);
  if (below + at.card <= at.room - EDGE) return below;
  return Math.max(at.clear, at.prompt - at.card - GAP);
}

/** The `clear` under `over`, what floats at the pane's top when there is
 * one (the find bar while it is open), else the pane's own edge. */
export const clearUnder = (over: HTMLElement | null) =>
  over ? over.offsetTop + over.offsetHeight + GAP : EDGE;
