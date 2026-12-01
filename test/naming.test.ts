// What the model reads of a terminal for Generate name (`terminalWords`).
import { expect, test } from "vitest";
import type { Log } from "../src/log.js";
import type { BlockInfo, TerminalRow } from "../src/model.js";
import { terminalWords } from "../src/naming.js";

const row = (status: TerminalRow["status"]): TerminalRow => ({
  id: "tapi000001",
  name: "api",
  cwd: "/Users/sam/work/shop-api",
  shell: "/bin/zsh",
  status,
  integrated: true,
  failed: false,
  unseen: false,
  screenTooLarge: false,
});

const printed = (seq: number, blocks: BlockInfo[]) =>
  ({ kind: "printed", seq, data: "", marks: [], blocks }) as const;

test("reads its folder's name, its shell and its latest commands, each block's last word", () => {
  const log: Log = {
    seq: 3,
    chars: 0,
    steps: [
      printed(1, [{ id: 1, cwd: "/", command: "git pull" }]),
      // A block said again as it changes: its line stands once.
      printed(2, [
        { id: 1, cwd: "/", command: "git pull", exit: 0 },
        { id: 2, cwd: "/" },
      ]),
      printed(3, [{ id: 2, cwd: "/", command: "npm run dev" }]),
    ],
  };
  expect(terminalWords(row({ state: "running", command: "npm run dev" }), log)).toBe(
    [
      "Its folder: shop-api",
      "Its shell: zsh",
      "Running now: npm run dev",
      "What it last ran:\ngit pull\nnpm run dev",
    ].join("\n"),
  );
});

test("keeps the last eight commands, and says nothing of what it hasn't run", () => {
  const blocks = Array.from({ length: 10 }, (_, at) => ({ id: at, cwd: "/", command: `ls ${at}` }));
  const words = terminalWords(row({ state: "prompt" }), {
    seq: 1,
    chars: 0,
    steps: [printed(1, blocks)],
  });
  expect(words).toContain("ls 2\n");
  expect(words).not.toContain("ls 1\n");
  expect(words.endsWith("ls 9")).toBe(true);
  expect(terminalWords(row({ state: "prompt" }), { seq: 0, chars: 0, steps: [] })).toBe(
    "Its folder: shop-api\nIts shell: zsh",
  );
});
