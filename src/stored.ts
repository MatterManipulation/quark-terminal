import * as Schema from "effect/Schema";
import { terminalIdSchema } from "./ids.js";
import { tabsSchema } from "./layout.js";

const savedSchema = Schema.Struct({
  id: terminalIdSchema,
  name: Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(80)),
  /** The person named it: its folder no longer names it. */
  named: Schema.Boolean,
  cwd: Schema.String.check(Schema.isMinCodePoints(1)),
  shell: Schema.String.check(Schema.isMinCodePoints(1)),
  cols: Schema.Finite.check(Schema.isInt()).check(Schema.isGreaterThan(0)),
  rows: Schema.Finite.check(Schema.isInt()).check(Schema.isGreaterThan(0)),
});
export type Saved = typeof savedSchema.Type;

/** `terminals.json`, format 1; another format is refused with its data left as it is. */
export const listSchema = Schema.Struct({
  format: Schema.Literal(1),
  terminals: Schema.Array(savedSchema).check(Schema.isMaxLength(200)),
  tabs: tabsSchema,
});
export type List = typeof listSchema.Type;
