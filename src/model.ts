// What the window reads and sends: Terminal's view of its terminals, and the
// stream a pane draws from. Each shape is its schema's; no Node.

import * as Schema from "effect/Schema";
import { COMMAND_BYTES } from "./dispatch.js";
import { terminalIdSchema } from "./ids.js";
import { tabsSchema } from "./layout.js";

const int = Schema.Finite.check(Schema.isInt());
const natural = int.check(Schema.isGreaterThanOrEqualTo(0));

const problemSchema = Schema.Struct({
  message: Schema.String,
  guidance: Schema.optionalKey(Schema.String),
});

/** What a terminal is doing, as its row says. */
const statusSchema = Schema.Union([
  Schema.Struct({ state: Schema.Literal("starting") }),
  Schema.Struct({ state: Schema.Literal("prompt") }),
  /** Its shell runs `command`, a person's line or an agent's. */
  Schema.Struct({ state: Schema.Literal("running"), command: Schema.String }),
  /** A shell without integration: Terminal can't tell what it is doing. */
  Schema.Struct({ state: Schema.Literal("open") }),
  Schema.Struct({ state: Schema.Literal("ended"), how: Schema.String }),
  /** It couldn't start; `problem` says why, in the person's words. */
  Schema.Struct({ state: Schema.Literal("failed"), problem: problemSchema }),
]);
export type Status = typeof statusSchema.Type;

export const rowSchema = Schema.Struct({
  id: terminalIdSchema,
  name: Schema.String,
  cwd: Schema.String,
  /** Its shell's program. */
  shell: Schema.String,
  status: statusSchema,
  /** Its shell's integration loaded: commands are marked and agents may propose. */
  integrated: Schema.Boolean,
  /** Its last command failed. */
  failed: Schema.Boolean,
  /** A long command finished while no pane showed it. */
  unseen: Schema.Boolean,
  /** Its screen is too large to keep or to send a pane that opens it. */
  screenTooLarge: Schema.Boolean,
});
export type TerminalRow = typeof rowSchema.Type;

/** Who asked: an agent's name, and the title of the quark whose agent it is
 * when it is a quark's. */
export const agentSchema = Schema.Struct({
  name: Schema.String,
  quark: Schema.optionalKey(Schema.String),
});
export type Agent = typeof agentSchema.Type;

/** How a person reads who asked: "Claude", or "Claude in Projects". */
export const agentLabel = ({ name, quark }: Agent) => (quark ? `${name} in ${quark}` : name);

/** What an agent proposes, as `propose` takes it and its card shows it. */
export const proposeInput = Schema.Struct({
  terminal: terminalIdSchema,
  command: Schema.String.check(Schema.isMinCodePoints(1))
    .check(Schema.isMaxCodePoints(COMMAND_BYTES))
    .annotate({ description: "Exactly what to run; several lines are fine." }),
  // Kept as written, as Matter keeps the call's input its card is measured by.
  why: Schema.String.check(Schema.isMaxCodePoints(200))
    .check(Schema.makeFilter((why) => why.trim().length > 0))
    .annotate({ description: "One line the person reads: why you want it run." }),
  stays: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      "For a server or watcher: answers after 20 s with what it printed, and it runs on.",
  }),
});
export type ProposeInput = typeof proposeInput.Type;

const run = { run: Schema.String, command: Schema.String };
const printed = {
  output: Schema.String,
  /** What the output leaves out, and how to read it. */
  note: Schema.optionalKey(Schema.String),
  /** What a card kept before `note` says instead: it still draws. */
  truncated: Schema.optionalKey(Schema.Literal(true)),
};
/** The most lines of an output a proposal's card shows, from its end: what
 * the agent reads of a long one too. */
export const SHOWN_LINES = 40;
/** How a proposal came out, as the agent reads it and its card shows it. */
export const proposeResult = Schema.Struct({
  outcome: Schema.Union([
    // Its exit before its output: a failure is read first.
    Schema.Struct({ kind: Schema.Literal("ran"), ...run, exit: int, ...printed }),
    Schema.Struct({ kind: Schema.Literal("interrupted"), ...run, ...printed }),
    Schema.Struct({ kind: Schema.Literal("running"), ...run, ...printed }),
    Schema.Struct({
      kind: Schema.Literal("unknown"),
      ...run,
      ...printed,
      output: Schema.optionalKey(Schema.String),
    }),
    Schema.Struct({ kind: Schema.Literal("denied"), reason: Schema.optionalKey(Schema.String) }),
  ]),
});
export type ProposeAnswer = typeof proposeResult.Type;

