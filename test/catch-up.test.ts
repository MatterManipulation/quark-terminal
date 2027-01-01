// @vitest-environment jsdom
// How a pane catches up with its terminal: what it pulls once its feed says
// the stream went on, what it draws, and what it does when a pull fails. The
// screen is a real xterm; the pulls are answered by the test.

import type { Ran } from "@matter/sdk/window";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Pull, Step } from "../src/model.js";
import { catchUp, type Heard, STEPS_BACK, STOPPED_READING } from "../ui/catch-up.js";
import { paneScreen } from "../ui/pane-screen.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const screenOf = (cols = 20, rows = 4) => {
  const term = new Terminal({ cols, rows, allowProposedApi: true });
  return paneScreen(
    { term, fit: new FitAddon(), search: new SearchAddon(), dispose: () => term.dispose() },
    () => "/",
    () => undefined,
  );
};
const shown = (screen: ReturnType<typeof screenOf>) =>
  Array.from({ length: screen.term.rows }, (_, y) =>
    screen.term.buffer.active.getLine(y)?.translateToString(true),
  )
    .join("\n")
    .trimEnd();

const snapshot = (seq: number, data: string | null): Pull => ({
  kind: "snapshot",
  seq,
  cols: 20,
  rows: 4,
  data,
  marks: [],
  blocks: [],
});
const printed = (...steps: readonly [seq: number, data: string][]): Pull => ({
  kind: "steps",
  steps: steps.map(([seq, data]) => ({ kind: "printed", seq, data, marks: [], blocks: [] })),
});
interface Problem {
  readonly message: string;
}
const failed = { ok: false as const, problem: { message: "Terminal isn't running." } };
/** Lets every promise the pane is waiting on settle. */
const settled = () => vi.runAllTimersAsync();

/** A terminal the test answers for: each pull waits until the test says. */
function asked() {
  const calls: { after: number | undefined; answer(ran: Ran<Pull, Problem>): void }[] = [];
  const ask = (after: number | undefined) =>
    new Promise<Ran<Pull, Problem>>((answer) => {
      calls.push({ after, answer });
    });
  const answer = async (ran: Ran<Pull, Problem> | Pull) => {
    calls[calls.length - 1]?.answer("kind" in ran ? { ok: true, value: ran } : ran);
    await settled();
  };
  return { calls, ask, answer, afters: () => calls.map((call) => call.after) };
}

test("it draws the whole screen first, then the steps up to what its feed says", async () => {
  const screen = screenOf();
  const terminal = asked();
  const heard: Heard[] = [];
  const pane = catchUp({ ask: terminal.ask, screen, heard: (said) => heard.push(said) });
  pane.want(7);
  await settled();
  await terminal.answer(snapshot(7, "hello"));
  // Drawn to where the feed is: nothing more is asked until it moves.
  expect(terminal.afters()).toEqual([undefined]);
  pane.want(8);
  await settled();
  await terminal.answer(printed([8, " there"]));
  expect(terminal.afters()).toEqual([undefined, 7]);
  expect(shown(screen)).toBe("hello there");
  expect(heard).toEqual([
    { kind: "drawn", unavailable: false },
    { kind: "drawn", unavailable: false },
  ]);
});

test("one pull at a time: what the feed says meanwhile is pulled next, to the newest", async () => {
  const screen = screenOf();
  const terminal = asked();
  const pane = catchUp({ ask: terminal.ask, screen, heard: () => undefined });
  pane.want(1);
  await settled();
  // The stream goes on three times while the first pull is out.
  pane.want(2);
  pane.want(3);
  pane.want(4);
  await settled();
  expect(terminal.calls).toHaveLength(1);
  await terminal.answer(snapshot(1, "a"));
  expect(terminal.afters()).toEqual([undefined, 1]);
  await terminal.answer(printed([2, "b"], [3, "c"], [4, "d"]));
  expect(terminal.calls).toHaveLength(2);
  expect(shown(screen)).toBe("abcd");
});

test("an answer that goes past the feed's step asks nothing more", async () => {
  const screen = screenOf();
  const terminal = asked();
  const pane = catchUp({ ask: terminal.ask, screen, heard: () => undefined });
  pane.want(3);
  await settled();
  // The terminal printed on while the feed said 3: the answer brings it to 5.
  await terminal.answer(snapshot(5, "ahead"));
  await settled();
  expect(terminal.calls).toHaveLength(1);
});

