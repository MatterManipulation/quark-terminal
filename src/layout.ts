// Tabs and the splits inside them, as plain values: the backend keeps them,
// the window reads them, and both by this one schema. No Node, no DOM.

import * as Schema from "effect/Schema";
import { terminalIdSchema } from "./ids.js";

/** A tab: one terminal, or a split of two or more, each child with its share
 * of the split's space. */
export type Layout =
  | { readonly terminal: string }
  | { readonly split: "right" | "down"; readonly children: readonly Child[] };
export interface Child {
  readonly layout: Layout;
  /** Its part of the split, from 0 to 1; a split's children's shares add up to 1. */
  readonly share: number;
}

/** A layout made anew, which a state's draft takes: none of it is another's. */
export type Made =
  | { terminal: string }
  | { split: "right" | "down"; children: { layout: Made; share: number }[] };

/** How deep splits nest in a tab, how many children a split has, and how many tabs there are. */
export const SPLIT_DEPTH = 4;
export const SPLIT_CHILDREN = 8;
export const TABS_MAX = 32;

const depthOf = (layout: Layout): number =>
  "terminal" in layout ? 0 : 1 + Math.max(...layout.children.map((child) => depthOf(child.layout)));

const shareSchema = Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(1));

export const layoutSchema: Schema.Codec<Layout> = Schema.suspend(() =>
  Schema.Union([
    Schema.Struct({ terminal: terminalIdSchema }),
    Schema.Struct({
      split: Schema.Literals(["right", "down"]),
      children: Schema.Array(Schema.Struct({ layout: layoutSchema, share: shareSchema })).check(
        Schema.isMinLength(2),
        Schema.isMaxLength(SPLIT_CHILDREN),
      ),
    }),
  ]),
);
export const tabsSchema = Schema.Array(layoutSchema).check(
  Schema.isMaxLength(TABS_MAX),
  Schema.makeFilter((tabs) => tabs.every((tab) => depthOf(tab) <= SPLIT_DEPTH)),
);

/** One change the person makes to the tabs, named by the terminals it is
 * about, so it means the same whatever else changed since they looked. A tab
 * is named by any terminal it shows. */
export const arrangementSchema = Schema.Union([
  /** A terminal no tab shows gets one of its own. */
  Schema.Struct({ kind: Schema.Literal("show"), terminal: terminalIdSchema }),
  /** A tab goes; its terminals keep running. */
  Schema.Struct({ kind: Schema.Literal("hide"), tab: terminalIdSchema }),
  /** A tab takes another's place in the row. */
  Schema.Struct({ kind: Schema.Literal("move"), tab: terminalIdSchema, onto: terminalIdSchema }),
  /** The split at `path` (indexes from the tab down) gets new shares. */
  Schema.Struct({
    kind: Schema.Literal("share"),
    tab: terminalIdSchema,
    path: Schema.Array(
      Schema.Finite.check(
        Schema.isInt(),
        Schema.isBetween({ minimum: 0, maximum: SPLIT_CHILDREN }),
      ),
    ).check(Schema.isMaxLength(SPLIT_DEPTH)),
    shares: Schema.Array(shareSchema).check(Schema.isMaxLength(SPLIT_CHILDREN)),
  }),
]);
export type Arrangement = typeof arrangementSchema.Type;

/** The terminals a tab shows, in reading order. */
export function terminalsOf(layout: Layout): string[] {
  return "terminal" in layout
    ? [layout.terminal]
    : layout.children.flatMap((child) => terminalsOf(child.layout));
}

/** The tab showing `id`, or -1. */
export const tabOf = (tabs: readonly Layout[], id: string) =>
  tabs.findIndex((tab) => terminalsOf(tab).includes(id));

/** Where a window goes once `closed`, the terminal it was at, is closed:
 * another terminal of its tab, else one of the tab before. */
export function afterClosing(tabs: readonly Layout[], closed: string): string | undefined {
  const at = tabOf(tabs, closed);
  const other = (tab: Layout | undefined) =>
    tab ? terminalsOf(tab).find((id) => id !== closed) : undefined;
  return other(tabs[at]) ?? other(tabs[at - 1]);
}

/** `layout` made anew. */
export const made = (layout: Layout): Made =>
  "terminal" in layout
    ? { terminal: layout.terminal }
    : {
        split: layout.split,
        children: layout.children.map((child) => ({
          layout: made(child.layout),
          share: child.share,
        })),
      };

