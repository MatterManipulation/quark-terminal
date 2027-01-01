import { QUARK_LIMITS } from "@matter/sdk";
import * as Schema from "effect/Schema";
import { describe, expect, test } from "vitest";
import { agentFits, fitted } from "../src/budget.js";
import {
  type Binding,
  COMMAND_BYTES,
  commandProblem,
  deceptive,
  driftOf,
  type Lane,
  promptOf,
  reveal,
} from "../src/dispatch.js";
import { folderName, numbered } from "../src/held.js";
import { findLinks, safeUrl } from "../src/links.js";
import { type ProposeAnswer, proposeInput, SHOWN_LINES } from "../src/model.js";
import { paletteOf } from "../src/palette.js";
import { piecesOf } from "../src/pieces.js";
import { answerOf } from "../src/proposals.js";
import { quotePath, typedPaths } from "../src/quoting.js";
import { listedState } from "../src/read.js";
import {
  integrates,
  launch,
  posixLocale,
  shellKind,
  shellsIn,
  shellTitle,
  titledCommand,
} from "../src/shells.js";
import { views } from "../ui/views.js";

describe("what can be a command", () => {
  test("a command is at most a quarter of what Matter keeps of a card", () => {
    expect(COMMAND_BYTES).toBe(QUARK_LIMITS.cardDataBytes / 4);
  });

  test("text with newlines and tabs, as written", () => {
    expect(commandProblem("npm test")).toBeUndefined();
    expect(commandProblem("for f in *; do\n\techo $f\ndone")).toBeUndefined();
  });

  test("control characters, empty text and the oversized are refused", () => {
    expect(commandProblem("echo hi\x1b[2J")).toMatch(/U\+001B/);
    expect(commandProblem("rm -rf build\rls")).toMatch(/U\+000D/);
    expect(commandProblem("echo \u009b31m")).toMatch(/U\+009B/);
    expect(commandProblem("   \n")).toMatch(/empty/);
    expect(commandProblem("x".repeat(COMMAND_BYTES + 1))).toMatch(/longer/);
    // A why is kept as the agent wrote it, as Matter keeps the call's input,
    // so what a card keeps is measured as it is; only a blank one is refused.
    const why = (text: string) => ({
      data: Schema.decodeUnknownSync(proposeInput)({
        terminal: "tabcd1",
        command: "ls",
        why: text,
      }),
      success: true,
    });
    expect(why("Check it ").data?.why).toBe("Check it ");
    expect(() => why("   ")).toThrow();
    // And at the boundary, before a proposal is even made.
    const input = (command: string) =>
      Schema.is(proposeInput)({ terminal: "tabcd1", command, why: "To see" });
    expect(input("x".repeat(COMMAND_BYTES))).toBe(true);
    expect(input("x".repeat(COMMAND_BYTES + 1))).toBe(false);
  });
});

describe("deceptive text, shown plainly", () => {
  test("plain text stays one run", () => {
    const shown = reveal("git push origin main");
    expect(shown).toEqual([{ kind: "text", text: "git push origin main" }]);
    expect(deceptive(shown)).toBe(false);
  });

  test("order-changing, invisible and lookalike characters each show as a code", () => {
    // "сurl" with a Cyrillic с, a zero-width space and a right-to-left override.
    const shown = reveal("\u0441url x\u200by \u202Eabc");
    expect(shown).toEqual([
      { kind: "lookalike", char: "\u0441", code: "U+0441" },
      { kind: "text", text: "url x" },
      { kind: "hidden", char: "\u200b", code: "U+200B" },
      { kind: "text", text: "y " },
      { kind: "bidi", char: "\u202E", code: "U+202E" },
      { kind: "text", text: "abc" },
    ]);
    expect(deceptive(shown)).toBe(true);
  });

  test("a word wholly in another script is a name, left as it is", () => {
    expect(deceptive(reveal("cat отчёт.txt"))).toBe(false);
    expect(deceptive(reveal("echo ｌｓ"))).toBe(true);
  });
});

