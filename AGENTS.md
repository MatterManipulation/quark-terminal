# Terminal

Terminals where agents propose commands and the person runs or denies them. Code, types, Biome, and tests are the reference.

- **No agent-facing prose docs:** do not create or expand `AGENTS.md`, `DESIGN.md`, or internal `docs/` maps or checklists without checking with Alex first.

## Working here

- With npm 12+ and `~/.matter/bin` on `PATH`: `npm install`, `npm run validate` (`npm test` while iterating; `matter-quark link` after installs or Matter updates). Kit docs live under `node_modules/@matter/sdk/.kit/docs/` (`quark-contract.md`, `building-quarks.md`).
- **Throwaway Matter only:** `home=$(matter-quark home)`, start Matter with `MATTER_HOME="$home"`, then `MATTER_HOME="$home" "$home/bin/matter-quark" dev` and `"$home/bin/matter-quark" mcp`. Note `matter-quark dev` reinstalls end all running terminals. Never touch `~/.matter` or the person's Matter; stop only processes you started, by PID; never print secrets.
- **Tests:** shell tests run real zsh/bash (fish/PowerShell if installed) on real PTYs in isolated homes via `test/relay.ts`.

## Non-obvious traps

- Shell marks (`src/marks.ts`) are trusted only with their run's token (read from a file the shell deletes and never exports); any other mark-like output is rendered only.
- Proposed agent commands execute only after the person approves via the window's card, from the exact approved prompt and folder (any drift refuses); unseen outcomes are `unknown`.
- Device paths and dropped-file links act only where `useHere()` — never pass a local device path into another computer's shell.
- Contract for other quarks lives in `public/`.

## Git and publishing

- Work on a branch; commit locally, push only when asked. Keep tool descriptions, failure guidance, and `skills/` updated with behavior changes.
- `MatterManipulation/quarks` pins a commit: raise `version`, merge to `main`, then move the pin.
