// Where xterm's parser stands at the end of what it has read: in ground, or
// partway through an escape sequence. It only reads, never changes a byte.
// A pane that starts from a snapshot taken mid-sequence is given the start
// of that sequence too, so its parser reads what follows as the twin's did:
// the rest of a mark of ours goes to the OSC handler that swallows it, never
// to the screen. Its states follow xterm's transition table
// (EscapeSequenceParser.ts), including the C1 controls it reads.

/** The most of an unfinished sequence kept to replay: past it, only its
 * head (its introducer, and an OSC's number or a DCS's parameters). */
const UNFINISHED_MAX = 16 * 1024;

type At =
  | "ground"
  | "escape"
  | "escapeIntermediate"
  | "csi"
  | "osc"
  | "dcsHead"
  | "dcsBody"
  | "sos";

export class SequenceTracker {
  private at: At = "ground";
  /** The unfinished sequence, as read so far. */
  private raw = "";
  /** How much of `raw` is its head: enough to put a parser in its state. */
  private head = 0;
  private full = true;
  /** An OSC's number is still being read. */
  private numbering = false;

  /** What a parser starting now must read first to stand where xterm stands:
   * empty in ground. */
  get unfinished(): string {
    return this.at === "ground" ? "" : this.raw;
  }

  read(chunk: string): void {
    for (let i = 0; i < chunk.length; i++) {
      const code = chunk.charCodeAt(i);
      if (this.at === "ground" && code !== 0x1b && (code < 0x80 || code > 0x9f)) continue;
      this.step(code, chunk[i] as string);
    }
  }

  private step(code: number, char: string) {
    // xterm's transitions from anywhere.
    if (code === 0x1b) return this.begin("escape", char);
    if (code === 0x9d) return this.begin("osc", char);
    if (code === 0x90) return this.begin("dcsHead", char);
    if (code === 0x9b) return this.begin("csi", char);
    if (code === 0x98 || code === 0x9e || code === 0x9f) return this.begin("sos", char);
    if (code === 0x18 || code === 0x1a || (code >= 0x80 && code <= 0x9f)) return this.end();
    // C0 controls run where they are, or are ignored, without leaving the
    // state; inside a DCS they are its data.
    const control = code < 0x20 && code !== 0x07;
    switch (this.at) {
      case "ground":
        return;
      case "escape":
        if (control || code === 0x07 || code === 0x7f) return;
        if (char === "[") return this.become("csi", char);
        if (char === "]") return this.become("osc", char);
        if (char === "P") return this.become("dcsHead", char);
        if (char === "X" || char === "^" || char === "_") return this.become("sos", char);
        if (code >= 0x20 && code <= 0x2f) return this.become("escapeIntermediate", char);
        return this.end();
      case "escapeIntermediate":
        if (control || code === 0x07 || code === 0x7f) return;
        if (code >= 0x20 && code <= 0x2f) return this.add(char, true);
        return this.end();
      case "csi":
        if (control || code === 0x07 || code === 0x7f) return;
        if (code >= 0x20 && code <= 0x3f) return this.add(char, true);
        return this.end();
      case "osc":
        if (code === 0x07) return this.end();
        if (control) return;
        {
          // Its number, to its first `;`, is its head.
          const head = this.numbering;
          if (char === ";") this.numbering = false;
          return this.add(char, head);
        }
      case "dcsHead":
        if (control || code === 0x07 || code === 0x7f) return;
        if (code >= 0x40 && code <= 0x7e) {
          this.add(char, true);
          this.at = "dcsBody";
          return;
        }
        return this.add(char, true);
      case "dcsBody":
        return this.add(char, false);
      case "sos":
        return;
    }
  }

  private begin(at: At, char: string) {
    this.at = at;
    this.raw = char;
    this.head = char.length;
    this.full = true;
    this.numbering = at === "osc";
  }

  /** ESC followed by its next character: one sequence, its head so far. */
  private become(at: At, char: string) {
    this.at = at;
    this.numbering = at === "osc";
    this.add(char, true);
  }

  private add(char: string, head: boolean) {
    if (!this.full) return;
    this.raw += char;
    if (head) this.head = this.raw.length;
    if (this.raw.length > UNFINISHED_MAX) {
      this.raw = this.raw.slice(0, Math.min(this.head, UNFINISHED_MAX));
      this.full = false;
    }
  }

  private end() {
    this.at = "ground";
    this.raw = "";
    this.head = 0;
    this.full = true;
  }
}
