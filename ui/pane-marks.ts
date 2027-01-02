// A pane's gutter: each command's place in its buffer, from where the twin
// said its marks were, and the mark drawn beside it that opens its tools.
// It owns its markers and decorations; `clear` takes them all away. xterm goes
// over every decoration it was given at each frame, on screen or not, so it is
// given only those near the screen.

import type { IDecoration, IMarker, Terminal } from "@xterm/xterm";
import { agentLabel, BLOCKS_KEPT, type BlockInfo, type MarkAt } from "../src/model.js";

interface PaneBlock {
  info: BlockInfo;
  prompt?: IMarker;
  /** Where its output starts: the line after the command the person typed. */
  output?: IMarker;
  /** Where its end mark was printed: the line after its output. */
  end?: IMarker;
  decoration?: IDecoration;
  /** The rows its decoration spans, to know when to draw it again. */
  rows?: number;
  element?: HTMLElement;
}

export class PaneMarks {
  private blocks = new Map<number, PaneBlock>();

  constructor(
    private readonly term: Terminal,
    /** The folder a command without its info yet ran in. */
    private readonly cwd: () => string,
    /** The person points at a command's mark. */
    private readonly open: (block: BlockInfo, mark: HTMLElement) => void,
  ) {
    // xterm draws what it is given here in the same frame as its rows.
    term.onRender(() => {
      for (const block of this.blocks.values())
        if (!block.decoration && block.info.command && this.within(block, 0)) return this.follow();
    });
    // A reset by a program empties the screen, but leaves our markers their lines.
    term.parser.registerEscHandler({ final: "c" }, () => {
      this.clear();
      return false;
    });
  }

  /** What the backend says of commands: their lines, how they ended, who proposed them. */
  learn(infos: readonly BlockInfo[]): void {
    for (const info of infos) {
      const block = this.blocks.get(info.id) ?? { info };
      block.info = info;
      this.blocks.set(info.id, block);
      this.decorate(block);
    }
    this.trim();
  }

  /** Marks the twin met, as lines from the cursor once their chunk is written. */
  place(marks: readonly MarkAt[]): void {
    for (const mark of marks) {
      const marker = this.term.registerMarker(mark.offset);
      if (!marker) continue;
      const block = this.blocks.get(mark.block) ?? { info: { id: mark.block, cwd: this.cwd() } };
      this.blocks.set(mark.block, block);
      if (mark.at === "end") {
        block.end?.dispose();
        block.end = marker;
      } else if (mark.at === "command") {
        block.output?.dispose();
        block.output = marker;
      } else {
        block.prompt?.dispose();
        block.prompt = marker;
        marker.onDispose(() => {
          block.decoration?.dispose();
          block.output?.dispose();
          block.end?.dispose();
          this.blocks.delete(mark.block);
        });
      }
      this.decorate(block);
    }
    this.trim();
    if (marks.length > 0) this.follow();
  }

  /** Lines wrapped again at a new size: each mark spans its command anew. */
  redraw(): void {
    for (const block of this.blocks.values()) this.decorate(block);
    this.follow();
  }

  /** The folder the shell was in when line `y` was printed. */
  cwdAt(y: number): string | undefined {
    let best: PaneBlock | undefined;
    for (const block of this.blocks.values())
      if (block.prompt && !block.prompt.isDisposed && block.prompt.line <= y)
        if (!best?.prompt || block.prompt.line > best.prompt.line) best = block;
    return best?.info.cwd;
  }

  /** The screen's rows a command's prompt and typed line take, `bottom` the row
   * after them; none once they are gone, or while a full-screen program shows. */
  rowsOf(id: number): { top: number; bottom: number } | undefined {
    const block = this.blocks.get(id);
    const buffer = this.term.buffer.active;
    if (!block?.prompt || block.prompt.isDisposed || buffer.type === "alternate") return undefined;
    const top = block.prompt.line - buffer.viewportY;
    return { top, bottom: top + typedRows(block) };
  }

