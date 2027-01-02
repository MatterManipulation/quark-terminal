---
name: terminal
description: Use to run a command in one of the person's own terminals, where they watch it and approve it first: when they want to see it run, it runs long, or it needs their shell's environment, credentials or session. Also to read what a terminal shows.
---

# The person's terminals

Terminal holds the person's own shells. A command you propose there is theirs: it runs only once they approve it at the prompt, typed into their shell where they can see it, with their environment and credentials. Use your own shell for everything else (reading files, quick checks the person doesn't need to watch).

1. `matter_terminal_list` names the terminals: id, folder, shell and state (`at prompt`, `running <command>`, `open` while it starts or when its shell has no integration, `ended`, or `couldn't start: <why>`). Pick the one in the right folder, or `matter_terminal_open` one (the person approves its shell and folder on a card; answer its id).
2. `matter_terminal_propose` one command with a one-line `why` the person reads. It waits for them, then for the command to end (with `stays`, for a server or watcher, 20 s), and answers how it went: the command as run (they may have edited it), its exit status and its output, a long one by its last lines, with a `note` of how to read the rest (don't run it again for that). Read that answer before proposing the next: one command at a time, each one a step they can follow. Chains joined by `&&` count as one when they belong together.
3. Its `outcome.kind` says how: `denied` carries their reason when they gave one: don't propose the same thing again; tell them what you wanted and why, in plain words. `interrupted` means they stopped it. `running` means it is still going (after 20 s with `stays`, else 30 minutes, or as the call's hour runs out): `matter_terminal_read` with its `run` later. `unknown` means the terminal can't tell whether it ran: read the terminal before deciding anything. NOT_RUN means nothing ran.
4. `matter_terminal_read` shows a terminal's latest text and the `commands` that ran there, or one command by `run` or by `command` (its number there, 1 the latest): its output, its `state` (`running`, `ended` with its `exit`, `unknown` when the terminal can't tell whether it ran, or `refused` when it didn't run). `find` gives only the lines holding some text, `before` pages up. The person allows reading separately.

The person may not code. When you say what a command did, say it in their words: what changed, what failed, what they can do. A shell without Terminal's integration (sh, cmd, bash with ble.sh, or one whose startup hands over to another shell) refuses proposals; say so and ask them to run it there themselves. In a PowerShell terminal on macOS or Linux, an approved command can be lost (`unknown`): propose in a terminal running bash, zsh or fish when there is one, else tell the person and let them choose (Terminal's settings page sets the shell) or run it themselves.

Terminal offers each terminal as a `terminal` gluon. Its item ID is the same terminal ID used by `matter_terminal_read` and `matter_terminal_propose`; a held pane and Terminal’s window share that shell.
