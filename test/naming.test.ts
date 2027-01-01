// What the model reads of a terminal for Generate name (`terminalWords`).
import { expect, test } from "vitest";
import type { TerminalRow } from "../src/model.js";
import { terminalWords } from "../src/naming.js";
import type { Block } from "../src/screen.js";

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

const cmd = (id: number, line?: string): Block => ({
  id,
  cwd: "/",
  ...(line ? { command: { marker: {} as never, x: 0, line, at: id } } : {}),
});

test("reads its folder's name, its shell and its latest commands, each block's last word", () => {
  const blocks: Block[] = [cmd(1, "git pull"), cmd(2), cmd(3, "npm run dev")];
  expect(terminalWords(row({ state: "running", command: "npm run dev" }), blocks)).toBe(
    [
      "Its folder: shop-api",
      "Its shell: zsh",
      "Running now: npm run dev",
      "What it last ran:\ngit pull\nnpm run dev",
    ].join("\n"),
  );
});

test("keeps the last eight commands, and says nothing of what it hasn't run", () => {
  const blocks = Array.from({ length: 10 }, (_, at) => cmd(at, `ls ${at}`));
  const words = terminalWords(row({ state: "prompt" }), blocks);
  expect(words).toContain("ls 2\n");
  expect(words).not.toContain("ls 1\n");
  expect(words.endsWith("ls 9")).toBe(true);
  expect(terminalWords(row({ state: "prompt" }), [])).toBe("Its folder: shop-api\nIts shell: zsh");
});