describe("the clean prompt a command runs from", () => {
  const atPrompt = (over: Partial<Lane> = {}): Lane => ({
    start: 2,
    takes: true,
    phase: { phase: "input", generation: 4, cwd: "/work" },
    entered: false,
    ...over,
  });
  const binding: Binding = { start: 2, generation: 4, cwd: "/work" };

  test("the prompt it was approved at, in its folder, with no line entered", () => {
    expect(driftOf(atPrompt(), binding)).toBeUndefined();
    expect(promptOf(atPrompt())).toEqual(binding);
  });

  test("anything else refuses, each with its reason", () => {
    expect(driftOf(atPrompt({ takes: false }), binding)).toBe("not-integrated");
    expect(
      driftOf(
        atPrompt({ phase: { phase: "running", generation: 4, cwd: "/work", line: "top" } }),
        binding,
      ),
    ).toBe("busy");
    expect(driftOf(atPrompt({ entered: true }), binding)).toBe("entered");
    expect(
      driftOf(atPrompt({ phase: { phase: "input", generation: 5, cwd: "/work" } }), binding),
    ).toBe("another-prompt");
    // The same number at the next start of the shell is another prompt too.
    expect(driftOf(atPrompt({ start: 3 }), binding)).toBe("another-prompt");
    expect(
      driftOf(atPrompt({ phase: { phase: "input", generation: 4, cwd: "/tmp" } }), binding),
    ).toBe("moved");
    expect(driftOf(atPrompt({ phase: { phase: "unknown" } }), binding)).toBe("unknown");
    expect(promptOf(atPrompt({ entered: true }))).toBeUndefined();
  });
});

describe("quoting a dropped path", () => {
  test("a plain path stays as it is", () => {
    expect(quotePath("/Users/sam/notes.md", "zsh")).toBe("/Users/sam/notes.md");
  });

  test("each shell's single quotes, closed as it spells them", () => {
    const path = "/Users/sam/Sam's $HOME `x`.txt";
    expect(quotePath(path, "zsh")).toBe("'/Users/sam/Sam'\\''s $HOME `x`.txt'");
    expect(quotePath(path, "bash")).toBe("'/Users/sam/Sam'\\''s $HOME `x`.txt'");
    expect(quotePath(path, "fish")).toBe("'/Users/sam/Sam\\'s $HOME `x`.txt'");
    expect(quotePath("C:\\Users\\Sam's\\a b.txt", "pwsh")).toBe("'C:\\Users\\Sam''s\\a b.txt'");
    expect(quotePath("C:\\My Files\\a.txt", "cmd")).toBe('"C:\\My Files\\a.txt"');
  });

  test("a leading dash or tilde is quoted, never read as an option or home", () => {
    expect(quotePath("-rf", "bash")).toBe("'-rf'");
    expect(quotePath("~/x", "zsh")).toBe("'~/x'");
  });
});

describe("links in a line", () => {
  test("web addresses, without the punctuation after them", () => {
    expect(findLinks("see https://example.com/a_(b), then (http://x.io/y).")).toEqual([
      { kind: "url", start: 4, end: 29, url: "https://example.com/a_(b)" },
      { kind: "url", start: 37, end: 50, url: "http://x.io/y" },
    ]);
  });

  test("only safe schemes open", () => {
    expect(safeUrl("javascript:alert(1)")).toBe(false);
    expect(safeUrl("https://x.io")).toBe(true);
    expect(findLinks("ftp://x.io/a")).toEqual([]);
  });

  test("paths with the line and column tools print", () => {
    expect(findLinks("src/index.ts:12:3 - error TS2322")).toEqual([
      { kind: "path", start: 0, end: 17, path: "src/index.ts", line: 12, column: 3 },
    ]);
    expect(findLinks("  at foo (/app/lib/a.js:40:9)")).toEqual([
      { kind: "path", start: 10, end: 28, path: "/app/lib/a.js", line: 40, column: 9 },
    ]);
    expect(findLinks("main.c(14,2): warning")).toEqual([
      { kind: "path", start: 0, end: 12, path: "main.c", line: 14, column: 2 },
    ]);
    expect(findLinks("modified:   ~/notes/todo.md")).toEqual([
      { kind: "path", start: 12, end: 27, path: "~/notes/todo.md" },
    ]);
  });

  test("numbers, versions and plain words aren't paths", () => {
    expect(findLinks("added 42 packages in 1.2s, v6.0.0")).toEqual([]);
    expect(findLinks("hello world")).toEqual([]);
  });
});

