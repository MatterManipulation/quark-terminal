// A pane's links: web addresses in a line, and the paths it shows that are on
// disk, each opened with ⌘ or Ctrl held. The provider is disposable.

import type { IDisposable, ILink, Terminal } from "@xterm/xterm";
import { findLinks } from "../src/links.js";

export interface LinkHandlers {
  /** Of `candidates` read in `cwd`, those on disk. */
  onDisk(
    cwd: string,
    candidates: string[],
  ): Promise<readonly { text: string; path: string; directory: boolean }[]>;
  /** The folder line `y` was printed in. */
  cwdAt(y: number): string;
  openUrl(url: string): void;
  openPath(path: string): void;
  /** The pointer is over a link, at a point in the page, which says what a click does. */
  hover(event: MouseEvent, label: string): void;
  leave(): void;
  /** ⌘ on macOS, Ctrl elsewhere. */
  mac: boolean;
  /** Whether the person is at the terminal's computer: only there does a path,
   * or a file:// address, name something they can open. */
  here: boolean;
}

const isFileUrl = (url: string) => /^file:/i.test(url);

export function linksIn(term: Terminal, handlers: LinkHandlers): IDisposable {
  const { mac } = handlers;
  const click = `${mac ? "⌘" : "Ctrl"}-click`;
  return term.registerLinkProvider({
    provideLinks(y, callback) {
      const line = term.buffer.active.getLine(y - 1);
      if (!line) return callback(undefined);
      // The line's text, and the cell each character starts in.
      let text = "";
      const cells: number[] = [];
      for (let x = 0; x < term.cols; x++) {
        const cell = line.getCell(x);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars() || " ";
        for (let i = 0; i < chars.length; i++) cells.push(x);
        text += chars;
      }
      const found = findLinks(text.trimEnd());
      if (found.length === 0) return callback(undefined);
      const range = (start: number, end: number) => ({
        start: { x: (cells[start] ?? 0) + 1, y },
        end: { x: (cells[end - 1] ?? 0) + 1, y },
      });
      const open = (event: MouseEvent, run: () => void) => {
        if (mac ? event.metaKey : event.ctrlKey) run();
      };
      const leave = () => handlers.leave();
      const links: ILink[] = found.flatMap((link) =>
        link.kind === "url" && (handlers.here || !isFileUrl(link.url))
          ? [
              {
                range: range(link.start, link.end),
                text: link.url,
                decorations: { underline: true, pointerCursor: true },
                activate: (event) => open(event, () => handlers.openUrl(link.url)),
                hover: (event) => handlers.hover(event, `${click} to open in your browser`),
                leave,
              },
            ]
          : [],
      );
      const paths = found.flatMap((link) => (link.kind === "path" ? [link] : []));
      if (paths.length === 0 || !handlers.here) return callback(links);
      handlers
        .onDisk(
          handlers.cwdAt(y - 1),
          paths.map((each) => each.path),
        )
        .then(
          (onDisk) => {
            for (const link of paths) {
              const disk = onDisk.find((each) => each.text === link.path);
              if (!disk) continue;
              links.push({
                range: range(link.start, link.end),
                text: disk.path,
                decorations: { underline: true, pointerCursor: true },
                activate: (event) => open(event, () => handlers.openPath(disk.path)),
                hover: (event) =>
                  handlers.hover(
                    event,
                    `${click} to open ${disk.directory ? "the folder" : "the file"}`,
                  ),
                leave,
              });
            }
            callback(links.sort((a, b) => a.range.start.x - b.range.start.x));
          },
          () => callback(links),
        );
    },
  });
}