  /** Every mark goes: the screen is cleared or drawn afresh, or the pane goes. */
  clear(): void {
    for (const block of this.blocks.values()) {
      block.decoration?.dispose();
      block.prompt?.dispose();
      block.output?.dispose();
      block.end?.dispose();
    }
    this.blocks.clear();
  }

  /** Lets go of the oldest commands, past as many as the backend keeps. They
   * aren't in order here: a prompt nothing ran at comes after later commands. */
  private trim() {
    while (this.blocks.size > BLOCKS_KEPT) {
      const oldest = Math.min(...this.blocks.keys());
      const block = this.blocks.get(oldest);
      this.blocks.delete(oldest);
      block?.decoration?.dispose();
      block?.prompt?.dispose();
      block?.output?.dispose();
      block?.end?.dispose();
    }
  }

  /** Draws the marks on screen and a screen above and below it, and takes the
   * others away: several at once, as each change has xterm draw all its rows. */
  private follow() {
    for (const block of this.blocks.values())
      if (!this.within(block, this.term.rows)) this.undecorate(block);
      else if (!block.decoration) this.decorate(block);
  }

  /** Whether its prompt is on screen, or at most `beyond` rows off it. */
  private within({ prompt }: PaneBlock, beyond: number) {
    if (!prompt || prompt.isDisposed) return false;
    const row = prompt.line - this.term.buffer.normal.viewportY;
    return row >= -beyond && row < this.term.rows + beyond;
  }

  private undecorate(block: PaneBlock) {
    block.decoration?.dispose();
    block.decoration = undefined;
    block.element = undefined;
  }

  private decorate(block: PaneBlock) {
    if (!this.within(block, this.term.rows)) return this.undecorate(block);
    if (!block.prompt || !block.info.command) return;
    // A finished command's mark runs from its prompt to its last line of output.
    const rows =
      block.end && !block.end.isDisposed ? Math.max(1, block.end.line - block.prompt.line) : 1;
    if (block.rows !== rows) this.undecorate(block);
    if (!block.decoration) {
      const decoration = this.term.registerDecoration({
        marker: block.prompt,
        x: 0,
        width: 1,
        height: rows,
        layer: "top",
      });
      block.rows = rows;
      if (!decoration) return;
      block.decoration = decoration;
      decoration.onRender((element) => {
        if (block.element === element) return;
        block.element = element;
        element.classList.add("terminal-mark-cell");
        const mark = document.createElement("button");
        mark.type = "button";
        mark.className = "terminal-mark";
        const open = () => this.open(block.info, mark);
        // A finger opens it by its tap, the click: its touch may be a swipe's start.
        mark.addEventListener("pointerenter", ({ pointerType }) => {
          if (pointerType !== "touch") open();
        });
        mark.addEventListener("focus", open);
        mark.addEventListener("click", open);
        element.append(mark);
        styled(block);
      });
    }
    styled(block);
  }
}

/** How many rows a command's prompt and the line typed there take. */
function typedRows({ prompt, output }: PaneBlock): number {
  return prompt && output && !output.isDisposed ? Math.max(1, output.line - prompt.line) : 1;
}

/** A mark says how its command is: running, ended well, or failed, and who proposed it. */
function styled(block: PaneBlock) {
  const mark = block.element?.querySelector<HTMLButtonElement>(".terminal-mark");
  if (!mark) return;
  const { info } = block;
  const state = info.exit === undefined ? "running" : info.exit === 0 ? "ok" : "failed";
  mark.dataset.state = state;
  // The rows the mark spans, and of them the prompt and the command's line,
  // which its tools never cover.
  mark.dataset.rows = String(block.rows ?? 1);
  mark.dataset.typed = String(typedRows(block));
  mark.classList.toggle("by-agent", info.by !== undefined);
  mark.setAttribute(
    "aria-label",
    `${info.command ?? ""}${state === "failed" ? `, failed (code ${info.exit})` : state === "running" ? ", running" : ""}${info.by ? `, proposed by ${agentLabel(info.by)}` : ""}`,
  );
}