describe("starting a shell with its integration", () => {
  const places = { integration: "/pkg/files", run: "/data/runs/t1" };

  test("shells by their program, wherever it is", () => {
    expect(shellKind("/bin/zsh")).toBe("zsh");
    expect(shellKind("C:\\Program Files\\PowerShell\\7\\pwsh.exe")).toBe("pwsh");
    expect(shellKind("/usr/bin/dash")).toBe("sh");
    expect(shellKind("/usr/local/bin/nu")).toBe("other");
    expect(integrates("sh")).toBe(false);
    expect(shellTitle("C:\\Windows\\System32\\cmd.exe")).toBe("Command Prompt");
  });

  test("the shells /etc/shells lists, without the multiplexers it lists beside them", () => {
    const listed =
      "# /etc/shells: valid login shells\n/bin/sh\n/usr/bin/bash\n/usr/bin/screen\n  /usr/bin/tmux\n/usr/local/bin/fish\n";
    expect(shellsIn(listed)).toEqual(["/bin/sh", "/usr/bin/bash", "/usr/local/bin/fish"]);
  });

  test("zsh reads Terminal's ZDOTDIR, which passes on the person's own", () => {
    const zsh = launch(
      "/bin/zsh",
      places,
      { ZDOTDIR: "/home/sam/.config/zsh" },
      "darwin",
      "en_US.UTF-8",
    );
    expect(zsh).toEqual({
      file: "/bin/zsh",
      args: ["-l"],
      env: expect.objectContaining({
        ZDOTDIR: "/pkg/files",
        MATTER_TERMINAL_ZDOTDIR: "/home/sam/.config/zsh",
        MATTER_TERMINAL_DIR: "/data/runs/t1",
        TERM: "xterm-256color",
        LANG: "en_US.UTF-8",
        ELECTRON_RUN_AS_NODE: undefined,
      }),
    });
    expect(
      launch("/bin/zsh", places, { LANG: "de_DE.UTF-8" }, "linux", "x").env,
    ).not.toHaveProperty("LANG");
  });

  test("a shell started from Matter inside tmux, screen or Zellij isn't told it is in that pane", () => {
    const inside = {
      TMUX: "/tmp/tmux-1/default,1,0",
      TMUX_PANE: "%1",
      STY: "9.pts-0",
      WINDOW: "0",
    };
    const zellij = { ZELLIJ: "0", ZELLIJ_SESSION_NAME: "work", ZELLIJ_PANE_ID: "2" };
    for (const program of ["/bin/zsh", "/bin/bash", "/bin/sh"]) {
      const { env } = launch(program, places, { ...inside, ...zellij }, "linux", "C.UTF-8");
      for (const name of [...Object.keys(inside), ...Object.keys(zellij)])
        expect(env).toHaveProperty(name, undefined);
    }
  });

  test("bash and the others: their own way in, a login shell on macOS only", () => {
    expect(launch("/bin/bash", places, {}, "darwin", "en_US.UTF-8")).toMatchObject({
      args: ["--init-file", "/pkg/files/integration.bash", "-i"],
      env: { MATTER_TERMINAL_LOGIN: "1" },
    });
    expect(launch("/bin/bash", places, {}, "linux", "C.UTF-8").env).not.toHaveProperty(
      "MATTER_TERMINAL_LOGIN",
    );
    expect(launch("/usr/bin/fish", places, {}, "linux", "C.UTF-8").args).toEqual([
      "-C",
      "source '/pkg/files/integration.fish'",
    ]);
    const pwsh = launch("pwsh.exe", { integration: "C:\\pkg", run: "C:\\r" }, {}, "win32", "x");
    expect(pwsh.args.at(-1)).toBe(". 'C:\\pkg\\integration.ps1'");
    expect(launch("/bin/sh", places, {}, "linux", "C.UTF-8").env).not.toHaveProperty(
      "MATTER_TERMINAL_DIR",
    );
  });

  test("a locale for a shell started without one", () => {
    expect(posixLocale("pt-BR", "linux")).toBe("pt_BR.UTF-8");
    expect(posixLocale("en", "linux")).toBe("C.UTF-8");
  });
});

test("a terminal is named after its folder, and the home folder is Home, never a user name", () => {
  expect(folderName("/Users/sam/work/api", "/Users/sam")).toBe("api");
  expect(folderName("/Users/sam", "/Users/sam")).toBe("Home");
  expect(folderName("C:\\Users\\sam\\site\\", "C:\\Users\\sam")).toBe("site");
});

test("names that would collide are numbered as terminals open, and stay put", () => {
  expect(numbered("Home", new Set())).toBe("Home");
  expect(numbered("Home", new Set(["Home"]))).toBe("Home 2");
  expect(numbered("Home", new Set(["Home", "Home 2"]))).toBe("Home 3");
  // Home 2, its neighbours unchanged, keeps its name.
  expect(numbered("Home", new Set(["Home", "Home 3"]), "Home 2")).toBe("Home 2");
  // A terminal that moves to a folder another names gets the next free number.
  expect(numbered("api", new Set(["api"]), "Home 2")).toBe("api 2");
  expect(numbered("Home", new Set(["Home"]), "Home")).toBe("Home 2");
});