test("an answer that brings nothing ends the pulling", async () => {
  const screen = screenOf();
  const terminal = asked();
  const pane = catchUp({ ask: terminal.ask, screen, heard: () => undefined });
  pane.want(9);
  await settled();
  await terminal.answer(snapshot(5, "a"));
  expect(terminal.afters()).toEqual([undefined, 5]);
  await terminal.answer({ kind: "steps", steps: [] });
  await settled();
  expect(terminal.calls).toHaveLength(2);
});

test("a pane whose feed is no longer read asks nothing after the answer under way", async () => {
  const screen = screenOf();
  const terminal = asked();
  const pane = catchUp({ ask: terminal.ask, screen, heard: () => undefined });
  pane.want(9);
  await settled();
  // Out of sight: its feed is unread.
  pane.want(undefined);
  await terminal.answer(snapshot(5, "drawn"));
  await settled();
  expect(terminal.calls).toHaveLength(1);
  expect(shown(screen)).toBe("drawn");
});

test("a pull that fails is said, and the feed's next change asks for the whole screen", async () => {
  const screen = screenOf();
  const terminal = asked();
  const heard: Heard[] = [];
  const pane = catchUp({ ask: terminal.ask, screen, heard: (said) => heard.push(said) });
  pane.want(3);
  await settled();
  await terminal.answer(snapshot(3, "before"));
  pane.want(4);
  await settled();
  await terminal.answer(failed);
  expect(heard.at(-1)).toEqual({ kind: "failed", problem: failed.problem });
  // Nothing is asked again of its own accord.
  await vi.advanceTimersByTimeAsync(60_000);
  expect(terminal.calls).toHaveLength(2);
  pane.want(5);
  await settled();
  expect(terminal.afters()).toEqual([undefined, 3, undefined]);
  await terminal.answer(snapshot(5, "after"));
  expect(shown(screen)).toBe("after");
});

test("a pane that left asks nothing more, and draws nothing that arrives late", async () => {
  const screen = screenOf();
  const terminal = asked();
  const pane = catchUp({ ask: terminal.ask, screen, heard: () => undefined });
  pane.want(1);
  await settled();
  pane.stop();
  await terminal.answer(snapshot(1, "late"));
  pane.want(2);
  await settled();
  expect(terminal.calls).toHaveLength(1);
  expect(shown(screen)).toBe("");

  // A pull taken away as the pane leaves says nothing.
  const interrupted = asked();
  const heard: Heard[] = [];
  catchUp({ ask: interrupted.ask, screen: screenOf(), heard: (said) => heard.push(said) }).want(1);
  await settled();
  await interrupted.answer({ ok: false, reason: "interrupted" });
  expect(heard).toEqual([]);
});

test("a pane seen again asks from the step it drew, even mid-draw: nothing lost or drawn twice", async () => {
  const screen = screenOf();
  const first = asked();
  // Told as each answer starts to be written to the screen.
  let drawing = (_seq: number) => {};
  const watched = {
    ...screen,
    draw: (answer: Pull) => {
      drawing(answer.kind === "snapshot" ? answer.seq : (answer.steps.at(-1)?.seq ?? 0));
      return screen.draw(answer);
    },
  };
  const hidden = catchUp({ ask: first.ask, screen: watched, heard: () => undefined });
  hidden.want(1);
  await settled();
  await first.answer(snapshot(1, "a"));
  hidden.want(2);
  await settled();
  // It goes out of sight while its last answer is being written.
  const underWay = new Promise<void>((started) => {
    drawing = (seq) => {
      if (seq === 2) started();
    };
  });
  first.calls.at(-1)?.answer({ ok: true, value: printed([2, "b"]) });
  await underWay;
  hidden.stop();
  const second = asked();
  catchUp({ ask: second.ask, screen, heard: () => undefined }).want(3);
  await settled();
  // Not from step 1, which would draw step 2 a second time.
  expect(second.afters()).toEqual([2]);
  await second.answer(printed([3, "c"]));
  expect(shown(screen)).toBe("abc");
});

