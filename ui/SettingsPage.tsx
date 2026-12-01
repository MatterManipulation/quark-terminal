// Terminal's own Settings page: which shell starts. How text and the cursor
// look, what a terminal keeps and when a finished command is worth telling
// about are Matter's rows (`settings` in `src/service.ts`), drawn by Matter
// above this page; the shell stays here, since its choices are the shells
// this computer has, found as Terminal starts. It is one row as theirs are.

import { useCall, useLive } from "@matter/sdk/window";
import { MenuField, type MenuOption, ProblemNotice, SettingRow, SettingsCard } from "@matter/ui";
import { terminalsService } from "../src/service.js";
import { shellTitle } from "../src/shells.js";
import { useLane } from "./lane.js";

export function SettingsPage() {
  const configuring = useCall(terminalsService.configure);
  // A shell chosen again before the last is kept is kept after it.
  const configure = useLane(configuring.run);
  const { shells } = useLive(terminalsService.view);
  const choices = useLive(terminalsService.choices);
  const login = shells.find((shell) => shell.login);
  const others = shells.filter((shell) => !shell.login);
  const chosenMissing =
    choices.shell !== null && !shells.some((shell) => shell.program === choices.shell);
  // A shell's own name, and its path only where two share a name.
  const named = (program: string): MenuOption<string> => {
    const title = shellTitle(program);
    const shared = others.filter((shell) => shellTitle(shell.program) === title).length > 1;
    return { value: program, label: title, description: shared ? program : undefined };
  };
  const options: MenuOption<string>[] = [
    {
      value: "",
      label: login ? `Login shell (${shellTitle(login.program)})` : "Login shell",
    },
    ...others.map((shell) => named(shell.program)),
    ...(chosenMissing && choices.shell
      ? [{ value: choices.shell, label: `${choices.shell} (not found)` }]
      : []),
  ];

  return (
    <>
      <SettingsCard>
        <SettingRow name="Shell">
          <MenuField
            label="Shell"
            value={choices.shell ?? ""}
            options={options}
            onChange={(shell) => void configure({ shell: shell || null })}
          />
        </SettingRow>
      </SettingsCard>
      <ProblemNotice problem={configuring.problem} />
    </>
  );
}
