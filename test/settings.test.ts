// Terminal reads Matter's rows each time it uses them: a row the person
// changes reaches the next terminal started, with no restart.
import type { SettingRef } from "@matter/sdk";
import { Settings } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { describe, expect, test } from "vitest";
import { DEFAULT_CHOICES, DEFAULT_SETTINGS, fontFamilyOf } from "../src/model.js";
import { settings as rows } from "../src/service.js";
import { readSettings } from "../src/settings.js";

/** Matter's rows as a person sets them: each the value set, else its default. */
const rowsSet = Effect.gen(function* () {
  const all = yield* SubscriptionRef.make<Readonly<Record<string, unknown>>>({});
  const row = (ref: SettingRef<unknown>) => (set: Readonly<Record<string, unknown>>) =>
    ref.key in set ? set[ref.key] : ref.spec.default;
  const matter = Settings.of({
    get: (ref) => SubscriptionRef.get(all).pipe(Effect.map(row(ref))),
    changes: (ref) => SubscriptionRef.changes(all).pipe(Stream.map(row(ref)), Stream.changes),
  });
  const set = <A>(ref: SettingRef<A>, value: A) =>
    SubscriptionRef.update(all, (was) => ({ ...was, [ref.key]: value }));
  return { matter, set };
});

describe("Terminal's settings", () => {
  test("rows no one set read as Terminal's defaults, with the chosen shell", async () => {
    const read = await Effect.runPromise(
      Effect.gen(function* () {
        const { matter } = yield* rowsSet;
        return yield* readSettings(matter, Effect.succeed({ shell: "/bin/zsh" }));
      }),
    );
    expect(read).toEqual({ ...DEFAULT_SETTINGS, shell: "/bin/zsh" });
  });

  test("a row the person changes is what Terminal reads next", async () => {
    const [before, after] = await Effect.runPromise(
      Effect.gen(function* () {
        const { matter, set } = yield* rowsSet;
        const settings = readSettings(matter, Effect.succeed(DEFAULT_CHOICES));
        const before = yield* settings;
        yield* set(rows.fontSize, 18);
        yield* set(rows.scrollback, 25_000);
        yield* set(rows.cursor, "bar");
        yield* set(rows.fontFamily, "  Iosevka ");
        return [before, yield* settings] as const;
      }),
    );
    expect(before).toEqual(DEFAULT_SETTINGS);
    expect(after).toEqual({
      ...DEFAULT_SETTINGS,
      fontSize: 18,
      scrollback: 25_000,
      cursor: "bar",
      fontFamily: "Iosevka",
    });
  });

  test("an empty font row is Matter's code font", () => {
    expect(fontFamilyOf("")).toBeNull();
    expect(fontFamilyOf("   ")).toBeNull();
    expect(fontFamilyOf("JetBrains Mono")).toBe("JetBrains Mono");
  });
});
