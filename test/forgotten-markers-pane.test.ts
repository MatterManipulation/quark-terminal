// @vitest-environment jsdom
// A pane drops markers once past what the backend keeps, and clears all on clear.

import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal as Xterm } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { BlockInfo, Step } from "../src/model.js";
import { paneScreen } from "../ui/pane-screen.js";

window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
})) as never;

const KEPT = 1_000;

describe("pane markers", () => {
  let host: HTMLElement;
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(() => {
    host.remove();
    vi.restoreAllMocks();
  });

  test("drops markers past 1,000 and clears all on clear", async () => {
    const term = new Xterm({ cols: 40, rows: 10, scrollback: 10_000, allowProposedApi: true });
    const search = new SearchAddon();
    term.loadAddon(search);
    term.open(host);
    const screen = paneScreen(
      { term, fit: new FitAddon(), search, dispose: () => term.dispose() },
      () => "/work",
      () => {},
    );

    let seq = 0;
    const total = KEPT + 200;
    const steps: Step[] = [];
    for (let id = 1; id <= total; id++) {
      const info: BlockInfo = { id, cwd: `/dir/${id}`, command: `c${id}` };
      steps.push(
        {
          kind: "printed",
          seq: ++seq,
          data: `$ c${id}\r\n`,
          marks: [
            { block: id, at: "prompt", offset: -1, x: 0 },
            { block: id, at: "command", offset: 0, x: 0 },
          ],
          blocks: [info],
        },
        {
          kind: "printed",
          seq: ++seq,
          data: `out ${id}\r\n`,
          marks: [{ block: id, at: "end", offset: 0, x: 0 }],
          blocks: [{ ...info, exit: 0 }],
        },
      );
    }
    for (let i = 0; i < steps.length; i += 200) {
      await screen.draw({ kind: "steps", steps: steps.slice(i, i + 200) });
    }

    // At most three markers (prompt, command, end) per kept command.
    expect(term.markers.length).toBeLessThanOrEqual(3 * KEPT);
    const cursor = term.buffer.normal.baseY + term.buffer.normal.cursorY;
    expect(screen.marks.cwdAt(cursor - 1)).toBe(`/dir/${total}`);

    await screen.draw({ kind: "steps", steps: [{ kind: "clear", seq: ++seq }] });
    expect(term.markers).toHaveLength(0);
    screen.dispose();
  });
});