test("a new pane on a kept screen goes on from it when little was printed, else draws it whole", async () => {
  const screen = screenOf();
  const last = asked();
  const left = catchUp({ ask: last.ask, screen, heard: () => undefined });
  left.want(1);
  await settled();
  await last.answer(snapshot(1, "a"));
  left.stop();
  const near = asked();
  const back = catchUp({ ask: near.ask, screen, heard: () => undefined });
  back.want(1 + STEPS_BACK);
  await settled();
  expect(near.afters()).toEqual([1]);
  await near.answer(printed([1 + STEPS_BACK, "b"]));
  // In sight, a pane far behind goes on as it did.
  const further = 1_000 + STEPS_BACK;
  back.want(further);
  await settled();
  expect(near.afters()).toEqual([1, 1 + STEPS_BACK]);
  await near.answer(printed([further, "c"]));
  expect(shown(screen)).toBe("abc");
  back.stop();
  const far = asked();
  catchUp({ ask: far.ask, screen, heard: () => undefined }).want(further + 1 + STEPS_BACK);
  await settled();
  expect(far.afters()).toEqual([undefined]);
  await far.answer(snapshot(further + 1 + STEPS_BACK, "whole"));
  expect(shown(screen)).toBe("whole");
});

test("a kept screen far behind is asked for whole again when its first pull is taken away", async () => {
  const screen = screenOf();
  const last = asked();
  const left = catchUp({ ask: last.ask, screen, heard: () => undefined });
  left.want(1);
  await settled();
  await last.answer(snapshot(1, "a"));
  left.stop();
  const terminal = asked();
  catchUp({ ask: terminal.ask, screen, heard: () => undefined }).want(2 + STEPS_BACK);
  await settled();
  await terminal.answer({ ok: false, reason: "interrupted" });
  expect(terminal.afters()).toEqual([undefined, undefined]);
  await terminal.answer(snapshot(2 + STEPS_BACK, "whole"));
  expect(shown(screen)).toBe("whole");
});

test("a kept screen whose last answer was drawn in part is drawn whole for the next pane", async () => {
  const screen = screenOf();
  const first = asked();
  const left = catchUp({ ask: first.ask, screen, heard: () => undefined });
  left.want(1);
  await settled();
  await first.answer(snapshot(1, "a"));
  vi.spyOn(screen.term, "write").mockImplementationOnce(() => {
    throw new Error("Bad sequence");
  });
  left.want(2);
  await settled();
  // The pane leaves as its last answer is being drawn.
  first.calls.at(-1)?.answer({ ok: true, value: printed([2, "b"]) });
  await Promise.resolve();
  await Promise.resolve();
  left.stop();
  await settled();
  const second = asked();
  catchUp({ ask: second.ask, screen, heard: () => undefined }).want(2);
  await settled();
  expect(second.afters()).toEqual([undefined]);
});

test("a screen too large to send is said, takes nothing, and is asked for whole once it changes", async () => {
  const screen = screenOf();
  const terminal = asked();
  const heard: Heard[] = [];
  const pane = catchUp({ ask: terminal.ask, screen, heard: (said) => heard.push(said) });
  pane.want(4);
  await settled();
  await terminal.answer(snapshot(4, null));
  expect(heard).toEqual([{ kind: "drawn", unavailable: true }]);
  pane.want(5);
  await settled();
  await terminal.answer(printed([5, "more"]));
  expect(shown(screen)).toBe("");
  expect(terminal.afters()).toEqual([undefined, 4, undefined]);
  await terminal.answer(snapshot(5, "fits"));
  expect(shown(screen)).toBe("fits");
  expect(heard.at(-1)).toEqual({ kind: "drawn", unavailable: false });
});

test("a pull refused while another of the pane's runs says the pane stopped reading, and reads again when asked", async () => {
  const screen = screenOf();
  const terminal = asked();
  const heard: Heard[] = [];
  const pane = catchUp({ ask: terminal.ask, screen, heard: (said) => heard.push(said) });
  pane.want(3);
  await settled();
  await terminal.answer({ ok: false, reason: "busy" });
  expect(heard).toEqual([{ kind: "failed", problem: STOPPED_READING }]);
  expect(terminal.calls).toHaveLength(1);
  // Read again: the whole screen, as far as the feed has said.
  pane.again();
  await settled();
  expect(terminal.afters()).toEqual([undefined, undefined]);
  await terminal.answer(snapshot(3, "back"));
  expect(shown(screen)).toBe("back");
});

