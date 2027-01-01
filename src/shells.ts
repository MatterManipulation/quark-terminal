// Which shell a terminal runs, and how Terminal starts it with its
// integration: the startup files each shell reads, in its own order, and then
// Terminal's. No Node beyond `node:path`, so the window can name shells too.

/** The shells Terminal knows how to integrate, and `other` for the rest,
 * which still work as terminals but take no proposals. */
export type ShellKind = "zsh" | "bash" | "fish" | "pwsh" | "powershell" | "cmd" | "sh" | "other";

/** A shell's kind from its program's name, whatever folder it is in. */
export function shellKind(program: string): ShellKind {
  const base = program
    .split(/[\\/]/)
    .pop()
    ?.toLowerCase()
    .replace(/\.exe$/, "");
  switch (base) {
    case "zsh":
    case "bash":
    case "fish":
    case "pwsh":
    case "powershell":
    case "cmd":
    case "sh":
      return base;
    case "dash":
    case "ash":
      return "sh";
    default:
      return "other";
  }
}

/** Whether Terminal loads its integration into this kind of shell. */
export const integrates = (kind: ShellKind) =>
  kind === "zsh" || kind === "bash" || kind === "fish" || kind === "pwsh" || kind === "powershell";

/** A shell's name as people read it. */
export function shellTitle(program: string): string {
  const kind = shellKind(program);
  if (kind === "pwsh") return "PowerShell";
  if (kind === "powershell") return "Windows PowerShell";
  if (kind === "cmd") return "Command Prompt";
  return (
    program
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.exe$/i, "") ?? program
  );
}

/** What a shell without marks runs, as the title it gave its window says:
 * nothing while the title is empty. Command Prompt's is its own path, with
 * ` - ` and the command after it while one runs, and before it the word
 * Windows adds for an administrator, in the person's language. */
export function titledCommand(program: string, title: string): string | undefined {
  if (shellKind(program) !== "cmd") return title || undefined;
  // Found by a pattern, not in lower case, where a letter such as İ is two.
  const path = new RegExp(program.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").exec(title);
  if (!path) return title || undefined;
  const after = title.slice(path.index + path[0].length);
  if (after.startsWith(" - ")) return after.slice(3).trim() || undefined;
  return after.trim() ? title : undefined;
}

/** Programs `/etc/shells` lists for logging in that aren't shells to type
 * into: they start one. */
const MULTIPLEXERS = new Set(["screen", "tmux"]);

/** The shells a `/etc/shells` lists, its comments and multiplexers left out. */
export const shellsIn = (listed: string) =>
  listed
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("/") && !MULTIPLEXERS.has(line.split("/").pop() ?? ""));

export type Platform = "darwin" | "linux" | "win32";

/** How to start a shell: the program, its arguments, and what its
 * environment gains or loses (undefined removes a variable). */
export interface Launch {
  file: string;
  args: string[];
  env: Record<string, string | undefined>;
}

/** Where the integration's files are, and the run's own private folder,
 * which holds the token until the shell reads it, and each dispatch. */
export interface Places {
  /** The folder holding `shell/`'s files, as the package carries them. */
  integration: string;
  /** This run's private folder (0700). */
  run: string;
}

/** Variables Matter's own processes carry that a person's shell must not:
 * they would make the programs it starts behave as Matter's. */
const NOT_THE_PERSONS = [
  "ELECTRON_RUN_AS_NODE",
  "ELECTRON_NO_ATTACH_CONSOLE",
  "NODE_OPTIONS",
  // The tmux, screen or Zellij pane Matter was started from, as T3 drops
  // them: tools that read them would act on that pane instead.
  "TMUX",
  "TMUX_PANE",
  "STY",
  "WINDOW",
  "ZELLIJ",
  "ZELLIJ_SESSION_NAME",
  "ZELLIJ_PANE_ID",
];

/** What every terminal's environment says: a terminal that draws colour and
 * Unicode, and which terminal it is. */
function common(env: Readonly<Record<string, string | undefined>>, locale: string) {
  const out: Record<string, string | undefined> = {
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    TERM_PROGRAM: "Matter",
  };
  for (const name of NOT_THE_PERSONS) out[name] = undefined;
  // A Mac app started from the Dock has no locale in its environment, and a
  // shell without one reads typed Unicode as bytes.
  if (!env.LANG && !env.LC_ALL && !env.LC_CTYPE) out.LANG = locale;
  return out;
}

/** The UTF-8 locale for a BCP 47 tag such as `en-US`, as POSIX names it. */
export function posixLocale(tag: string, platform: Platform): string {
  const match = /^([a-z]{2,3})(?:-([A-Z]{2}))?/.exec(tag);
  if (match?.[2]) return `${match[1]}_${match[2]}.UTF-8`;
  return platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8";
}

/**
 * How to start `program` with Terminal's integration, after the person's own
 * startup files, on `platform`. macOS terminals start login shells, as its
 * own Terminal does; Linux ones don't. A shell Terminal can't integrate starts
 * as it is.
 */
export function launch(
  program: string,
  places: Places,
  env: Readonly<Record<string, string | undefined>>,
  platform: Platform,
  locale: string,
): Launch {
  const kind = shellKind(program);
  const base = { ...common(env, locale), MATTER_TERMINAL_DIR: places.run };
  const join = (name: string) => `${places.integration}${platform === "win32" ? "\\" : "/"}${name}`;
  const login = platform === "darwin";
  switch (kind) {
    case "zsh":
      // zsh reads its startup files from ZDOTDIR: Terminal's, which source the
      // person's from where their zsh would read them.
      return {
        file: program,
        args: login ? ["-l"] : [],
        env: {
          ...base,
          ZDOTDIR: places.integration,
          ...(env.ZDOTDIR === undefined ? {} : { MATTER_TERMINAL_ZDOTDIR: env.ZDOTDIR }),
        },
      };
    case "bash":
      // A login bash reads no --init-file, so the integration reads the
      // person's login files itself when asked to.
      return {
        file: program,
        args: ["--init-file", join("integration.bash"), "-i"],
        env: { ...base, ...(login ? { MATTER_TERMINAL_LOGIN: "1" } : {}) },
      };
    case "fish":
      return {
        file: program,
        args: [...(login ? ["-l"] : []), "-C", `source ${fishQuoted(join("integration.fish"))}`],
        env: base,
      };
    case "pwsh":
    case "powershell":
      return {
        file: program,
        args: [
          "-NoLogo",
          "-NoExit",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          `. ${powershellQuoted(join("integration.ps1"))}`,
        ],
        env: base,
      };
    default:
      return {
        file: program,
        args: kind === "sh" && login ? ["-l"] : [],
        env: common(env, locale),
      };
  }
}

/** A string as fish reads it, whole, in single quotes. */
export const fishQuoted = (text: string) => `'${text.replace(/[\\']/g, (char) => `\\${char}`)}'`;
/** A string as PowerShell reads it, whole, in single quotes. */
export const powershellQuoted = (text: string) => `'${text.replace(/['‘’‚‛]/g, "$&$&")}'`;
