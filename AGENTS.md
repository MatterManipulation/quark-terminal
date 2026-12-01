# Terminal

A quark for Matter: the person's terminals, where agents propose commands and the person runs or denies them. `DESIGN.md` records the calls made while building it.

## Working here

- With npm 12 or later (Matter's own is in `<Matter home>/kit/<sha>/bin`) and the installed Matter's `bin` on PATH (`~/.matter/bin` by default): `npm install`, then `npm run validate` (type check, tests, Biome). `npm test` alone while iterating. `matter-quark link` after an npm install or a Matter update.
- The kit is under `node_modules/@matter/<package>/.kit/`: a path the contract names in `src/sdk/` or `src/testing/` is there (the test API is `@matter/testing/.kit/api.ts`).
- Run it in a throwaway Matter, never the person's: `home=$(matter-quark home)`, start Matter on it (macOS: `MATTER_HOME="$home" /Applications/Matter.app/Contents/MacOS/Matter`; Linux: `MATTER_HOME="$home" matter`), then `MATTER_HOME="$home" "$home/bin/matter-quark" dev` installs each change. `"$home/bin/matter-quark" mcp` connects you to that Matter: `matter_window_open` opens the quark, `matter_screenshot` shows you its window. Quit that Matter and remove the home when done.
- Tests of the shells run real zsh and bash (fish and PowerShell when the machine has them) on a real pseudo-terminal through `test/relay.ts`, a stand-in for Matter's `Processes.pty` behind the same service, in homes of their own: no test reads your startup files. `test/fixtures.ts` opens one terminal (`open`), one with no shell for the test's clock (`idle`), or all of Terminal in the test's process (`started`); `test/scripted.ts` runs a scripted program in place of a shell, on the test's clock; `test/quark.test.ts` runs the built quark in Matter's test host.
- Live: `matter-quark dev` reinstalls on each edit, which ends every terminal (they end with Terminal's run).

## Where things are

- `shell/` holds the integration each shell loads after the person's own startup files; `src/marks.ts` owns the protocol it prints and the order it keeps, `src/shells.ts` how each shell is started, `src/dispatch.ts` what a command may be and the clean prompt it runs from.
- One terminal is `src/terminal.ts`, made of the parts in `src/parts.ts`: `src/twin.ts` (xterm headless behind one seam: a write answers the marks, answers and title its text held), `src/running.ts` (a shell from start to end), `src/commands.ts` (what marks do to commands and runs, pure), `src/sending.ts` (a dispatch), `src/panes.ts` (its feed while a pane shows it, what a pane catching up is answered, who sizes it) over `src/log.ts`, and `src/state.ts` (its state and what follows from it).
- `src/terminals.ts` and `src/held.ts` keep the list, each terminal's scope, the screens (`src/screens.ts`) and the tabs (`src/layout.ts`); `src/proposals.ts` the agents' proposals; `src/shell-hook.ts` Run on a chat's shell code block (Matter's `Shell` hook); `src/read.ts` what an agent reads; `src/machine.ts` this computer's home and shells, a service a test replaces. `src/service.ts` declares the service and its tools; `src/index.ts` implements it. `public/` is the contract other quarks use, whose open asks an agent behind it what the open tool asks.
- `ui/` is the window: `TerminalsPlace.tsx` is the place (`place-hooks.ts`: which terminal it is at, opening, closing, the tabs' changes); `Pane.tsx` draws one terminal with xterm.js (`pane-state.ts`: its screen and what feeds it, and the person's tools there; `pane-layers.tsx`: what floats over it; `pane-hooks.ts`: keys, size, links, paste, whether it can be seen; `pane-touch.ts`: a finger scrolling its scrollback; `xterm.ts`: renderer, colours, what it never answers; `pane-screen.ts`: what is drawn and how far along the stream it is), `catch-up.ts` reads the terminal's feed while the pane is in sight and pulls what the pane hasn't drawn, `lane.ts` queues calls that come faster than they answer, `palette.ts` maps Matter's roles to the terminal's colours, `ui/xterm.css` is xterm's stylesheet on Matter's variables.

## What it keeps to

- A mark is trusted only with its run's token, which the shell reads from a file it deletes and never exports. Anything else that looks like a mark is drawn, never acted on.
- A command an agent proposed runs only as the person approved it, from the prompt and folder they saw, as one payload the integration places on an empty line; any drift refuses and leaves their line alone. Nothing is ever sent twice; an outcome Terminal can't see is `unknown`.
- Only the person answers a proposal, by a click on Terminal's card: the window's service, which no agent tool or other quark reaches, names the proposal and the prompt the card showed.
- The backend owns a terminal's size, parsing and answers to the program; windows draw and send keys.
- A window is one computer's Terminal. What opens on the person's own screen or comes from their device (a path's link, a dropped file's path) acts only where `useHere()`: a device's path never reaches another computer's shell.
- A terminal counts as shown only while a feed of it is open, which Matter keeps while a pane in sight reads it: nothing else says a person is looking.

A stored shape that changes raises its version and brings older ones to it after a copy (the contract's A stored shape that changes); data from a newer version, or without one, is refused with its data left as it is.

## How we work

The standards are `node_modules/@matter/sdk/.kit/docs/building-quarks.md`; the contract is `quark-contract.md` beside it, and `matter_quark_guide` is the guide Matter's agent reads. Read the standards before changing code, tests, UI or text, and their Reviewing section before reviewing.

- `main` is what people install, and pushing it publishes. Work on a branch.
- A change in behaviour gets another agent's review before it merges. Fix what a person or an agent would plausibly hit, or what crosses a security boundary; the rest is one line in your report.
- Before "done", look at every surface you touched in a dev Matter, in every state, dark and light, narrow and wide. What a tool call leaves in a conversation is a surface: have an agent use the tools and read its whole reply.
- Agents and people do the same things. Every act on the work has its tool, one act per tool, and a tool's answer names what acts on it next. No tool for what only arranges the person's view. Only approvals stay the person's.
- Less machinery: the smallest change that makes the product true, also against a reviewer's fuller proposal. A rare edge gets a sentence, not code.
- A rebuild keeps what it had. Set the old tools and behaviours beside the new before calling it done, and say which would go.
- Versioned stored shapes. A shape that changes raises its version and brings each older one to it after a copy; a file from a newer version, or without one, is refused unchanged with a coded failure (the contract's A stored shape that changes, and A database of its own).
- No slop. Plain words, one idea per sentence, nothing said twice. An action is a plain verb and its object ("Generate name").
- The README is for someone choosing and using the quark; `AGENTS.md`, `DESIGN.md` and `docs/` are for building it. Tool descriptions, guidance and the skill change in the same commit as the behaviour.
- Never touch the person's own Matter, its home or any quark's data there. Stop only processes you started, by PID. Never print a secret.
- Say "done" or "confirmed" only for what you ran or traced, and say what you didn't run.

### Publishing

Matter's own marketplace (`MatterManipulation/quarks`) lists this repository. People install from `main`; `README.md` and any `screenshots/` make its page. Matter offers an update whenever `main` changes, whatever `version` says: raise the version in the push that publishes.
