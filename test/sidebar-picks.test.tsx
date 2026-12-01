// @vitest-environment jsdom
// The sidebar's picks say so to the layout they are in: on a narrow window the
// drawer it lies in then closes, and the terminal picked is in front.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { TerminalRow } from "../src/model.js";
import { Sidebar } from "../ui/Sidebar.js";

const picked = vi.hoisted(() => ({ count: 0 }));
vi.mock("@matter/ui", async (original) => ({
  ...(await original<typeof import("@matter/ui")>()),
  useSidebar: () => ({
    collapsed: false,
    endPanelCollapsed: true,
    picked: () => {
      picked.count += 1;
    },
  }),
}));

const row = (id: string, name: string, over: Partial<TerminalRow> = {}): TerminalRow => ({
  id,
  name,
  cwd: "/Users/sam",
  shell: "/bin/zsh",
  status: { state: "prompt" },
  integrated: true,
  failed: false,
  unseen: false,
  screenTooLarge: false,
  ...over,
});

const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (each) =>
      each.getAttribute("aria-label") === name ||
      each.textContent?.trim() === name ||
      each.title.split("\n")[0] === name,
  );

test("opening a terminal, a new one, or one started again is a pick; the rest are not", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const sidebar = (rows: readonly TerminalRow[]) =>
    act(() =>
      root.render(
        <Sidebar
          rows={rows}
          proposals={[]}
          home="/Users/sam"
          focused={undefined}
          inFront={[]}
          onOpen={() => undefined}
          onClose={() => undefined}
          onRestart={() => undefined}
          onClearEnded={() => undefined}
          onRename={() => undefined}
          onCreate={() => undefined}
        />,
      ),
    );
  await sidebar([]);
  await act(async () => button("New terminal")?.click());
  expect(picked.count).toBe(1);
  await sidebar([
    row("tapi0", "api"),
    row("told0", "old", { status: { state: "ended", how: "Ended" } }),
  ]);
  await act(async () => button("api")?.click());
  expect(picked.count).toBe(2);
  // An ended terminal shows when its group is open; starting it again is a pick.
  await act(async () => button("Ended 1")?.click());
  await act(async () => button("Start old again")?.click());
  expect(picked.count).toBe(3);
  // Clearing the ended ones picks nothing.
  await act(async () => button("Remove ended terminals")?.click());
  expect(picked.count).toBe(3);
  act(() => root.unmount());
  host.remove();
});

test("the sidebar's controls are the kit's: its search, its group's buttons and each row's glyphs", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(() =>
    root.render(
      <Sidebar
        rows={[
          row("tapi0", "api"),
          row("told0", "old", { status: { state: "ended", how: "Ended" } }),
        ]}
        proposals={[]}
        home="/Users/sam"
        focused={undefined}
        inFront={[]}
        onOpen={() => undefined}
        onClose={() => undefined}
        onRestart={() => undefined}
        onClearEnded={() => undefined}
        onRename={() => undefined}
        onCreate={() => undefined}
      />,
    ),
  );
  await act(async () => button("Ended 1")?.click());
  expect(host.querySelector(".matter-search input[type=search]")).not.toBeNull();
  // Each row's own open button stays: a navigation row, which no kit part draws.
  const raw = [...host.querySelectorAll("button")].filter(
    (each) => !each.classList.contains("matter-button") && !each.closest(".matter-search"),
  );
  expect(raw.map((each) => each.className)).toEqual(["terminal-row-open", "terminal-row-open"]);
  act(() => root.unmount());
  host.remove();
});

test.each(["contextmenu", "ContextMenu", "F10"])(
  "a terminal row opens its actions with %s",
  async (way) => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(() =>
      root.render(
        <Sidebar
          rows={[row("tapi0", "api")]}
          proposals={[]}
          home="/work"
          focused={undefined}
          inFront={[]}
          onOpen={() => {}}
          onClose={() => {}}
          onRestart={() => {}}
          onClearEnded={() => {}}
          onRename={() => {}}
          onCreate={() => {}}
        />,
      ),
    );
    const target = button("api");
    expect(target).toBeDefined();
    await act(() => {
      target?.focus();
      target?.dispatchEvent(
        way === "contextmenu"
          ? new MouseEvent(way, { bubbles: true, cancelable: true, clientX: 40, clientY: 80 })
          : new KeyboardEvent("keydown", {
              key: way,
              shiftKey: way === "F10",
              bubbles: true,
              cancelable: true,
            }),
      );
    });
    expect(document.querySelector('[role="menu"][aria-label="Options for api"]')).not.toBeNull();
    await act(() => root.unmount());
    host.remove();
  },
);