test("a pull taken away while the pane still reads is asked again from where it drew", async () => {
  const screen = screenOf();
  const terminal = asked();
  const heard: Heard[] = [];
  const pane = catchUp({ ask: terminal.ask, screen, heard: (said) => heard.push(said) });
  pane.want(3);
  await settled();
  await terminal.answer(snapshot(2, "first"));
  await terminal.answer({ ok: false, reason: "interrupted" });
  expect(terminal.afters()).toEqual([undefined, 2, 2]);
  await terminal.answer(printed([3, " more"]));
  expect(shown(screen)).toBe("first more");
  expect(heard.filter((said) => said.kind === "failed")).toEqual([]);
});

/** What a feed carries: small printed steps. */
const carrying = (...steps: readonly [seq: number, data: string][]): readonly Step[] =>
  steps.map(([seq, data]) => ({ kind: "printed", seq, data, marks: [], blocks: [] }));

/** A pane that has drawn "a", step 1. */
const drawnTo1 = async () => {
  const screen = screenOf();
  const terminal = asked();
  const heard: Heard[] = [];
  const pane = catchUp({ ask: terminal.ask, screen, heard: (said) => heard.push(said) });
  pane.want(1);
  await settled();
  await terminal.answer(snapshot(1, "a"));
  return { screen, terminal, heard, pane };
};

test("steps its feed carries are drawn with nothing asked, a resize and a clear among them", async () => {
  const { screen, terminal, heard, pane } = await drawnTo1();
  pane.want(2, carrying([2, "b"]));
  await settled();
  expect(shown(screen)).toBe("ab");
  pane.want(4, [{ kind: "resize", seq: 3, cols: 30, rows: 5 }, ...carrying([4, "\r\nc"])]);
  await settled();
  expect([screen.term.cols, screen.term.rows]).toEqual([30, 5]);
  expect(shown(screen)).toBe("ab\nc");
  pane.want(6, [{ kind: "clear", seq: 5 }, ...carrying([6, "d"])]);
  await settled();
  expect(shown(screen)).toBe("cd");
  expect(terminal.calls).toHaveLength(1);
  expect(heard).toEqual(Array(4).fill({ kind: "drawn", unavailable: false }));
});

test("feeds that come as one is drawn are all drawn, with nothing asked", async () => {
  const { screen, terminal, pane } = await drawnTo1();
  pane.want(2, carrying([2, "b"]));
  pane.want(3, carrying([3, "c"]));
  pane.want(4, carrying([4, "d"]));
  await settled();
  expect(shown(screen)).toBe("abcd");
  expect(terminal.calls).toHaveLength(1);
});

test("a pane that missed a feed pulls from the step it drew: nothing lost, drawn twice or out of order", async () => {
  const { screen, terminal, pane } = await drawnTo1();
  // The feed that carried 2 never came, and one carrying 4 comes as it pulls.
  pane.want(3, carrying([3, "c"]));
  await settled();
  expect(terminal.afters()).toEqual([undefined, 1]);
  pane.want(4, carrying([4, "d"]));
  await terminal.answer(printed([2, "b"], [3, "c"]));
  expect(shown(screen)).toBe("abcd");
  // Too much was printed for one feed to carry: the next goes on only once it is pulled.
  pane.want(6);
  pane.want(7, carrying([7, "g"]));
  await settled();
  expect(terminal.afters()).toEqual([undefined, 1, 4]);
  await terminal.answer(printed([5, "e"], [6, "f"], [7, "g"]));
  expect(shown(screen)).toBe("abcdefg");
  expect(terminal.calls).toHaveLength(3);
});

test("a feed said again, as its connection comes back, asks nothing, and the next is drawn", async () => {
  const { screen, terminal, pane } = await drawnTo1();
  pane.want(1, carrying([1, "a"]));
  await settled();
  expect(terminal.calls).toHaveLength(1);
  pane.want(2, carrying([2, "b"]));
  await settled();
  expect(shown(screen)).toBe("ab");
  expect(terminal.calls).toHaveLength(1);
});

test("a pull that brings nothing leaves no step undrawn that its feed named meanwhile", async () => {
  const { screen, terminal, pane } = await drawnTo1();
  pane.want(2);
  await settled();
  // The terminal printed on: the answer goes past the feed, whose next is behind it.
  await terminal.answer(printed([2, "b"], [3, "c"], [4, "d"]));
  pane.want(3, carrying([3, "c"]));
  await settled();
  expect(terminal.afters()).toEqual([undefined, 1, 4]);
  // Answered before 5 was printed, heard after its feed.
  pane.want(5, carrying([5, "e"]));
  await terminal.answer({ kind: "steps", steps: [] });
  expect(shown(screen)).toBe("abcde");
  expect(terminal.calls).toHaveLength(3);
  // A step the terminal never answers with is asked for once.
  pane.want(9);
  await settled();
  await terminal.answer({ kind: "steps", steps: [] });
  expect(terminal.calls).toHaveLength(4);
});

