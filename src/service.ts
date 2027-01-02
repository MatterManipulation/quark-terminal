// What Terminal's windows and agents ask of it: its one service, declared
// once, with the replicated view of every terminal.

import {
  defineCommands,
  defineService,
  defineSettings,
  GenerateFailure,
  QUARK_LIMITS,
  Setting,
} from "@matter/sdk";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { openErrors } from "../public/errors.js";
import { views } from "../ui/views.js";
import { COMMAND_BYTES } from "./dispatch.js";
import {
  CommandGone,
  CommandNotFound,
  CommandRefused,
  FolderGone,
  FolderNotFound,
  NotAtPrompt,
  NotRun,
  PermissionOff,
  PromptMoved,
  ProposalGone,
  RunNotFound,
  RunUnknown,
  ShellNotFound,
  ShellNotIntegrated,
  SplitFull,
  TerminalEnded,
  TerminalNotFound,
  TooManyProposals,
  TooManyTabs,
  TooManyTerminals,
} from "./errors.js";
import { paneSchema, terminalIdSchema } from "./ids.js";
import { arrangementSchema } from "./layout.js";
import {
  choicesSchema,
  DEFAULT_SETTINGS,
  feedSchema,
  glimpseSchema,
  PROPOSE_CALL_MS,
  proposeInput,
  proposeResult,
  pullSchema,
  tailSchema,
  viewSchema,
} from "./model.js";
import { listSchema } from "./stored.js";

/** Terminal's settings as Matter's rows, on its Settings tab and in Settings
 * search. Each is named as the field of the `settings.json` Terminal kept
 * before, so a person's file reads as these rows as it is. The shell, chosen
 * among those this computer has, stays on Terminal's own page
 * (`choices.json`). */
export const settings = defineSettings({
  fontFamily: Setting.text({
    title: "Font",
    help: "Leave empty for Matter's code font.",
    synonyms: ["typeface", "font family"],
    maxLength: 200,
    default: "",
  }),
  fontSize: Setting.number({
    title: "Font size",
    help: "In points.",
    synonyms: ["text size"],
    min: 9,
    max: 24,
    step: 1,
    default: DEFAULT_SETTINGS.fontSize,
  }),
  cursor: Setting.select({
    title: "Cursor",
    help: "",
    options: [
      { value: "block", label: "Block" },
      { value: "bar", label: "Bar" },
      { value: "underline", label: "Underline" },
    ],
    default: DEFAULT_SETTINGS.cursor,
  }),
  cursorBlink: Setting.toggle({
    title: "Blink the cursor",
    help: "Blinks in the active terminal.",
    default: DEFAULT_SETTINGS.cursorBlink,
  }),
  copyOnSelect: Setting.toggle({
    title: "Copy text as you select it",
    help: "",
    synonyms: ["clipboard"],
    default: DEFAULT_SETTINGS.copyOnSelect,
  }),
  exactColors: Setting.toggle({
    title: "Keep programs' exact colours",
    help: "When off, colours that are hard to read in this theme are adjusted.",
    synonyms: ["contrast", "colors"],
    default: DEFAULT_SETTINGS.exactColors,
  }),
  scrollback: Setting.number({
    title: "Lines you can scroll back",
    help: "More lines use more memory.",
    synonyms: ["history", "buffer"],
    min: 1_000,
    max: 50_000,
    step: 1_000,
    default: DEFAULT_SETTINGS.scrollback,
  }),
  notifyAfter: Setting.number({
    title: "Tell me when a command ends after this many seconds",
    help: "Only when you weren't looking at its terminal.",
    synonyms: ["notification", "notify"],
    min: 1,
    max: 3_600,
    step: 1,
    default: DEFAULT_SETTINGS.notifyAfter,
  }),
});

const int = Schema.Finite.check(Schema.isInt());
const natural = int.check(Schema.isGreaterThanOrEqualTo(0));
const path = Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(4_096));
export const nameSchema = Schema.Trimmed.check(Schema.isMinCodePoints(1)).check(
  Schema.isMaxCodePoints(80),
);
const proposalId = Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(64));
const id = { id: terminalIdSchema };
const pane = { ...id, pane: paneSchema };
const block = { ...id, block: int.check(Schema.isGreaterThan(0)) };

/** Lines `read` answers by default, and at most. */
export const READ_LINES = 60;
const READ_LINES_MAX = 2_000;