test("a dropped file whose name holds a control character is refused, never typed", () => {
  // Ctrl+U clears the line, then a command and Enter: quoting can't stop a line editor.
  expect(typedPaths(["/tmp/a\x15touch injected\r"], "zsh")).toEqual({
    refused: expect.stringContaining("can't be typed"),
  });
  expect(typedPaths(["/tmp/a b", "/tmp/c"], "zsh")).toEqual({ typed: "'/tmp/a b' /tmp/c " });
});

describe("an agent's answer, within what Matter lets through", () => {
  /** A tool's answer as Matter measures it for the agent: the text it reads,
   * and everything else as JSON, a card's structured copy included. */
  const agentBytes = (answer: unknown, card: boolean) =>
    Buffer.byteLength(JSON.stringify(answer)) +
    Buffer.byteLength(JSON.stringify({ type: "text", text: "" })) +
    Buffer.byteLength(JSON.stringify(card ? { structuredContent: answer } : {}));
  /** What the card under the call keeps: its input and result as JSON characters. */
  const cardChars = (input: unknown, result: unknown) => JSON.stringify({ input, result }).length;
  const input = { terminal: "tabcd1", command: "cat it", why: "To see it" };
  const fits = (answer: ProposeAnswer, given = input) => {
    expect(agentBytes(answer, true)).toBeLessThanOrEqual(QUARK_LIMITS.agentResultBytes);
    expect(cardChars(given, answer)).toBeLessThanOrEqual(QUARK_LIMITS.cardDataBytes);
  };
  const ran = (output: string) =>
    answerOf(input, "p1", "cat it", { kind: "ended", exit: 0 }, { output, truncated: false });
  const outputOf = ({ outcome }: ProposeAnswer) => (outcome.kind === "ran" ? outcome.output : "");

  test("a proposal's answer fits the agent and its card, escaping included, and keeps the end", () => {
    for (const output of ['"'.repeat(40_000), '"'.repeat(60_000), "\x01".repeat(30_000)]) {
      const answer = ran(`${output}end`);
      fits(answer);
      expect(outputOf(answer).length).toBeGreaterThan(2_000);
      expect(outputOf(answer).endsWith(`${output.slice(-10)}end`)).toBe(true);
      expect(answer).toMatchObject({ outcome: { kind: "ran", note: expect.any(String) } });
    }
  });

  test("characters of several bytes are counted as bytes, never cut in half", () => {
    const answer = ran("é😀".repeat(30_000));
    fits(answer);
    const kept = outputOf(answer);
    expect(kept.length).toBeGreaterThan(5_000);
    expect(kept.startsWith("é") || kept.startsWith("😀")).toBe(true);
  });

  test("the longest command there may be, proposed and edited, still answers with its output", () => {
    // Every character three bytes as UTF-8: commands just within their bound.
    const longest = (char: string) => `: ${char.repeat(Math.floor((COMMAND_BYTES - 4) / 3))}`;
    const proposed = longest("中");
    const edited = longest("文");
    expect(commandProblem(proposed)).toBeUndefined();
    expect(commandProblem(`${proposed}中`)).toMatch(/longer than/);
    const given = { ...input, command: proposed };
    const answer = answerOf(
      given,
      "p1",
      edited,
      { kind: "ended", exit: 0 },
      {
        output: "x".repeat(100_000),
        truncated: false,
      },
    );
    fits(answer, given);
    expect(outputOf(answer).length).toBeGreaterThan(8_000);
  });

  test("an answer that fits is whole", () => {
    expect(ran("all of it")).toEqual({
      outcome: { kind: "ran", run: "p1", command: "cat it", exit: 0, output: "all of it" },
    });
  });

  test("a long output's answer says its exit first, and how to read the rest or do without", () => {
    const lines = Array.from({ length: 3_000 }, (_, n) => `a line of output, number ${n + 1}`);
    const { outcome } = answerOf(
      input,
      "p1",
      "cat it",
      { kind: "ended", exit: 2 },
      { output: lines.join("\n"), truncated: false },
    );
    expect(Object.keys(outcome)).toEqual(["kind", "run", "command", "exit", "output", "note"]);
    expect(outcome).toMatchObject({
      output: lines.slice(-SHOWN_LINES).join("\n"),
      note: "2,960 lines above left out: matter_terminal_read shows the lines holding some text with find, the page above with before: 40. If reading is off, propose a command that prints only what you need.",
    });
  });

  test("one that still runs isn't told to propose another, which would wait behind it", () => {
    const { outcome } = answerOf(input, "p1", "serve", "waiting", {
      output: "a line\n".repeat(3_000),
      truncated: false,
    });
    expect(outcome).toMatchObject({
      kind: "running",
      note: expect.stringMatching(/before: \d+\.$/),
    });
  });

  test("a read of a terminal answers half of what Matter lets through", () => {
    // More than that, and Claude Code hands its agent a file instead.
    const text = '"'.repeat(60_000);
    const answer = fitted(text.length, (start) => ({ text: text.slice(start) }), agentFits);
    const bytes = agentBytes(answer, false);
    expect(bytes).toBeLessThanOrEqual(QUARK_LIMITS.agentResultBytes / 2);
    expect(bytes).toBeGreaterThan(QUARK_LIMITS.agentResultBytes / 2 - 10);
  });
});

