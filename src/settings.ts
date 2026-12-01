// The settings Terminal reads where it uses them: Matter's rows, each its
// value now, so a row the person changes reaches the next terminal, and the
// shell from Terminal's own choices.
import type { SettingRef } from "@matter/sdk";
import { Settings as MatterSettings } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import { type Choices, fontFamilyOf, type Settings } from "./model.js";
import { settings as rows } from "./service.js";

export const readSettings = (
  matter: typeof MatterSettings.Service,
  choices: Effect.Effect<Choices>,
): Effect.Effect<Settings> =>
  Effect.gen(function* () {
    const row = <A>(ref: SettingRef<A>) =>
      MatterSettings.get(ref).pipe(Effect.provideService(MatterSettings, matter), Effect.orDie);
    return {
      fontSize: yield* row(rows.fontSize),
      fontFamily: fontFamilyOf(yield* row(rows.fontFamily)),
      cursor: yield* row(rows.cursor),
      cursorBlink: yield* row(rows.cursorBlink),
      scrollback: yield* row(rows.scrollback),
      copyOnSelect: yield* row(rows.copyOnSelect),
      exactColors: yield* row(rows.exactColors),
      notifyAfter: yield* row(rows.notifyAfter),
      shell: (yield* choices).shell,
    };
  });