test("two panes at different steps read one feed: the one behind pulls", async () => {
  const ahead = await drawnTo1();
  const behind = await drawnTo1();
  ahead.pane.want(2, carrying([2, "b"]));
  for (const { pane } of [ahead, behind]) pane.want(3, carrying([3, "c"]));
  await settled();
  expect(ahead.terminal.calls).toHaveLength(1);
  expect(behind.terminal.afters()).toEqual([undefined, 1]);
  await behind.terminal.answer(printed([2, "b"], [3, "c"]));
  for (const { screen } of [ahead, behind]) expect(shown(screen)).toBe("abc");
});

test("a pane seen again draws what its feed carries only when it missed nothing", async () => {
  const { screen, terminal, pane } = await drawnTo1();
  pane.want(undefined);
  pane.want(2, carrying([2, "b"]));
  await settled();
  expect(shown(screen)).toBe("ab");
  pane.want(undefined);
  pane.want(5, carrying([5, "e"]));
  await settled();
  expect(terminal.afters()).toEqual([undefined, 2]);
  // Drawn anew as Terminal started again, its steps numbered from 1.
  await terminal.answer(snapshot(5, "abcde"));
  pane.want(1, carrying([1, "x"]));
  await settled();
  expect(terminal.afters()).toEqual([undefined, 2, 5]);
  await terminal.answer(snapshot(1, "x"));
  expect(shown(screen)).toBe("x");
});

test("a screen too large to send is asked for whole as its feed carries a step", async () => {
  const { screen, terminal, heard, pane } = await drawnTo1();
  pane.want(2);
  await settled();
  await terminal.answer(snapshot(2, null));
  pane.want(3, carrying([3, "more"]));
  await settled();
  expect(shown(screen)).toBe("");
  expect(terminal.afters()).toEqual([undefined, 1, undefined]);
  expect(heard.at(-1)).toEqual({ kind: "drawn", unavailable: true });
  await terminal.answer(snapshot(3, "fits"));
  expect(shown(screen)).toBe("fits");
});

test("a carried step past a screen that can't be shown is tried once, not for ever", async () => {
  const screen = screenOf();
  const terminal = asked();
  const pane = catchUp({ ask: terminal.ask, screen, heard: () => undefined });
  pane.want(2);
  await settled();
  await terminal.answer(snapshot(2, null));
  // Its feed names a step the terminal, started again, doesn't have.
  pane.want(3, [{ kind: "printed", seq: 3, data: "c", marks: [], blocks: [] }]);
  await settled();
  await terminal.answer(snapshot(2, null));
  await terminal.answer(printed());
  expect(terminal.afters()).toEqual([undefined, undefined, 2]);
});

test("a carried step that can't be drawn is said, and the next feed asks for the whole screen", async () => {
  const { screen, terminal, heard, pane } = await drawnTo1();
  const writing = vi.spyOn(screen.term, "write").mockImplementationOnce(() => {
    throw new Error("Bad sequence");
  });
  pane.want(2, carrying([2, "b"]));
  await settled();
  expect(heard.at(-1)).toMatchObject({ kind: "failed", cause: new Error("Bad sequence") });
  pane.want(3, carrying([3, "c"]));
  await settled();
  expect(terminal.afters()).toEqual([undefined, undefined]);
  await terminal.answer(snapshot(3, "abc"));
  expect(shown(screen)).toBe("abc");
  writing.mockRestore();
});

test("a draw failure keeps its cause, and Read again draws the whole screen", async () => {
  const real = screenOf();
  let breaks = true;
  const screen = {
    ...real,
    draw: (answer: Pull) =>
      breaks ? Promise.reject(new Error("Bad sequence")) : real.draw(answer),
  };
  const terminal = asked();
  const heard: Heard[] = [];
  const pane = catchUp({ ask: terminal.ask, screen, heard: (said) => heard.push(said) });
  pane.want(1);
  await settled();
  await terminal.answer(snapshot(1, "lost"));
  expect(heard).toEqual([
    {
      kind: "failed",
      problem: {
        message: "This terminal couldn't be shown.",
      },
      cause: new Error("Bad sequence"),
    },
  ]);
  breaks = false;
  pane.again();
  await settled();
  expect(terminal.afters()).toEqual([undefined, undefined]);
  await terminal.answer(snapshot(1, "drawn"));
  expect(shown(real)).toBe("drawn");
});