export const terminalsService = defineService("terminals", {
  /** Every terminal, as the windows draw them. */
  view: viewSchema,
  /** `terminals.json` and `choices.json`, as kept. */
  saved: listSchema,
  choices: choicesSchema,

  list: {
    output: Schema.Struct({
      terminals: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          name: Schema.String,
          folder: Schema.String,
          shell: Schema.String,
          state: Schema.String,
          /** Proposals waiting there. */
          waiting: Schema.optionalKey(natural),
          /** Its last command failed. */
          failed: Schema.optionalKey(Schema.Literal(true)),
        }),
      ),
    }),
    permission: "read",
    tool: {
      title: "List terminals",
      description:
        "Lists the person's terminals: each one's id, name, folder, shell, state and the proposals waiting there. Start here to choose the terminal to propose a command in or to read.",
      read: true,
    },
  },
  open: {
    errors: openErrors,
    input: {
      cwd: Schema.optionalKey(path).annotate({ description: "An absolute folder path." }),
      name: Schema.optionalKey(nameSchema).annotate({
        description: "Its name in the sidebar; the folder's when left out.",
      }),
    },
    output: Schema.Struct({ id: Schema.String, folder: Schema.String, shell: Schema.String }),
    permission: "propose",
    tool: {
      title: "Open a terminal",
      asks: true,
      description:
        "Asks the person to approve the shell and folder, then opens a terminal in `cwd` (their home when left out) and brings it into view. Answers its id, for `propose` and `read`.",
    },
  },
  propose: {
    errors: [
      TerminalNotFound,
      TerminalEnded,
      CommandRefused,
      TooManyProposals,
      NotRun,
      ShellNotIntegrated,
      PermissionOff,
    ],
    input: proposeInput.fields,
    output: proposeResult,
    permission: "propose",
    timeout: PROPOSE_CALL_MS,
    tool: {
      title: "Propose a command",
      asks: true,
      description:
        "Puts one command to the person at their terminal's prompt with your reason: they run it, edit it or deny it, and you hear how it went once it ends. For what they should see run or approve, one command at a time.",
      card: views.proposal,
    },
  },
  read: {
    errors: [TerminalNotFound, RunNotFound, CommandNotFound],
    input: {
      terminal: terminalIdSchema,
      lines: Schema.optionalKey(
        int.check(Schema.isBetween({ minimum: 1, maximum: READ_LINES_MAX })),
      ).annotate({
        description: `How many rows of the terminal's text, from its end. Leave it out first: the last ${READ_LINES} come with the commands to read.`,
      }),
      before: Schema.optionalKey(natural).annotate({
        description: "To page up: the `before` an answer gave.",
      }),
      find: Schema.optionalKey(
        Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(200)),
      ).annotate({
        description:
          "Only the lines holding this text, in any case, and those around them; `a|b` for either.",
      }),
      run: Schema.optionalKey(proposalId).annotate({
        description: "The run id returned by propose.",
      }),
      command: Schema.optionalKey(
        int.check(Schema.isBetween({ minimum: 1, maximum: 1_000 })),
      ).annotate({
        description: "A finished command: 1 the latest, 2 the one before, and so on.",
      }),
    },
    output: Schema.Union([
      Schema.Struct({
        text: Schema.String,
        more: Schema.optionalKey(Schema.Struct({ before: natural })),
        /** Its latest finished commands, as `command` numbers them. */
        commands: Schema.optionalKey(Schema.Array(Schema.String)),
        note: Schema.optionalKey(Schema.String),
      }),
      Schema.Struct({
        run: Schema.optionalKey(Schema.String),
        command: Schema.optionalKey(Schema.String),
        state: Schema.Literals(["running", "ended", "unknown", "refused"]),
        exit: Schema.optionalKey(int),
        output: Schema.optionalKey(Schema.String),
        note: Schema.optionalKey(Schema.String),
      }),
    ]),
    permission: "read",
    tool: {
      title: "Read a terminal",
      description:
        "Reads a terminal's latest text and the commands that ran there, or one command's exit status and output; `find` gives only the lines you look for.",
      read: true,
    },
  },

  /** Opens a terminal in the folder of `from` (where its shell is now), else
   * the home folder, as the person's own: it asks nothing. In a tab of its
   * own, or with `split`, beside `from` in its tab. */
  create: {
    errors: [TooManyTerminals, ShellNotFound, SplitFull, TooManyTabs],
    input: {
      from: Schema.optionalKey(terminalIdSchema),
      split: Schema.optionalKey(Schema.Literals(["right", "down"])),
    },
    output: Schema.Struct({ id: Schema.String }),
  },
  /** Ends a running terminal and takes it off the list, or takes off an ended one. */
  close: { input: id },
  /** Starts an ended terminal's shell again, in its folder or `cwd`, under its old screen. */
  restart: {
    errors: [TerminalNotFound, FolderGone, FolderNotFound, TooManyTerminals, ShellNotFound],
    input: { ...id, cwd: Schema.optionalKey(path) },
  },
  /** Takes every ended terminal off the list, with its screen. */
  clearEnded: {},
  rename: { errors: [TerminalNotFound], input: { ...id, name: nameSchema } },
  /** Generate name: the person's Quick answers model's name for a terminal,
   * from its folder, its shell and what it last ran, kept by `rename`. */
  nameTerminal: {
    errors: [TerminalNotFound, ...GenerateFailure.members],
    input: id,
    output: Schema.String,
    // Past three answers waiting, a quick answer can wait four and a half minutes.
    timeout: "5 minutes",
  },
  /** One change to the tabs and splits every Terminal window shows. */
  arrange: { errors: [TooManyTabs], input: { change: arrangementSchema } },

  /** What a window reads of a terminal while a pane shows it: open from the
   * first pane reading it to shortly after the last has gone, and the
   * terminal shown meanwhile (`panes.ts`). */
  feed: { input: id, state: feedSchema, errors: [TerminalNotFound] },
  /** What a terminal shows now, in small, for its row in a phone's list: read
   * while the row is in view or near it, which shows no terminal (`glimpse.ts`). */
  glimpse: { input: id, state: glimpseSchema, errors: [TerminalNotFound] },
  /** A pane catching up, answered at once: the whole screen to start or
   * after a gap, then the steps after `after`. */
  pull: {
    errors: [TerminalNotFound],
    input: { ...id, after: Schema.optionalKey(natural) },
    output: pullSchema,
  },
  /** A pane couldn't draw what it pulled: written to Terminal's log, which a
   * window can't reach by itself. */
  drawFailed: {
    input: { ...id, message: Schema.String.check(Schema.isMaxCodePoints(2_000)) },
  },
  /** The person's keys from a pane, which then sizes the terminal. */
  input: {
    errors: [TerminalNotFound, TerminalEnded],
    input: {
      ...pane,
      data: Schema.String.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(256 * 1024)),
    },
  },
  /** A pane's size; ignored (`false`) while another pane showing it sizes it. */
  resize: {
    errors: [TerminalNotFound],
    input: {
      ...pane,
      cols: int.check(Schema.isBetween({ minimum: 2, maximum: QUARK_LIMITS.ptyCells.max })),
      rows: int.check(
        Schema.isBetween({
          minimum: QUARK_LIMITS.ptyCells.min,
          maximum: QUARK_LIMITS.ptyCells.max,
        }),
      ),
    },
    output: Schema.Boolean,
  },
  /** The pane the person works in sizes the terminal from now on. */
  claim: { errors: [TerminalNotFound], input: pane },
  /** Clears the screen and scrollback. */
  clear: { errors: [TerminalNotFound], input: id },
  /** What a command printed, for Copy output. */
  output: {
    errors: [TerminalNotFound, CommandGone],
    input: block,
    output: Schema.Struct({ output: Schema.String }),
  },
  /** Runs a finished command again from the prompt, as the person's own. */
  rerun: {
    errors: [TerminalNotFound, CommandGone, NotAtPrompt, NotRun, RunUnknown],
    input: block,
  },
  /** Of the paths a line shows, those on disk, resolved from `cwd`. */
  paths: {
    input: { cwd: path, candidates: Schema.Array(path).check(Schema.isMaxLength(24)) },
    output: Schema.Array(
      Schema.Struct({ text: Schema.String, path: Schema.String, directory: Schema.Boolean }),
    ),
  },

  /** What proposal `run` has printed while it runs, read from its terminal
   * while the card under its call shows it (`tail.ts`). */
  tail: {
    input: { terminal: terminalIdSchema, run: proposalId },
    state: tailSchema,
    errors: [TerminalNotFound],
  },
  /** The person runs a proposal, as shown or as they edited it, at the prompt
   * and folder their card showed. */
  approve: {
    errors: [ProposalGone, NotAtPrompt, PromptMoved, CommandRefused, TerminalEnded],
    input: {
      proposal: proposalId,
      command: Schema.String.check(Schema.isMinCodePoints(1)).check(
        Schema.isMaxCodePoints(COMMAND_BYTES),
      ),
      start: natural,
      generation: natural,
      cwd: path,
    },
  },
  /** The person denies a proposal, with their reason for the agent. */
  deny: {
    input: {
      proposal: proposalId,
      reason: Schema.optionalKey(Schema.Trimmed.check(Schema.isMaxCodePoints(1_000))),
    },
  },
  /** The person's choices on Terminal's own settings page (`choices.json`). */
  configure: { input: choicesSchema.mapFields(Struct.map(Schema.optionalKey)).fields },
});

export const commands = defineCommands({
  splitRight: { title: "Split right", keys: [], inFields: true },
  splitDown: { title: "Split down", keys: [], inFields: true },
  find: { title: "Find in terminal", keys: [], inFields: true },
  newTerminal: {
    title: "New terminal",
    keys: [],
    inFields: true,
    open: { view: views.terminals, params: { new: true } },
  },
});
