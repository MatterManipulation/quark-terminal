// The size of a terminal's words on this phone, once two fingers chose one:
// the device's own, so a computer's terminals keep the size in Settings.

import { useCallback, useState } from "react";

const KEPT = "terminal:hand-font-size";
/** As small as still reads, and as large as still holds a command's line. */
const LEAST = 7;
const MOST = 24;

const kept = (): number | undefined => {
  const size = Number(localStorage.getItem(KEPT));
  return size >= LEAST && size <= MOST ? size : undefined;
};

/** The size kept here, or none; and the way to another, within what reads. */
export function useHandSize(inHand: boolean) {
  const [size, setSize] = useState(kept);
  const resize = useCallback((next: number) => {
    const held = Math.max(LEAST, Math.min(MOST, next));
    localStorage.setItem(KEPT, String(held));
    setSize(held);
  }, []);
  return { size: inHand ? size : undefined, resize };
}
