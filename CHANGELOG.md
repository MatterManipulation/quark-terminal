# Changes

## Unreleased

- On a phone the list of terminals is a page of its own, each terminal with its folder and what runs there, or the command an agent waits to run, and under them the last three rows of its screen in the terminal's own colours, as they change. Hold a row for its menu.
- On a phone one terminal fills the screen, a split's too, with no tabs. Its bar has esc, tab, ctrl (it goes with the next letter typed, once, and lets go when you leave), the arrows and the keyboard. Opening a terminal no longer brings the keyboard: a tap does, and never on an ended one.
- On a phone closing the terminal you are at, there or on another device, returns to the list.
- The question before closing a terminal names what runs as you typed it.
- On a phone hold the output to select a word, draw on to select more, then **Copy**; pinch to size the words, kept on that phone.
- A finger drawn up or down scrolls less, vim and any other full-screen program, as a wheel does.
- On a phone what you type shows letter by letter: the keyboard's words went to the shell only once each was done, so ctrl with a letter, and vim, missed them. Words the keyboard completes and emoji come whole, and several lines it puts in at once are asked about like a paste.
- A copy the browser refuses says so and keeps the selection.
- On an iPhone, a tap on a command's mark with the keyboard up opens its tools and they stay: they closed again as the keyboard went.
- On a phone, Find has **Match case** and **Regular expression** in its **…** menu.
- On a phone an agent's command stands over the bar with **Run**, **Edit** and **Deny…**, and the prompt stays in sight above it.
- On Windows, a Command Prompt waiting at its prompt no longer says it runs `C:\Windows\System32\cmd.exe`, in its tab, to agents and when you close it. While a command runs there, it says that command.
- Text keeps its spacing when you go back to a tab you left before the font for a prompt's icons arrived; it was spread out for a moment.
- Long terminal sessions stay quick after thousands of short commands: Terminal lets go of old commands' markers once it forgets them and clears them on Clear.
- Typing no longer stalls while a spinner or a log keeps printing in terminals with long histories, and quitting then keeps every terminal's last screen: Terminal saves the new lines and the screen, not the whole history every 3 seconds.
- An agent reads the end of a long output, is told what was left out and finds the lines it needs, so it asks you to run a command again less often. It also sees which commands ran in a terminal it may read.
- Typing and scrolling stay quick in a terminal that has run hundreds of commands: the page draws only the marks near the screen, where it went over every command's at each key.
- Making the window narrower, or splitting it, no longer mixes up a terminal's commands once its history is full: **Copy output**, agents' reads and proposals' answers gave other commands' lines, and the marks beside the commands went missing.
- Output full of links to files, as `ls --hyperlink` and ripgrep with `--hyperlink-format` print it, comes as fast as any other. Once a terminal's history was full, each such link slowed down every line after it: 20,000 lines with four links each took many seconds. Names linked to a file are no longer underlined unless you can open them; web links stay as they were.
- Chinese, Japanese and Korean text, and many different emoji, show without a freeze the first time a tab or split shows them: 2,000 characters in a second tab take 0.1 seconds, not 0.55.
- A long command of many lines, pasted or an agent's, starts as soon as you press Enter or **Run**. The terminal stood still first: about a second at 300 lines in bash, and over 10 seconds in the bash that macOS has; in fish only with tabs in it. In fish, a command's block also keeps the tabs its line had.
- In bash with atuin, or anything else that carries bash-preexec (oh-my-bash, iTerm2's shell integration), the first command in a terminal is a block like the rest, and atuin's history has it. An agent's first command there says how it ended; it ran, but the agent never heard. In bash 5.3, such a terminal no longer says a command runs while it waits at its prompt.
- A bash with ble.sh is a shell without Terminal's integration: it no longer says its first command still runs, and an agent is told to ask you to run a command there yourself.
- In fish, a command you let an agent run no longer has an empty line after it, in the terminal and in what **Copy command** copies.
- **Generate name** still knows a terminal's latest commands after one that printed a lot.
- On a phone or another computer, what you type shows in half the time: a letter takes one trip to the terminal's computer and back, not two.
- A terminal stays quick after thousands of commands: what it remembered of each slowed down every line printed, also once the command itself was forgotten. After **Clear**, what a running command prints next is read as its output, and a command that was cleared away no longer answers with another's.
- A loop typed at a bash prompt, such as `while read` over a long file, takes about half the time it did.
- A terminal keeps up with a program that prints many small pieces fast, such as a build's log: its screen fell seconds behind. One you come back to is current at once.
- On a phone or in a browser over a slow connection, you can type sooner after Terminal loads: the font for the icons some prompts draw is fetched only once one is on screen, is half the size, and is kept for the next load. Text after an icon keeps its place on the line when the font arrives late.
- Going back to a tab you were just at shows it at once, scrolled and selected as you left it: its history was drawn again each time, a quarter of a second for 10,000 lines. Terminal keeps the last few drawn, within 100 MB.
- Coming back to a terminal whose prompt has text at its right edge, or to a full-screen program such as `top` or tmux, what comes next is no longer drawn a column off.
- While a terminal prints behind a history too long to save whole, typing in another one, or an agent reading it, waits 0.1 to 0.15 seconds about every 3 seconds, not 0.8 (50,000 lines) or 0.2 (the usual 10,000, in a wide window full of colour). Such a terminal also shows sooner when you go to it, mostly with more of its history.
- Terminal is ready sooner and takes far less memory with ended terminals in its list: it reads an ended terminal's last screen when you first open it, not every one as it starts.
- A terminal running PowerShell 7.3 or later takes your commands: it printed a new prompt over and over and took none. Each command you type is a block with its output and status, as in the other shells.
- A command you let an agent run no longer has its card over its output at the prompt while it runs; the card in the conversation shows that it runs, with its last lines.
- An agent you let start a server or watcher goes on once it is up, while it runs on in your terminal: it waited up to 30 minutes for the server to stop, or left it printing over your prompt.
- With Terminal on more than one computer, the sidebar lists each computer's terminals under its name, with a **+** that opens a new terminal there. A computer that can't be reached keeps its terminals listed, dimmed. One with no terminals keeps its name and **+**, on a phone too. With one computer nothing changes.
- A terminal whose computer can't be reached takes no typing, paste or dropped file until it is back; its screen stays to read, search and copy. A key lost as it dropped says so until then.
- An agent allowed to read your terminals can list them too: listing moved from **Open terminals and suggest commands for you to run** to **Read your terminals**.
- A terminal held in another quark's own box has **Open in Terminal** at its screen's corner, under the pointer.
- Right-click a terminal row or pane, or focus it and press Menu or Shift+F10, to open its actions. Its pane keeps Copy, Paste, Select all, Find… and Clear. Sidebar buttons appear without moving the row’s name or status.

- Keys chosen for Split right, Split down, Find in terminal and New terminal work with a field focused in Terminal’s window. On Windows and Linux, Ctrl with a letter stays with the shell.

- A command an agent proposes while a page is opened full size brings the page back, and your keys go to the proposal.
- Proposed commands fit narrow conversations, with Run kept whole beside Edit and Deny.
- Saved data Terminal can't read is refused and left as it is, and the words name its file; data a newer version of Terminal saved says to update Terminal.

- A terminal's right-click menu, in the sidebar or its pane, has **Rename terminal…** and **Generate name**, which names it from its folder, shell and latest commands with your Quick answers model. While it reads **Naming…**, a rename of your own wins; when no model can answer, it says why.
- Terminal uses Matter’s icon style, a quiet list search and named icon actions for **Copy command**, **Copy output**, **Run again** and **Remove ended terminals**.
- Sidebar rows show the terminal’s name and running program, with its folder on hover. Tabs also name the program: `cd site && npm run dev` reads `npm`.
- One tab hides the tab strip; several tabs fit their names. **Find** remains in the context menu, and **Ended** opens when it holds the current terminal.
- Your home folder reads **Home** and `~` even through a link; folders beneath it read `~/…`.
- An agent opening a terminal or proposing a command asks once, on Terminal’s card.
- A proposal keeps its folder on one line, shortening it from the start in narrow cards.
- While a command you ran from an agent's proposal runs, the card under the agent's call shows its last lines of output, then how it came out.
- The shell is a row in Terminal’s Settings page; the long-command setting names its value in seconds.

# 0.4.0

- A terminal pane that can't read or draw its terminal reports the failure and offers **Read again**, instead of staying blank.
- Terminal keeps to one window: an agent opening a terminal, **Run** on a code block and the palette bring the window you have to it instead of opening another.
- Terminal is rebuilt inside for the new Matter. It opens only its current saved formats.
- A pane catches up with its terminal whenever you can see it again, and a long command that finishes, or a proposal put to you, while you can't see its terminal (Matter hidden, Terminal's window minimized, behind another tab or covered by another window) is told to you.
- In a narrow window or a narrow split, the find bar, a command's tools and a proposal's Run stay inside the pane, and Rename… in a terminal's menu asks the name in a dialog.
- Quick changes are kept: tabs hidden, moved or resized one after another, renames, and shells chosen all apply in order.
- Terminal's settings are Matter's: on Terminal's tab in Settings, found by Settings search, with Reset there. The shell new terminals start stays on Terminal's own page.
- **Run** on a shell code block in a chat in Matter opens a new terminal in that chat's folder and runs the code there. When it can't, the block says why, and whether Terminal knows the code ran.
- Each terminal can be added to another quark as a gluon that shares the window's shell, screen and proposals; Start again works there.
- Another quark can open a terminal for itself and show it there, as Code's terminal drawer does, without bringing Terminal's window up.
- Matter's palette finds terminals by name, with their folder, and opens a new one. Notifications open the terminal they name.
- New terminal, Split right, Split down and Find in terminal are commands you can give keys to in Matter's Shortcuts settings.
- Bash 5.2 no longer truncates a proposed command.
- A terminal whose shell hands over to another as it starts (`exec fish` in a `.bashrc`) reads as open after 20 seconds instead of Starting… for good, and agents' proposals there are refused at once instead of waiting.
- Resizing a window or a split resizes the shell once the size holds, so its prompt isn't redrawn over output at every width passed through.
- Closing one pane of a split leaves you in that tab.
- A long paste never splits a character; a last screen that can't be read says so instead of showing nothing.
- The tab strip fades at an edge it goes on past. The shell picker no longer offers `screen` and `tmux`, and a shell started from a Matter opened inside tmux, screen or Zellij isn't told it is in that pane.
