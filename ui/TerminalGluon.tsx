import type { GluonProps } from "@matter/sdk/window";
import { useLive } from "@matter/sdk/window";
import { Button, Icon, ListState, ProblemNotice, Tooltip } from "@matter/ui";
import { useMemo } from "react";
import { newView } from "../src/ids.js";
import { terminalsService } from "../src/service.js";
import { Pane } from "./Pane.js";
import { useStartAgain } from "./start-again.js";
import type { views } from "./views.js";

/** A terminal held in another quark: the same shell and screen its own
 * window shows, typed into from either, with the way to Terminal's window
 * where Matter's frame doesn't give it. */
export function TerminalGluon({ id, client, framed, open }: GluonProps<typeof views>) {
  const view = useLive(terminalsService.view);
  const { startAgain, problem } = useStartAgain(client);
  const shownIn = useMemo(newView, []);
  const row = view.terminals.find((each) => each.id === id);
  if (!row) return <ListState>This terminal was closed.</ListState>;
  return (
    <div className="terminal-gluon">
      {!framed && (
        <span className="terminal-gluon-open">
          <Tooltip label="Open in Terminal">
            <Button
              size="sm"
              aria-label="Open in Terminal"
              icon={<Icon name="ownWindow" />}
              onClick={() => open("terminals", { terminal: id })}
            />
          </Tooltip>
        </span>
      )}
      <ProblemNotice className="terminal-place-problem" problem={problem} />
      <Pane
        view={shownIn}
        row={row}
        proposals={view.proposals.filter((each) => each.terminal === id)}
        client={client}
        focused
        home={view.home}
        symbols={view.symbols}
        findRequest={0}
        onFocus={() => undefined}
        onRestart={() => void startAgain(id)}
      />
    </div>
  );
}