/** The commands a terminal remembers, newest kept, in the twin and in each pane. */
export const BLOCKS_KEPT = 1_000;

/** How long a proposal's call waits on its command once it runs, before
 * answering with its run to read later. */
export const RUN_WAIT_MS = 30 * 60_000;
/** The same for one that `stays`: it isn't meant to end. */
export const STAYS_WAIT_MS = 20_000;
/** How long a proposal's call has, the person's time on its card included. */
export const PROPOSE_CALL_MS = 60 * 60_000;
/** How long before its call's end a proposal answers `running` at the latest. */
export const ANSWER_MARGIN_MS = 60_000;

/** A proposal as the window shows it at its terminal's prompt. */
export const proposalSchema = Schema.Struct({
  id: Schema.String,
  terminal: terminalIdSchema,
  agent: agentSchema,
  command: Schema.String,
  why: Schema.String,
  /** The agent's call it answers: the card under that call shows it. */
  call: Schema.optionalKey(Schema.String),
  state: Schema.Union([
    /** For the shell's prompt; `for` is what runs there, when known. */
    Schema.Struct({ state: Schema.Literal("waiting"), for: Schema.optionalKey(Schema.String) }),
    /** Put to the person at the prompt `generation` of the shell's `start`, in
     * `folder`, which their answer names back; `notice` when their own typed
     * line refused it. */
    Schema.Struct({
      state: Schema.Literal("asking"),
      folder: Schema.String,
      start: natural,
      generation: natural,
      notice: Schema.optionalKey(Schema.Literal("line")),
    }),
    /** It was run and hasn't ended. */
    Schema.Struct({ state: Schema.Literal("running") }),
  ]),
});
export type ProposalView = typeof proposalSchema.Type;

/** What a proposed command has printed while it runs, as the card under its
 * call shows it: its line, once the shell runs it, and its last rows. */
export const tailSchema = Schema.Struct({
  command: Schema.optionalKey(Schema.String),
  output: Schema.String,
});
export type Tail = typeof tailSchema.Type;

/** A colour a program chose: its number in the terminal's palette, or its own
 * as `#rrggbb`. */
const cellColorSchema = Schema.Union([
  int.check(Schema.isBetween({ minimum: 0, maximum: 255 })),
  Schema.String,
]);
export type CellColor = typeof cellColorSchema.Type;
const stroke = Schema.optionalKey(Schema.Literal(true));
/** Text of one style in a row. A colour left out is the terminal's own. */
const glimpseRunSchema = Schema.Struct({
  text: Schema.String,
  fg: Schema.optionalKey(cellColorSchema),
  bg: Schema.optionalKey(cellColorSchema),
  bold: stroke,
  dim: stroke,
  italic: stroke,
  underline: stroke,
  strike: stroke,
  inverse: stroke,
});
export type GlimpseRun = typeof glimpseRunSchema.Type;

/** What a terminal shows now, in small: the last rows with something on them,
 * for the person's own list on a phone. */
export const glimpseSchema = Schema.Struct({ rows: Schema.Array(Schema.Array(glimpseRunSchema)) });
export type Glimpse = typeof glimpseSchema.Type;

export const SHELL_CURSORS = ["block", "bar", "underline"] as const;

