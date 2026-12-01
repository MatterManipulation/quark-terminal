import { defineViews } from "@matter/sdk/window";
import * as Schema from "effect/Schema";
import { terminalIdSchema } from "../src/ids.js";
import { proposeInput, proposeResult } from "../src/model.js";

/** Terminal's one place, its terminals with `terminal` the one in front; and
 * the card under an agent's `propose` call. */
export const views = defineViews({
  terminals: {
    title: "Terminals",
    // One window: an agent's open, Run and the palette move it to the
    // terminal they name instead of opening another.
    oneWindow: true,
    // `new` starts a terminal as the window arrives, once, as Matter's palette asks.
    params: Schema.Struct({
      terminal: Schema.optionalKey(terminalIdSchema),
      new: Schema.optionalKey(Schema.Literal(true)),
    }),
  },
  terminal: { title: "Terminal", gluon: { place: "terminals", param: "terminal" } },
  proposal: {
    title: "Proposed command",
    // Drawn under the call from its start: the proposal while it waits, then
    // how it came out.
    card: { input: proposeInput, result: proposeResult, running: true },
  },
});