describe("what the palette lists", () => {
  const home = "/Users/sam";
  test("each terminal by name, its folder beside it, opening its pane", () => {
    const entries = paletteOf(
      [
        { id: "tabcd1", name: "api", cwd: "/Users/sam/code/api" },
        { id: "tabcd2", name: "Home", cwd: "/Users/sam" },
      ],
      home,
    );
    expect(entries).toEqual([
      {
        id: "tabcd1",
        title: "api",
        kind: "Terminal",
        detail: "~/code/api",
        target: { kind: "place", view: "terminals", params: { terminal: "tabcd1" } },
      },
      {
        id: "tabcd2",
        title: "Home",
        kind: "Terminal",
        detail: "~",
        target: { kind: "place", view: "terminals", params: { terminal: "tabcd2" } },
      },
    ]);
    // Its places are the window's own.
    for (const { target } of entries)
      if (target.kind === "place")
        expect(Schema.is(views.terminals.params)(target.params)).toBe(true);
  });
});

describe("a terminal's state as an agent's list says it", () => {
  test("each state in a few words, a long command on one line within bounds", () => {
    expect(listedState({ state: "prompt" })).toBe("at prompt");
    expect(listedState({ state: "running", command: "npm\n  test" })).toBe("running npm test");
    expect(listedState({ state: "running", command: "x".repeat(300) })).toHaveLength(
      "running ".length + 120,
    );
    // A shell without integration, and one still starting: nothing more is known.
    expect(listedState({ state: "open" })).toBe("open");
    expect(listedState({ state: "starting" })).toBe("open");
    expect(listedState({ state: "ended", how: "Failed (code 2)" })).toBe("ended");
    expect(
      listedState({ state: "failed", problem: { message: "No such shell.", guidance: "Pick" } }),
    ).toBe("couldn't start: No such shell.");
  });
});

test("text cut into pieces is never cut inside a character", () => {
  // An emoji is two UTF-16 units: a cut between them would send two halves.
  expect([...piecesOf("ab😀cd", 3)]).toEqual(["ab", "😀c", "d"]);
  expect([...piecesOf("ab😀cd", 3)].join("")).toBe("ab😀cd");
  expect([...piecesOf("abcdef", 3)]).toEqual(["abc", "def"]);
});

test("Terminal has one window: an agent's open, Run and the palette go to the one the person has", () => {
  expect(views.terminals).toMatchObject({ oneWindow: true });
});

test("Command Prompt runs what its title says after its own path, and nothing at its prompt", () => {
  const cmd = "C:\\Windows\\System32\\cmd.exe";
  const ran = (title: string) => titledCommand(cmd, title);
  expect(ran("")).toBeUndefined();
  expect(ran(cmd)).toBeUndefined();
  expect(ran("C:\\WINDOWS\\system32\\cmd.exe")).toBeUndefined();
  expect(ran(`Administrator: ${cmd}`)).toBeUndefined();
  expect(ran(`${cmd} - ping  -n 5 localhost`)).toBe("ping  -n 5 localhost");
  expect(ran(`Administrator: ${cmd} - node server.js`)).toBe("node server.js");
  expect(ran(`İnzibatçı: ${cmd} - node server.js`)).toBe("node server.js");
  // A title a program gave it, and any other shell's.
  expect(ran("npm run dev")).toBe("npm run dev");
  expect(ran(`${cmd} (dev)`)).toBe(`${cmd} (dev)`);
  expect(titledCommand("/bin/sh", "vim notes.md")).toBe("vim notes.md");
  expect(titledCommand("/bin/sh", "")).toBeUndefined();
});
