// Answers cut to fit what Matter carries, as Matter measures it: the start of
// a long output goes, never its end.

import { QUARK_LIMITS } from "@matter/sdk";

/** `make`'s answer from the least `start` (0 to `count`) that `fits`;
 * `make(count)` is the answer with nothing left. */
export function fitted<T>(
  count: number,
  make: (start: number) => T,
  fits: (answer: T) => boolean,
): T {
  // Whole, it says nothing of what is left out: it may fit where less doesn't.
  const whole = make(0);
  if (fits(whole)) return whole;
  // Leaving out more of the start never makes an answer longer.
  let low = Math.min(1, count);
  let high = count;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (fits(make(middle))) high = middle;
    else low = middle + 1;
  }
  return make(low);
}

/** `make`'s answer with as much of the end of `text` as `fits`; `cut` says
 * whether any of its start was left out. */
export function withinBudget<T>(
  text: string,
  make: (tail: string, cut: boolean) => T,
  fits: (answer: T) => boolean,
): T {
  return fitted(
    text.length,
    (start) => {
      // Never half a character.
      const code = text.charCodeAt(start);
      const at = code >= 0xdc00 && code <= 0xdfff ? start + 1 : start;
      return make(text.slice(at), at > 0);
    },
    fits,
  );
}

/** The most a read answers: past some 50,000 characters Claude Code hands its
 * agent a file, and the first 2 KB of the answer. */
const READ_BYTES = QUARK_LIMITS.agentResultBytes / 2;

const utf8 = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
/** Whether a read's answer is within that: its text, and the rest as JSON,
 * as Matter measures it. */
export const agentFits = (answer: unknown) =>
  utf8(answer) + utf8({ type: "text", text: "" }) + utf8({}) <= READ_BYTES;
/** Whether a card tool's answer is: the agent reads its structured copy too,
 * and the card under the call keeps `input` and it only within its own limit. */
export const cardFits = (input: unknown) => (answer: unknown) =>
  utf8(answer) + utf8({ type: "text", text: "" }) + utf8({ structuredContent: answer }) <=
    QUARK_LIMITS.agentResultBytes &&
  JSON.stringify({ input, result: answer }).length <= QUARK_LIMITS.cardDataBytes;
