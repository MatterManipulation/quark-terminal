// Calls that come from callbacks faster than they answer: a divider nudged
// with the arrow keys, a pane resized, rows renamed one after another.
// `useCall` starts nothing while a run goes, so each waits here for the one
// before and none is dropped, but for a drawn lane's once its caller is gone.

import { useCallback, useEffect, useRef } from "react";

/** `run`, one call at a time in the order asked. */
export function useLane<I, R>(run: (input: I) => Promise<R>): (input: I) => Promise<R> {
  const last = useRef<Promise<unknown>>(Promise.resolve());
  return useCallback(
    (input: I) => {
      const next = last.current.then(() => run(input));
      last.current = next;
      return next;
    },
    [run],
  );
}

/** `useLane` for calls only a drawn caller means, as a pane's size is: those
 * still waiting when it unmounts are never made, and answer undefined. */
export function useDrawnLane<I, R>(
  run: (input: I) => Promise<R>,
): (input: I) => Promise<R | undefined> {
  const drawn = useRef(true);
  useEffect(() => {
    drawn.current = true;
    return () => {
      drawn.current = false;
    };
  }, []);
  return useLane(
    useCallback((input: I) => (drawn.current ? run(input) : Promise.resolve(undefined)), [run]),
  );
}