/** A CSS font family list the person names: names, quotes, commas, spaces. */
export const fontFamilySchema = Schema.Trimmed.check(Schema.isMinCodePoints(1))
  .check(Schema.isMaxCodePoints(200))
  .check(Schema.isPattern(/^[\w\s,.'"-]+$/));

/** What Terminal reads of its settings: Matter's rows (`settings` in
 * `service.ts`, which bound them) and the shell from its own choices. */
export interface Settings {
  readonly fontSize: number;
  /** The person's own font for terminals; null for Matter's code font. Icons
   * their prompt draws come from Terminal's own symbols font behind it. */
  readonly fontFamily: string | null;
  readonly cursor: (typeof SHELL_CURSORS)[number];
  readonly cursorBlink: boolean;
  /** Lines each terminal keeps above its screen. */
  readonly scrollback: number;
  readonly copyOnSelect: boolean;
  /** Draw programs' own colours exactly, even where they read poorly on the
   * theme; otherwise each is nudged to read at 4.5:1 on what it is drawn on. */
  readonly exactColors: boolean;
  /** The shell new terminals start; null for the person's login shell. */
  readonly shell: string | null;
  /** Seconds a command runs before its end is worth a notification. */
  readonly notifyAfter: number;
}

export const DEFAULT_SETTINGS: Settings = {
  fontSize: 13,
  fontFamily: null,
  cursor: "block",
  cursorBlink: true,
  scrollback: 10_000,
  copyOnSelect: false,
  exactColors: false,
  shell: null,
  notifyAfter: 10,
};

/** How a terminal looks, as the windows draw it: every setting but the shell. */
export type Look = Omit<Settings, "shell">;

/** The font a person named in the Font row, as terminals draw it: a family
 * list as `fontFamilySchema` allows, else (empty, or what no font list is)
 * Matter's code font (null). */
export const fontFamilyOf = (named: string): string | null => {
  const family = named.trim();
  return Schema.is(fontFamilySchema)(family) ? family : null;
};

/** `choices.json`: what the person sets on Terminal's own settings page, as
 * its choices are the shells this computer has. Every other setting is one
 * of Matter's rows (`settings` in `service.ts`). */
export const choicesSchema = Schema.Struct({
  shell: Schema.NullOr(
    Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(1_024)),
  ),
});
export type Choices = typeof choicesSchema.Type;
export const DEFAULT_CHOICES: Choices = { shell: null };

/** Every terminal, as the windows draw them. */
export const viewSchema = Schema.Struct({
  terminals: Schema.Array(rowSchema),
  tabs: tabsSchema,
  proposals: Schema.Array(proposalSchema),
  /** The person's home folder, which rows show as `~`. */
  home: Schema.String,
  /** The shells this computer has, the login shell first, for Settings. */
  shells: Schema.Array(Schema.Struct({ program: Schema.String, login: Schema.Boolean })),
});
export type TerminalsView = typeof viewSchema.Type;

/** Where one of a command's marks is in a pane's buffer: lines above the
 * cursor once the text it came with is written (0 or less), and the column. */
const markSchema = Schema.Struct({
  block: int,
  at: Schema.Literals(["prompt", "command", "end"]),
  offset: int,
  x: natural,
});
export type MarkAt = typeof markSchema.Type;

/** A command, as its gutter mark shows it. */
const blockSchema = Schema.Struct({
  id: int,
  cwd: Schema.String,
  /** Its line; absent until the shell runs one. */
  command: Schema.optionalKey(Schema.String),
  exit: Schema.optionalKey(int),
  /** The agent that proposed it. */
  by: Schema.optionalKey(agentSchema),
});
export type BlockInfo = typeof blockSchema.Type;

const marks = Schema.Array(markSchema);
const blocks = Schema.Array(blockSchema);

/** One step of a terminal's stream, numbered: printed text with the marks it
 * held and the commands they changed, a new size, or the screen cleared. */
const stepSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("printed"),
    seq: natural,
    data: Schema.String,
    marks,
    blocks,
  }),
  Schema.Struct({ kind: Schema.Literal("resize"), seq: natural, cols: natural, rows: natural }),
  Schema.Struct({ kind: Schema.Literal("clear"), seq: natural }),
]);
export type Step = typeof stepSchema.Type;

/** What a pane draws from as it catches up: the whole screen to start or
 * after a gap, else the steps since. */
export const pullSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("snapshot"),
    seq: natural,
    cols: natural,
    rows: natural,
    /** The screen to draw, or null while it is too large to send: the pane
     * shows that and takes no keys until a later snapshot has one. */
    data: Schema.NullOr(Schema.String),
    marks,
    blocks,
  }),
  Schema.Struct({ kind: Schema.Literal("steps"), steps: Schema.Array(stepSchema) }),
]);
export type Pull = typeof pullSchema.Type;

/** What a window reads of a terminal while a pane shows it: how far its
 * stream has gone, the pane that sizes it, if one does, and the steps since
 * the feed before, when little was printed since the last pause. */
export const feedSchema = Schema.Struct({
  seq: natural,
  owner: Schema.NullOr(Schema.String),
  steps: Schema.Array(stepSchema),
});
export type Feed = typeof feedSchema.Type;

/** A folder as people read it: under their home as `~`. */
export function shortPath(path: string, home: string): string {
  if (home && (path === home || path.startsWith(`${home}/`) || path.startsWith(`${home}\\`)))
    return `~${path.slice(home.length)}`;
  return path;
}

/** A command's line as one line of a notification or a list. */
export const oneLine = (text: string, max = 60) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
