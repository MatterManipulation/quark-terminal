import { defineUi } from "@matter/sdk/window";
import { ProposalCall } from "./ProposalCall.js";
import { SettingsPage } from "./SettingsPage.js";
import { TerminalGluon } from "./TerminalGluon.js";
import { TerminalsPlace } from "./TerminalsPlace.js";
import { views } from "./views.js";
import "./styles.css";

export default defineUi({
  views,
  components: { terminal: TerminalGluon, terminals: TerminalsPlace, proposal: ProposalCall },
  settingsPages: { terminal: SettingsPage },
});
