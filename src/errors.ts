// Every way Terminal refuses, each a class that owns its words: a call site
// passes only what it knows, and each method lists the ones it can fail with.

import { CodedError } from "@matter/sdk";
import * as Schema from "effect/Schema";
import { COMMAND_BYTES, NOT_RUN, NOT_RUN_REASONS } from "./dispatch.js";

export {
  FolderNotFound,
  PermissionOff,
  ShellChanged,
  ShellNotFound,
  TooManyTabs,
  TooManyTerminals,
} from "../public/errors.js";

export class TerminalNotFound extends CodedError<TerminalNotFound>()("TERMINAL_NOT_FOUND", {
  message: "There's no terminal with that ID.",
  agentGuidance: "List the terminals with matter_terminal_list, or open one.",
}) {}

export class TerminalEnded extends CodedError<TerminalEnded>()("TERMINAL_ENDED", {
  message: "This terminal has ended.",
  guidance: "Start it again, or open a new terminal.",
  agentGuidance: "Open another with matter_terminal_open, or ask the person to start it again.",
}) {}

/** Its folder went while it was ended: the person chooses another, never Terminal. */
export class FolderGone extends CodedError<FolderGone>()("FOLDER_GONE", {
  fields: { cwd: Schema.String },
  message: ({ cwd }) => `The folder this terminal was in is gone: ${cwd}`,
  guidance: "Choose another folder for it.",
}) {}

export class SplitFull extends CodedError<SplitFull>()("SPLIT_FULL", {
  message: "This terminal can't be split that way any further.",
  guidance: "Split another terminal, or open the new one in a tab of its own.",
}) {}

/** `problem` is `commandProblem`'s line, which the card shows as it's typed. */
export class CommandRefused extends CodedError<CommandRefused>()("COMMAND_REFUSED", {
  fields: { problem: Schema.String },
  message: ({ problem }) => problem,
  agentGuidance: `Propose it within ${COMMAND_BYTES / 1_024} KB and without control characters; a longer script goes in a file the command runs.`,
}) {}

export class ShellNotIntegrated extends CodedError<ShellNotIntegrated>()("SHELL_NOT_INTEGRATED", {
  message: "This terminal's shell can't take proposed commands.",
  agentGuidance:
    "Ask the person to run it in that terminal themselves. The shell a terminal runs is theirs to choose, in Terminal's settings.",
}) {}

export class TooManyProposals extends CodedError<TooManyProposals>()("TOO_MANY_PROPOSALS", {
  message: "That terminal already has proposals waiting.",
  agentGuidance: "Wait for the person to answer them, then propose again.",
}) {}

export class ProposalGone extends CodedError<ProposalGone>()("PROPOSAL_GONE", {
  message: "That proposal is no longer waiting.",
}) {}

export class NotAtPrompt extends CodedError<NotAtPrompt>()("NOT_AT_PROMPT", {
  message: "The terminal isn't at its prompt.",
  guidance: "Wait for what runs there to finish, then run it.",
}) {}

export class PromptMoved extends CodedError<PromptMoved>()("PROMPT_MOVED", {
  message: "The prompt changed since you looked.",
  guidance: "Check the command and its folder again, then run it.",
}) {}

/** Nothing ran: `why` is one of `NOT_RUN`'s reasons, which owns the words. */
export class NotRun extends CodedError<NotRun>()("NOT_RUN", {
  fields: { why: Schema.Literals(NOT_RUN_REASONS) },
  message: ({ why }) => NOT_RUN[why].message,
  guidance: "Wait for a clean prompt, then run it again.",
  agentGuidance: "Nothing ran. Propose it again if it's still needed.",
}) {}

export class RunUnknown extends CodedError<RunUnknown>()("RUN_UNKNOWN", {
  message: "The shell didn't say whether it ran.",
  guidance: "Look at the terminal before running it again.",
}) {}

export class RunNotFound extends CodedError<RunNotFound>()("RUN_NOT_FOUND", {
  message: "That terminal has no run with that ID.",
  agentGuidance: "Use the run a propose answer gave, in the terminal it ran in.",
}) {}

export class CommandNotFound extends CodedError<CommandNotFound>()("COMMAND_NOT_FOUND", {
  message: "That terminal hasn't that many finished commands in view.",
  agentGuidance: "Read the terminal's text instead.",
}) {}

export class CommandGone extends CodedError<CommandGone>()("COMMAND_GONE", {
  message: "That command is no longer in the terminal.",
}) {}
