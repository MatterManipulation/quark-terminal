// A path as a shell reads it back whole: what a file dropped on a terminal
// types. No Node, so the window quotes as it drops.

import { fishQuoted, powershellQuoted, type ShellKind } from "./shells.js";

/** Characters no shell Terminal knows treats specially in a word. */
const PLAIN = /^[A-Za-z0-9_./,:@%+=-]+$/;

/**
 * `path` quoted for `shell`, so it reaches the program as one argument with
 * every character as it is: left plain when nothing in it is special, else in
 * single quotes, which no shell expands inside, each closing its quote as that
 * shell spells it. A leading `-` or `~` stays quoted, so it is never read as an
 * option or a home folder.
 */
export function quotePath(path: string, shell: ShellKind): string {
  if (PLAIN.test(path) && !path.startsWith("-") && shell !== "cmd") return path;
  switch (shell) {
    case "fish":
      return fishQuoted(path);
    case "pwsh":
    case "powershell":
      return powershellQuoted(path);
    case "cmd":
      // cmd.exe has no quote inside quotes, and a file name can't hold one.
      return /[\s&|<>^(),;=]/.test(path) ? `"${path}"` : path;
    default:
      return `'${path.replace(/'/g, `'\\''`)}'`;
  }
}

/** Several paths, as one line to type: each quoted, a space between. */
export const quotePaths = (paths: readonly string[], shell: ShellKind) =>
  paths.map((path) => quotePath(path, shell)).join(" ");

/** Whether a character is one a terminal acts on rather than shows. */
const isControl = (char: string) => {
  const code = char.codePointAt(0) as number;
  return code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f);
};

/**
 * What dropping `paths` types: each quoted for `shell`, a space after; or why
 * nothing is typed. A name holding a control character is refused whole, since
 * no quoting stops a line editor from acting on one (Ctrl+U clears the line, a
 * carriage return enters it).
 */
export function typedPaths(
  paths: readonly string[],
  shell: ShellKind,
): { typed: string } | { refused: string } {
  if (paths.some((path) => [...path].some(isControl)))
    return {
      refused:
        "A dropped file's name has a character in it a terminal would act on, so it can't be typed. Rename the file, or type its path yourself.",
    };
  return { typed: `${quotePaths(paths, shell)} ` };
}
