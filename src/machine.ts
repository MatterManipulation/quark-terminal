// What this computer has for a terminal: the person's home and shells, how a
// shell starts with Terminal's integration, and the folders they name. One
// service, so a test gives Terminal a home and a shell of its own.

import { existsSync, readFileSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FolderNotFound } from "./errors.js";
import { type Launch, launch, type Platform, posixLocale, shellsIn } from "./shells.js";

const platform: Platform =
  process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux";

export class Machine extends Context.Service<
  Machine,
  {
    /** The person's home folder, resolved once; as given if resolving fails. */
    readonly home: string;
    /** Their login shell, and the shells this computer has, it first. */
    readonly login: string;
    readonly shells: readonly { readonly program: string; readonly login: boolean }[];
    /** Terminal's symbols font on disk. */
    readonly symbols: string;
    /** How `program` starts with Terminal's integration, its shell's private
     * folder at `run`. */
    readonly launch: (program: string, run: string) => Launch;
  }
>()("terminal/Machine") {
  /** This computer, and the files Terminal's package carries. */
  static readonly layer = Layer.effect(
    Machine,
    Effect.gen(function* () {
      const home = homedir();
      const resolvedHome = yield* Effect.promise(() => realpath(home).catch(() => home));
      const login = loginShell();
      const integration = fileURLToPath(new URL("./files", import.meta.url));
      const locale = posixLocale(Intl.DateTimeFormat().resolvedOptions().locale, platform);
      return {
        home: resolvedHome,
        login,
        shells: shellsHere(login),
        symbols: fileURLToPath(new URL("./files/SymbolsNerdFontMono-Regular.ttf", import.meta.url)),
        launch: (program: string, run: string) =>
          launch(program, { integration, run }, process.env, platform, locale),
      };
    }),
  );
}

/** A program on PATH, as Windows finds `name.exe`. */
function onPath(name: string): string | undefined {
  for (const folder of (process.env.PATH ?? "").split(delimiter)) {
    const candidate = join(folder, name);
    if (folder && existsSync(candidate)) return candidate;
  }
  return undefined;
}

const windowsShell = (...parts: string[]) =>
  join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...parts);
const windowsPowerShell = () => windowsShell("WindowsPowerShell", "v1.0", "powershell.exe");

/** The person's login shell: their account's on macOS and Linux, PowerShell on Windows. */
function loginShell(): string {
  if (platform === "win32") return onPath("pwsh.exe") ?? windowsPowerShell();
  try {
    const shell = userInfo().shell;
    if (shell && existsSync(shell)) return shell;
  } catch {
    // An account with no entry of its own: SHELL says, else the system's.
  }
  const fromEnv = process.env.SHELL;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  if (platform === "darwin" && existsSync("/bin/zsh")) return "/bin/zsh";
  return existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh";
}

/** The shells the system lists, `/etc/shells` where there is one. */
function listedShells(): (string | undefined)[] {
  if (platform === "win32")
    return [onPath("pwsh.exe"), windowsPowerShell(), windowsShell("cmd.exe")];
  try {
    return shellsIn(readFileSync("/etc/shells", "utf8"));
  } catch {
    return [];
  }
}

/** The shells this computer has, the login shell first. */
function shellsHere(login: string): { program: string; login: boolean }[] {
  const programs = [login, ...listedShells().filter((each) => each !== undefined)];
  return programs
    .filter((each, index) => programs.indexOf(each) === index && existsSync(each))
    .map((program) => ({ program, login: program === login }));
}

/** A path as typed, under the person's `home` when it starts with `~`. */
const expanded = (path: string, home: string) =>
  path.startsWith("~") ? join(home, path.slice(1)) : path;

/** The absolute folder `cwd` names (the person's home when it names none),
 * which must be there. */
export const folderAt = (cwd: string | undefined, home: string) =>
  Effect.gen(function* () {
    if (cwd === undefined) return home;
    const path = expanded(cwd, home);
    const found = isAbsolute(path)
      ? yield* Effect.promise(() => stat(path).catch(() => undefined))
      : undefined;
    return found?.isDirectory() ? path : yield* new FolderNotFound({ cwd });
  });

/** Of the paths a line shows, those on disk, resolved from `cwd`. */
export const pathsOnDisk = (cwd: string, candidates: readonly string[], home: string) =>
  Effect.forEach(
    candidates,
    Effect.fn(function* (text) {
      const path = text.startsWith("~") ? expanded(text, home) : resolve(cwd, text);
      const info = yield* Effect.promise(() => stat(path).catch(() => undefined));
      return info ? [{ text, path, directory: info.isDirectory() }] : [];
    }),
    { concurrency: 16 },
  ).pipe(Effect.map((found) => found.flat()));