test("a screen whose draw threw draws again: one failure never poisons the ones after it", async () => {
  const screen = screenOf();
  const writing = vi.spyOn(screen.term, "write").mockImplementationOnce(() => {
    throw new Error("Bad sequence");
  });
  const terminal = asked();
  const heard: Heard[] = [];
  const pane = catchUp({ ask: terminal.ask, screen, heard: (said) => heard.push(said) });
  pane.want(1);
  await settled();
  await terminal.answer(snapshot(1, "lost"));
  expect(heard.at(-1)).toMatchObject({ kind: "failed" });
  pane.again();
  await settled();
  // Asked again for the whole screen, and drawn.
  expect(terminal.afters()).toEqual([undefined, undefined]);
  await terminal.answer(snapshot(1, "drawn"));
  expect(shown(screen)).toBe("drawn");
  writing.mockRestore();
});

test("an answer of many small steps is drawn without a timer for each", async () => {
  const screen = screenOf();
  await Promise.all([screen.draw(snapshot(0, "")), settled()]);
  const timers = vi.spyOn(globalThis, "setTimeout");
  const steps = Array.from({ length: 1_000 }, (_, n): [number, string] => [n + 1, `\r${n + 1}`]);
  await Promise.all([screen.draw(printed(...steps)), settled()]);
  expect(shown(screen)).toBe("1000");
  expect(await screen.cursor()).toBe(1_000);
  // One to begin, and one each time xterm lets the page draw.
  expect(timers.mock.calls.length).toBeLessThan(100);
  timers.mockRestore();
});

/** A step that prints a line at which command `id`, run in `/id`, has its prompt. */
const prompted = (seq: number, id: number) => ({
  kind: "printed" as const,
  seq,
  data: `\r\n${id}`,
  marks: [{ block: id, at: "prompt" as const, offset: 0, x: 0 }],
  blocks: [{ id, cwd: `/${id}` }],
});

test("each step's marks are placed at its own cursor, with a resize and a clear between", async () => {
  const screen = screenOf();
  const drawn = (steps: Extract<Pull, { kind: "steps" }>["steps"]) =>
    Promise.all([screen.draw({ kind: "steps", steps }), settled()]);
  const folders = () => [0, 1, 2, 3, 4].map((y) => screen.marks.cwdAt(y));
  await drawn([
    prompted(1, 1),
    prompted(2, 2),
    { kind: "resize", seq: 3, cols: 10, rows: 6 },
    prompted(4, 3),
    prompted(5, 4),
  ]);
  expect(screen.term.cols).toBe(10);
  expect(folders()).toEqual([undefined, "/1", "/2", "/3", "/4"]);
  await drawn([prompted(6, 5), { kind: "clear", seq: 7 }, prompted(8, 6), prompted(9, 7)]);
  // The line the cursor was on stays, at the top.
  expect(shown(screen)).toBe("5\n6\n7");
  expect(folders()).toEqual([undefined, "/6", "/7", "/7", "/7"]);
});

test("a step whose marks throw fails its answer, and none of it is drawn into the screen after", async () => {
  const screen = screenOf();
  await Promise.all([screen.draw(snapshot(1, "before")), settled()]);
  const placing = vi.spyOn(screen.marks, "place").mockImplementationOnce(() => {
    // Long enough that xterm lets the page draw before the text after it.
    vi.advanceTimersByTime(1_000);
    throw new Error("No such line");
  });
  const failure = screen.draw(printed([2, "b"], [3, "c"], [4, "d"])).catch((cause) => cause);
  // Asked as it draws, by a pane that came again: not from a step in the answer.
  const next = screen.cursor();
  const after = failure.then(() => screen.draw(snapshot(4, "whole")));
  await settled();
  expect(await failure).toEqual(new Error("No such line"));
  expect(await next).toBeUndefined();
  await after;
  expect(shown(screen)).toBe("whole");
  placing.mockRestore();
});
