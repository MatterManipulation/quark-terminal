// A terminal's panes: the feed windows read while one shows it, what a pane
// is answered as it catches up, and which pane sizes it. The feed is a state
// with the terminal's id as its input, which Matter opens at a pane's first
// reader and lets go after the last: the terminal is shown while one is open.
// It says how far the terminal's stream has gone, and carries the little a
// terminal prints after a pause, so a key's echo shows with nothing asked. The
// rest is pulled, one answer at a time per pane, so output that runs on is
// never pushed faster than a pane draws it or its line takes it.

import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { carried, type Log, since } from "./log.js";
import type { Feed, Pull } from "./model.js";
import { change, type Parts } from "./parts.js";
import { drawnWithin, marksOf, screenWithin, withCursors } from "./screen.js";

/** The least time between two changes of a feed: as fast as a pane draws,
 * so a stream of output is a change a frame, never one a chunk. */
export const FEED_PACE_MS = 16;
/** How long without a feed is a pause: longer than between the writes of one
 * echo, shorter than between a person's keys. */
export const PAUSE_MS = 4 * FEED_PACE_MS;

/** Whether a pane shows the terminal now: a feed of it is open. */
export const shown = ({ feeds }: Parts) => Effect.map(Ref.get(feeds), (open) => open > 0);

/** Whether `pane` may size it: it does, or no pane does. */
export const mayOwn = (parts: Parts, pane: string) =>
  Effect.map(SubscriptionRef.get(parts.owner), (owner) => owner === undefined || owner === pane);

/** `pane` sizes the terminal from now on. */
export const owns = ({ owner }: Parts, pane: string) => SubscriptionRef.set(owner, pane);

/** The feed as it is now: the newest step, the pane that sizes it, and the
 * steps it carries. */
const feedOf = (seq: number, owner: string | undefined, steps: Feed["steps"] = []): Feed => ({
  seq,
  owner: owner ?? null,
  steps,
});

export const feedNow = ({ log, owner }: Parts) =>
  Effect.zipWith(SubscriptionRef.get(log), SubscriptionRef.get(owner), (now, by) =>
    feedOf(now.seq, by),
  );

/** A feed of it open for the scope, which Matter keeps from the feed's first
 * reader to its last: the terminal is shown meanwhile, and a pane showing it
 * has seen what finished there. Letting the last go leaves the size to
 * whichever pane comes next. */
export const feedOpen = (parts: Parts) =>
  Effect.acquireRelease(
    Effect.andThen(
      Ref.update(parts.feeds, (open) => open + 1),
      change(parts, (was) => (was.unseen ? { ...was, unseen: false } : was)),
    ),
    () =>
      Effect.flatMap(
        Ref.updateAndGet(parts.feeds, (open) => open - 1),
        (open) => (open === 0 ? SubscriptionRef.set(parts.owner, undefined) : Effect.void),
      ),
  );

/** A feed as it was published: when, how far the stream had gone, and how far
 * at the last pause. */
interface Fed {
  readonly at: number;
  readonly seq: number;
  readonly paused: number;
}

/** The steps since the feed `was`, none at the first, while feeds can carry
 * all that was printed since the last pause; and this feed, for the next. */
const following = (was: Fed | undefined, log: Log, at: number) => {
  // Only who sizes it changed: nothing was printed, and a pause goes on.
  if (was && was.seq === log.seq) return { steps: [], fed: was };
  const seq = was?.seq ?? log.seq;
  const paused = was && at - was.at < PAUSE_MS ? was.paused : seq;
  const steps = carried(log, paused).filter((step) => step.seq > seq);
  return { steps, fed: { at, seq: log.seq, paused } };
};

/** What a feed's work does: `publish` hears each change of how far the
 * stream has gone and who sizes it, the newest a frame apart at most, with
 * the steps since the one before while little is printed. */
export const feeding = <E>(parts: Parts, publish: (feed: Feed) => Effect.Effect<void, E>) =>
  Stream.zipLatest(SubscriptionRef.changes(parts.log), SubscriptionRef.changes(parts.owner)).pipe(
    Stream.changesWith(([was, by], [now, to]) => was.seq === now.seq && by === to),
    // The newest only, a frame apart: what a pane hasn't drawn yet it pulls.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    // After the buffer: the steps since a feed that was published.
    Stream.mapAccumEffect(
      () => undefined as Fed | undefined,
      (was, [log, owner]) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const { steps, fed } = following(was, log, now);
          return [fed, [feedOf(log.seq, owner, steps)]] as const;
        }),
    ),
    Stream.runForEach((feed) => Effect.andThen(publish(feed), Effect.sleep(FEED_PACE_MS))),
  );

/** Its screen to send, whole sequences only; undefined while it is too large to. */
export const screen = (parts: Parts) =>
  Effect.suspend(() => {
    const { twin } = parts;
    const data = screenWithin(twin);
    return fitting(parts, data === undefined ? undefined : withCursors(data, twin.xterm));
  });

/** Its screen to keep, as `screen` is to send. */
export const drawn = (parts: Parts) =>
  Effect.suspend(() => fitting(parts, drawnWithin(parts.twin)));

/** `data` of its screen, its row saying so while it is too large. */
const fitting = <A>(parts: Parts, data: A | undefined) => {
  const tooLarge = data === undefined;
  return Effect.as(
    change(parts, (was) =>
  });

/** Its screen to keep, as `screen` is to send. */
export const drawn = (parts: Parts) =>
  Effect.suspend(() => fitting(parts, drawnWithin(parts.twin)));

/** `data` of its screen, its row saying so while it is too large. */
const fitting = <A>(parts: Parts, data: A | undefined) => {
  const tooLarge = data === undefined;
  return Effect.as(
    change(parts, (was) =>
      was.screenTooLarge === tooLarge ? was : { ...was, screenTooLarge: tooLarge },
    ),
    data,
  );
};

/** The whole screen as the twin holds it now, between writes. */
const snapshot = (parts: Parts) =>
  parts.serial(
    Effect.gen(function* () {
      const { xterm } = parts.twin;
      const buffer = xterm.buffer.active;
      const { blocks } = yield* SubscriptionRef.get(parts.state);
      const kept = marksOf(blocks, buffer.baseY + buffer.cursorY);
      const data = yield* screen(parts);
      return {
        kind: "snapshot" as const,
        seq: (yield* SubscriptionRef.get(parts.log)).seq,
        cols: xterm.cols,
        rows: xterm.rows,
        // Taken mid-sequence, the start of that sequence too: a pane's
        // parser then reads what follows as the twin's did.
        data: data === undefined ? null : data + parts.twin.unfinished(),
        marks: buffer.type === "normal" ? kept.marks : [],
        blocks: kept.blocks,
      };
    }),
  );

/** Answers a pane at once: the whole screen to start or after a gap, else
 * the steps after `after`, which may be none. */
export const pull = (parts: Parts, after: number | undefined): Effect.Effect<Pull> =>
  Effect.gen(function* () {
    const steps =
      after === undefined ? undefined : since(yield* SubscriptionRef.get(parts.log), after);
    return steps ? { kind: "steps" as const, steps } : yield* snapshot(parts);
  });
