// Terminal's settings as a pane draws with them: Matter's rows, each as the
// person set it now, so a change on Settings restyles every drawn terminal.
import { useSetting } from "@matter/sdk/window";
import { useMemo } from "react";
import { fontFamilyOf, type Look } from "../src/model.js";
import { settings as rows } from "../src/service.js";

export function useLookSettings(): Look {
  const [fontFamily] = useSetting(rows.fontFamily);
  const [fontSize] = useSetting(rows.fontSize);
  const [cursor] = useSetting(rows.cursor);
  const [cursorBlink] = useSetting(rows.cursorBlink);
  const [scrollback] = useSetting(rows.scrollback);
  const [copyOnSelect] = useSetting(rows.copyOnSelect);
  const [exactColors] = useSetting(rows.exactColors);
  const [notifyAfter] = useSetting(rows.notifyAfter);
  return useMemo(
    () => ({
      fontFamily: fontFamilyOf(fontFamily),
      fontSize,
      cursor,
      cursorBlink,
      scrollback,
      copyOnSelect,
      exactColors,
      notifyAfter,
    }),
    [fontFamily, fontSize, cursor, cursorBlink, scrollback, copyOnSelect, exactColors, notifyAfter],
  );
}
