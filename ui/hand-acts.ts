// What the sheets of a terminal in the hand offer in common, its row's and its
// page's: its naming and its end, each with its sign, as every row there has one.

import type { IconName, MenuAction, RenameEntry } from "@matter/ui";

/** An act with its sign: one group of them is a group of the sheet. */
export type HandActs = readonly MenuAction<{ readonly icon: IconName }>[];

/** An ended terminal's row starts it again. */
export const again = (onRestart: () => void): HandActs => [
  { label: "Start again", icon: "restart", onSelect: onRestart },
];

export const handActs = (acts: {
  onRename(): void;
  byAgent: RenameEntry;
  ended: boolean;
  onClose(): void;
}): readonly HandActs[] => [
  [
    { label: "Rename terminal…", icon: "pencil", onSelect: acts.onRename },
    { ...acts.byAgent, icon: "naming" },
  ],
  [
    acts.ended
      ? { label: "Remove from list", icon: "delete", onSelect: acts.onClose, danger: true }
      : { label: "Close terminal", icon: "stop", onSelect: acts.onClose, danger: true },
  ],
];