/** `tabs` after `change`; one about a terminal no tab shows changes nothing. */
export function arranged(tabs: readonly Layout[], change: Arrangement): Made[] {
  if (change.kind === "show") return showing(tabs, change.terminal);
  const at = tabOf(tabs, change.tab);
  if (at < 0) return tabs.map(made);
  switch (change.kind) {
    case "hide":
      return tabs.filter((_, index) => index !== at).map(made);
    case "move":
      return moved(tabs, at, tabOf(tabs, change.onto));
    case "share":
      return tabs.map((tab, index) =>
        index === at ? resized(tab, change.path, change.shares) : made(tab),
      );
  }
}

/** A tab with a terminal taken out: a split left with one child becomes it,
 * and the others share the space it had. */
export function without(layout: Layout, id: string): Made[] {
  if ("terminal" in layout) return layout.terminal === id ? [] : [made(layout)];
  const kept = layout.children.flatMap((child) =>
    without(child.layout, id).map((each) => ({ layout: each, share: child.share })),
  );
  const [only] = kept;
  if (!only) return [];
  if (kept.length === 1) return [only.layout];
  const total = kept.reduce((sum, each) => sum + each.share, 0);
  return [
    {
      split: layout.split,
      children: kept.map((each) => ({ layout: each.layout, share: each.share / total })),
    },
  ];
}

/** Tabs with `id` taken out of whichever shows it. */
export const withoutTerminal = (tabs: readonly Layout[], id: string) =>
  tabs.flatMap((tab) => without(tab, id));

/** Tabs that show `id`: as they are when one does, else with a tab of its own. */
export const showing = (tabs: readonly Layout[], id: string): Made[] =>
  tabOf(tabs, id) >= 0 ? tabs.map(made) : [...tabs.map(made), { terminal: id }];

/**
 * `layout` with `added` beside `target`, to its right or below it: into the
 * split `target` is already in when that splits the same way, its share
 * halved with its new neighbour, else in a new split of the two.
 */
export function splitBeside(
  layout: Layout,
  target: string,
  added: string,
  direction: "right" | "down",
): Made {
  if ("terminal" in layout)
    return layout.terminal === target
      ? {
          split: direction,
          children: [
            { layout: made(layout), share: 0.5 },
            { layout: { terminal: added }, share: 0.5 },
          ],
        }
      : made(layout);
  const at = layout.children.findIndex(
    (child) => "terminal" in child.layout && child.layout.terminal === target,
  );
  const child = layout.children[at];
  if (child && layout.split === direction) {
    const half = child.share / 2;
    return {
      split: layout.split,
      children: [
        ...layout.children.slice(0, at).map(madeChild),
        { layout: made(child.layout), share: half },
        { layout: { terminal: added }, share: half },
        ...layout.children.slice(at + 1).map(madeChild),
      ],
    };
  }
  return {
    split: layout.split,
    children: layout.children.map((each) => ({
      layout: splitBeside(each.layout, target, added, direction),
      share: each.share,
    })),
  };
}

const madeChild = (child: Child) => ({ layout: made(child.layout), share: child.share });

/** `tabs` with `id` in a tab of its own, or split `beside` a terminal a tab shows. */
export function tabsWith(
  tabs: readonly Layout[],
  id: string,
  beside: { readonly terminal: string; readonly split: "right" | "down" } | undefined,
): Made[] {
  const at = beside ? tabOf(tabs, beside.terminal) : -1;
  if (!beside || at < 0) return [...tabs.map(made), { terminal: id }];
  return tabs.map((tab, index) =>
    index === at ? splitBeside(tab, beside.terminal, id, beside.split) : made(tab),
  );
}

/** The split at `path` (indexes from the tab down) given new `shares`. */
export function resized(layout: Layout, path: readonly number[], shares: readonly number[]): Made {
  if ("terminal" in layout) return made(layout);
  const [head, ...rest] = path;
  return {
    split: layout.split,
    children: layout.children.map((child, index) =>
      head === undefined
        ? { layout: made(child.layout), share: shares[index] ?? child.share }
        : {
            layout: index === head ? resized(child.layout, rest, shares) : made(child.layout),
            share: child.share,
          },
    ),
  };
}

/** Tabs with the one at `from` moved to `to`; as they are when either isn't one. */
export function moved(tabs: readonly Layout[], from: number, to: number): Made[] {
  const out = tabs.map(made);
  if (to < 0) return out;
  const [tab] = out.splice(from, 1);
  if (!tab) return out;
  out.splice(Math.max(0, Math.min(to, out.length)), 0, tab);
  return out;
}
