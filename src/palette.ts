// The terminals as Matter's palette lists them: each by its name, with its
// folder beside it, in the order they were opened. Matter fits the text.

import type { PaletteEntry } from "@matter/sdk";
import { Palette } from "@matter/sdk/backend";
import { views } from "../ui/views.js";
import { shortPath } from "./model.js";

export const paletteOf = (
  terminals: readonly { readonly id: string; readonly name: string; readonly cwd: string }[],
  home: string,
): PaletteEntry[] =>
  terminals.map((terminal) => ({
    id: terminal.id,
    title: terminal.name,
    kind: "Terminal",
    detail: shortPath(terminal.cwd, home),
    target: Palette.open(views.terminals, { terminal: terminal.id }),
  }));
