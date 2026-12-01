// Start again: an ended terminal's shell starts in its folder; if that folder
// is gone, the person chooses another. Terminal never picks one for them. A
// chooser that can't open says why, where Start again was pressed.

import type { QuarkClient } from "@matter/sdk/window";
import { useCall } from "@matter/sdk/window";
import { useCallback, useState } from "react";
import { terminalsService } from "../src/service.js";
import type { Shown } from "./catch-up.js";
import { useLane } from "./lane.js";

/** A chooser's refusal in its own words, or plain ones for anything else. */
const shownOf = (failure: unknown): Shown => {
  const { message, guidance } = (failure ?? {}) as { message?: unknown; guidance?: unknown };
  return typeof message === "string"
    ? { message, ...(typeof guidance === "string" ? { guidance } : {}) }
    : { message: "The folder chooser couldn't open." };
};

export function useStartAgain(client: QuarkClient) {
  const { run: restart, problem } = useCall(terminalsService.restart);
  const [unchosen, setUnchosen] = useState<Shown>();
  // One handle for every row: a second terminal started before the first
  // answers waits its turn.
  const run = useLane(restart);
  const startAgain = useCallback(
    async (id: string) => {
      setUnchosen(undefined);
      const again = await run({ id });
      if (again.ok || again.problem?._tag !== "FOLDER_GONE") return;
      const cwd = await client
        .pickDirectory("Choose a folder for this terminal")
        .catch((failure: unknown) => {
          setUnchosen(shownOf(failure));
          return null;
        });
      if (cwd) await run({ id, cwd });
    },
    [run, client],
  );
  return { startAgain, problem: unchosen ?? problem };
}
