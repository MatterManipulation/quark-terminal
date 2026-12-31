// @vitest-environment jsdom
// The card under an agent's `propose` call, drawn as Matter draws it: from
// the call's start, with no result, the proposal Terminal holds for that
// call; while its command runs, what it has printed; then the answer.

import { testWindowPort } from "@matter/testing";
import * as Schema from "effect/Schema";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import type { ProposalView, ProposeAnswer, Tail, TerminalsView } from "../src/model.js";
import { terminalsService } from "../src/service.js";
import { ProposalCall } from "../ui/ProposalCall.js";
import { views } from "../ui/views.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

/** What the card follows at the port, each by member and input; calls never answer. */
function portOf() {
  const run = testWindowPort();
  for (const ref of Object.values(terminalsService))
    if (typeof ref === "object" && ref !== null && "kind" in ref && ref.kind === "method")
      run.hold(ref);
  return {
    run,
    /** The inputs `tail` is followed with now. */
    followingTail: () => run.following(terminalsService.tail).map((each) => each.input),
    sendView: (value: TerminalsView) => act(async () => run.set(terminalsService.view, value)),
    sendTail: (value: Tail, input: { terminal: string; run: string }) =>
      act(async () => run.set(terminalsService.tail, value, input)),
  };
}

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});

const input = { terminal: "tapi00", command: "npm test", why: "Check the tests pass" };

function drawCard(run: ReturnType<typeof testWindowPort>, result?: ProposeAnswer) {
  const card = (
    <ProposalCall
      {...({} as Omit<Parameters<typeof ProposalCall>[0], "input" | "result" | "call">)}
      input={input}
      result={result}
      call={{ id: "call-1" }}
    />
  );
  if (!root) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  act(() => root?.render(run.window(card).element));
}

const proposal = (state: ProposalView["state"]): ProposalView => ({
  id: "p1",
  terminal: "tapi00",
  agent: { name: "Claude" },
  command: "npm test",
  why: "Check the tests pass",
  call: "call-1",
  state,
});
const viewWith = (proposals: ProposalView[]): TerminalsView => ({
  terminals: [
    {
      id: "tapi00",
      name: "api",
      cwd: "/Users/sam/api",
      shell: "/bin/zsh",
      status: { state: "prompt" },
      integrated: true,
      failed: false,
      unseen: false,
      screenTooLarge: false,
    },
  ],
  tabs: [{ terminal: "tapi00" }],
  proposals,
  home: "/Users/sam",
  symbols: "",
  shells: [],
});
const asking = { state: "asking", folder: "/Users/sam/api", start: 2, generation: 3 } as const;
const text = () => host?.textContent ?? "";
const working = () => host?.querySelector('[role="status"][aria-label="Running"]');

test("its view is a running card: Matter draws it from the call's start", () => {
  expect(views.proposal.card.running).toBe(true);
});

test("from the call's start, with no result, it is the proposal to answer there", async () => {
  const terminal = portOf();
  drawCard(terminal.run);
  await terminal.sendView(viewWith([proposal(asking)]));
  expect(text()).toContain("Check the tests pass");
  expect([...(host?.querySelectorAll("button") ?? [])].map((each) => each.textContent)).toEqual([
    "Deny…",
    "Edit",
    "Run",
  ]);
  // Nothing printed to follow yet.
  expect(terminal.followingTail()).toEqual([]);
});

test("while its command runs, it says so and follows the last rows printed", async () => {
  const terminal = portOf();
  drawCard(terminal.run);
  await terminal.sendView(viewWith([proposal({ state: "running" })]));
  expect(working()).toBeTruthy();
  expect(host?.querySelector(".terminal-call-outcome")?.textContent).toBe("Running in api");
  expect(host?.querySelector("button")).toBeNull();
  const tailOf = { terminal: "tapi00", run: "p1" };
  expect(terminal.followingTail()).toEqual([tailOf]);
  // The line as the shell runs it: the person edited it before Run.
  const first: Tail = { command: "npm test -- --bail", output: "> api@1.0.0 test" };
  await terminal.sendTail(first, tailOf);
  expect(host?.querySelector(".terminal-command")?.textContent).toBe("npm test -- --bail");
  expect(host?.querySelector(".terminal-call-output")?.textContent).toBe("> api@1.0.0 test");
  await terminal.sendTail({ ...first, output: "PASS src/a.test.ts\nPASS src/b.test.ts" }, tailOf);
  expect(host?.querySelector(".terminal-call-output")?.textContent).toBe(
    "PASS src/a.test.ts\nPASS src/b.test.ts",
  );
});

test("the answer draws in its place, and it stops following", async () => {
  const terminal = portOf();
  drawCard(terminal.run);
  await terminal.sendView(viewWith([proposal({ state: "running" })]));
  await terminal.sendTail(
    { command: "npm test", output: "PASS" },
    { terminal: "tapi00", run: "p1" },
  );
  drawCard(terminal.run, {
    outcome: { kind: "ran", run: "p1", command: "npm test", output: "PASS\n2 passed", exit: 0 },
  });
  // Terminal lets its proposal go as the call answers.
  await terminal.sendView(viewWith([]));
  expect(working()).toBeFalsy();
  expect(host?.querySelector(".terminal-call-outcome")?.textContent).toBe("Ran in api");
  expect(host?.querySelector(".terminal-call-output")?.textContent).toBe("PASS\n2 passed");
  expect(terminal.followingTail()).toEqual([]);
});

test("an answer kept from when it said `truncated` still draws, its last 40 lines", async () => {
  const output = Array.from({ length: 60 }, (_, n) => `line ${n + 1}`).join("\n");
  const kept = {
    outcome: { kind: "ran", run: "p1", command: "npm test", output, truncated: true, exit: 0 },
  };
  // Strictly, as Matter parses what a conversation keeps of a card.
  const parse = Schema.decodeUnknownSync(views.proposal.card.result, { onExcessProperty: "error" });
  const terminal = portOf();
  drawCard(terminal.run, parse(kept));
  await terminal.sendView(viewWith([]));
  const shown = host?.querySelector(".terminal-call-output")?.textContent?.split("\n");
  expect(shown).toHaveLength(40);
  expect(shown?.at(-1)).toBe("line 60");
});

test("with no result and no proposal of its call, it draws nothing", async () => {
  const terminal = portOf();
  drawCard(terminal.run);
  await terminal.sendView(viewWith([{ ...proposal(asking), call: "another" }]));
  expect(text()).toBe("");
});
