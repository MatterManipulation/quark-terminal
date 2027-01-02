<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/icon-dark.svg">
    <img src=".github/readme/icon-light.svg" width="72" height="72" alt="">
  </picture>
</p>

<h1 align="center">Terminal</h1>

<p align="center">
  Terminals where agents suggest commands, and you run, edit or deny each one.<br>
  A quark for <a href="https://mattermanipulation.com">Matter</a>: get it in Matter’s <b>Marketplace</b>.
</p>

<p align="center">
  <img src=".github/readme/command-to-review.png" alt="A telemetry terminal at its prompt, and under it Claude asking to run npm test because Lin wants to know whether the ring buffer survives the 16-bit wrap, with Deny, Edit and Run">
</p>

Your agent proposes a shell command and tells you why. Nothing runs until you choose, and the agent hears how it went.

## Answer an agent's suggestion

The command appears at the prompt with the agent's reason, and on a card under the agent's request in its conversation. Choose **Run**, **Edit** or **Deny** in either place.

![Claude's card at the telemetry prompt: its reason, the command npm test, the folder it runs in, and Deny, Edit and Run](screenshots/1-command-to-review.png)

While it runs, the prompt's card gives way to its output, and the conversation's card shows its last lines. The agent receives the result.

![npm test has run at the telemetry prompt: three tests pass, none fail](screenshots/2-command-result.png)

**Edit** opens the command for you to change before it runs. Enter runs your version, and Escape goes back.

![The agent's npm run replay, edited to npm run --silent replay piped through grep for the primary-to-relay handoffs, with Run edited](screenshots/3-edit-a-command.png)

**Deny** takes a reason for the agent, if you want to give one. The command never runs.

![Claude asks to run git push origin main; the person denies it and tells the agent: Not yet, Lin reviews first](screenshots/4-deny-with-a-reason.png)

## Open and use a shell

Each terminal loads your shell's startup files. The tab strip appears with two or more tabs. Use split panes to see terminals together. Closing the window leaves the shells running.

Double-click a terminal in the sidebar to rename it. Right-click it there, or in its pane, for **Generate name**: your Quick answers model (Settings → Agent) names it from its folder, its shell and what it last ran.

![Two telemetry terminals side by side: on the left the commit log and a replay of the relay handoffs, on the right one named tests on save running node --test --watch](screenshots/5-split-panes.png)

Choose **Find…** in a terminal’s context menu to search its output, or use a command's mark to copy or rerun it. **⌘-click** (**Ctrl-click** on Windows and Linux) opens links and file paths. Drop a file to type its path.

On a phone, the list shows the last three rows of each running terminal. Pick one, tap its screen to type, hold it to select and copy, and pinch to size its words. The bar has the keys a phone's keyboard hasn't: esc, tab, ctrl and the arrows.

Matter's search finds terminals by name, with their folders beside them. You can also open a new terminal there.

## Run code from a conversation

Choose **Run** on a shell code block in a Matter chat. Terminal opens in that chat's folder and runs the code as your command once the shell reaches its prompt. If it cannot, the block says why and whether Terminal knows the code ran.

## Use a terminal in another quark

Add a terminal as a gluon to use the same shell and screen from either place. A quark can open one without bringing Terminal's window forward, as Code does for a thread's drawer.

## Use terminals on your other computers

With Terminal on more than one computer, the sidebar lists each computer's terminals under its name. Choosing one opens it on its computer. The **+** at a computer's name opens a new terminal on it. While a computer can't be reached its terminals stay listed, dimmed, as they last were. One you have open stays to read, and takes no typing until its computer is back.

## Choose your defaults

In **Settings → Terminal**, choose the font, cursor, colours, output history and notifications. Terminal's own settings page chooses the shell for new and restarted terminals.

Give **Split right**, **Split down**, **Find in terminal** or **New terminal** keys in Settings → General → Shortcuts. They work with the terminal focused in Terminal’s window.

Right-click a terminal row or pane, or focus it and press Menu or Shift+F10, to open its actions. Sidebar buttons appear without moving the row’s name or status.

## What your agent can do

- Ask to open a terminal and suggest a command with a reason.
- Receive the command's result after you run it.
- Read terminal screens when you allow it.

Choose Terminal's allowed actions in Matter's settings. Agents need permission to open terminals and suggest commands, and separate permission to list and read them. You decide whether each suggested command runs.

## Limits

- On Windows and Linux, Ctrl with a letter stays with the shell. Choose other keys for Terminal's commands.
- In a PowerShell terminal on macOS or Linux, a command you approve for an agent, or a code block you **Run**, can be lost: it doesn't run, Terminal says it can't tell whether it ran, and a few stray characters can appear on your line. What you type yourself works, and Windows isn't affected. Until this is fixed, use bash, zsh or fish for terminals agents send commands to: Terminal's settings page chooses the shell.
- From another computer's Matter or a phone, file paths stay plain text and dropped or pasted files aren't typed: both name things on your own device, not on the terminal's computer.
