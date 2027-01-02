// @vitest-environment jsdom
// What a window keeps of the terminals it just showed: how much, which go
// first, and that what goes is let go of.

import { act, Suspense, use } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import {
  KEPT_BYTES,
  KEPT_BYTES_COMPACT,
  KEPT_SCREENS,
  KeptScreens,
  useKeptScreens,
} from "../ui/kept-screens.js";
import type { PaneScreen } from "../ui/pane-screen.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

/** A screen of `lines` lines, 130 columns wide, and whether it is gone. */
function screenOf(lines: number, unavailable = false) {
  const made = { gone: false };
  const screen = {
    term: { cols: 130, buffer: { normal: { length: lines } } },
    unavailable: () => unavailable,
    dispose: () => {
      made.gone = true;
    },
  } as unknown as PaneScreen;
  return Object.assign(made, { screen });
}

const closing: (() => void)[] = [];
function windowOf(most = KEPT_BYTES) {
  const screens = new KeptScreens();
  closing.push(screens.opened(most));
  return screens;
}
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

/** Leaves a screen of each of `lines` lines in turn: which are still kept. */
function keptOf(screens: KeptScreens, lines: readonly number[]) {
  const left = lines.map((count) => screenOf(count));
  for (const [index, { screen }] of left.entries()) screens.leave(`t${index}`, screen);
  return left.map(({ gone }) => !gone);
}

test("terminals are kept by what their history takes, the last ones left first", () => {
  expect(keptOf(windowOf(), Array(8).fill(10_000))).toEqual([
    ...Array(3).fill(false),
    ...Array(5).fill(true),
  ]);
});

test("one of 50,000 lines is kept alone, with the small ones that still fit", () => {
  expect(keptOf(windowOf(), [1_000, 50_000, 50_000, 1_000])).toEqual([true, false, true, true]);
});

test("however small, no more than a few are kept", () => {
  expect(keptOf(windowOf(), Array(40).fill(24)).filter(Boolean)).toHaveLength(KEPT_SCREENS);
});

test("a phone's page keeps less, and no history too long for it", () => {
  expect(keptOf(windowOf(KEPT_BYTES_COMPACT), [10_000, 10_000, 50_000])).toEqual([
    false,
    true,
    false,
  ]);
});

test("the windows of a page share the limit, and each takes only its own", () => {
  const [one, other] = [windowOf(), windowOf()];
  const first = screenOf(50_000);
  one.leave("tapi00", first.screen);
  expect(other.take("tapi00")).toBeUndefined();
  other.leave("tapi00", screenOf(50_000).screen);
  expect(first.gone).toBe(true);
  expect(one.take("tapi00")).toBeUndefined();
  expect(other.take("tapi00")).toBeDefined();
});

test("a screen taken is its pane's alone; one too large to show, or left as the window closes, is gone", () => {
  const screens = new KeptScreens();
  const close = screens.opened(KEPT_BYTES);
  const taken = screenOf(100);
  screens.leave("tapi00", taken.screen);
  expect(screens.take("tapi00")).toBe(taken.screen);
  expect(screens.take("tapi00")).toBeUndefined();
  const large = screenOf(100, true);
  screens.leave("tapi00", large.screen);
  expect(large.gone).toBe(true);
  const waiting = screenOf(100);
  screens.leave("tdocs0", waiting.screen);
  close();
  expect([waiting.gone, taken.gone]).toEqual([true, false]);
  screens.leave("tapi00", taken.screen);
  expect(taken.gone).toBe(true);
});

test("a terminal left twice has one screen kept, the one left last", () => {
  const [screens, other] = [windowOf(), windowOf()];
  const [older, newer, others] = [screenOf(100), screenOf(100), screenOf(100)];
  other.leave("tapi00", others.screen);
  screens.leave("tapi00", older.screen);
  screens.leave("tapi00", newer.screen);
  expect([older.gone, newer.gone, others.gone]).toEqual([true, false, false]);
  expect(screens.take("tapi00")).toBe(newer.screen);
  expect(screens.take("tapi00")).toBeUndefined();
});

test("a window waiting for its quark's next run keeps nothing of the last, and keeps again after", async () => {
  const ROWS = [{ id: "tapi00" }];
  let screens: KeptScreens | undefined;
  function Window({ run }: { run: Promise<void> | undefined }) {
    screens = useKeptScreens(ROWS, false);
    if (run) use(run);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const at = (run?: Promise<void>) =>
    act(async () =>
      root.render(
        <Suspense>
          <Window run={run} />
        </Suspense>,
      ),
    );
  await at();
  const last = screenOf(100);
  screens?.leave("tapi00", last.screen);
  expect(last.gone).toBe(false);
  await at(new Promise(() => {}));
  expect(last.gone).toBe(true);
  await at();
  const next = screenOf(100);
  screens?.leave("tapi00", next.screen);
  expect(next.gone).toBe(false);
  await act(async () => root.unmount());
  expect(next.gone).toBe(true);
});
