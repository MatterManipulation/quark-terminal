// The tabs across the top: each a terminal, or a split of several named by
// all its terminals, the one in front strongest; dragged to reorder, closed
// without ending what runs in them.

import { Button, Tooltip } from "@matter/ui";
import { useEffect, useRef, useState } from "react";
import type { Layout } from "../src/layout.js";
import { terminalsOf } from "../src/layout.js";
import type { ProposalView, TerminalRow } from "../src/model.js";
import { Icon } from "./icons.js";
import { isEnded, programOf } from "./rows.js";

export function Tabs({
  tabs,
  rows,
  proposals,
  active,
  focused,
  onPick,
  onClose,
  onMove,
  onFind,
}: {
  tabs: readonly Layout[];
  rows: readonly TerminalRow[];
  proposals: readonly ProposalView[];
  active: number;
  /** The terminal in front, which names the split it is in. */
  focused: string | undefined;
  onPick(index: number): void;
  onClose(index: number): void;
  onMove(from: number, to: number): void;
  onFind(): void;
}) {
  const [dragged, setDragged] = useState<number | undefined>();
  const [over, setOver] = useState<number | undefined>();
  const nameOf = (id: string) => rows.find((row) => row.id === id)?.name ?? "Terminal";
  const strip = useRef<HTMLDivElement>(null);

  // The tab in front stays in sight, however many there are.
  useEffect(() => {
    strip.current
      ?.querySelector(".terminal-tab.active")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, tabs.length]);

  return (
    <div className="terminal-tabbar">
      <div
        ref={strip}
        role="tablist"
        aria-label="Open terminals"
        className="terminal-tabs"
        onWheel={(event) => {
          // An ordinary wheel scrolls the tabs sideways when they overflow.
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX))
            event.currentTarget.scrollLeft += event.deltaY;
        }}
      >
        {tabs.map((tab, index) => {
          const ids = terminalsOf(tab);
          // The pane in front, or a split's first.
          const shown = focused && ids.includes(focused) ? focused : (ids[0] as string);
          const label = nameOf(shown);
          const ended = ids.every((id) => {
            const row = rows.find((each) => each.id === id);
            return row !== undefined && isEnded(row);
          });
          // What runs in the pane in front, as its tab's second word.
          const status = rows.find((row) => row.id === shown)?.status;
          const job = status?.state === "running" ? programOf(status.command) : undefined;
          const everyone = ids.map(nameOf).join(", ");
          const asks = proposals.some((each) => ids.includes(each.terminal));
          const running = ids.some(
            (id) => rows.find((row) => row.id === id)?.status.state === "running",
          );
          return (
            <div
              key={ids.join(" ")}
              className={`terminal-tab${index === active ? " active" : ""}${ended ? " ended" : ""}${over === index && dragged !== index ? " over" : ""}`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={index === active}
                draggable
                onDragStart={(event) => {
                  setDragged(index);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(event) => {
                  if (dragged === undefined) return;
                  event.preventDefault();
                  setOver(index);
                }}
                onDragLeave={() => setOver(undefined)}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragged !== undefined && dragged !== index) onMove(dragged, index);
                  setDragged(undefined);
                  setOver(undefined);
                }}
                onDragEnd={() => {
                  setDragged(undefined);
                  setOver(undefined);
                }}
                className="terminal-tab-pick"
                title={`${ids.length > 1 ? everyone : label}${ended ? " · ended" : ""}`}
                onClick={() => onPick(index)}
              >
                {ids.length > 1 && <Icon name="split-right" size={14} />}
                <span className="terminal-tab-name">
                  {ids.map((id, at) => (
                    <span key={id} className={id === shown ? "front" : undefined}>
                      {at > 0 && <span className="terminal-tab-gap" aria-hidden />}
                      {nameOf(id)}
                      {id === shown && job && <span className="terminal-tab-job"> · {job}</span>}
                    </span>
                  ))}
                </span>
                {asks ? (
                  <span
                    className="terminal-needs-you"
                    role="img"
                    aria-label="A command waits for you"
                    title="A command waits for you"
                  />
                ) : running && !job ? (
                  <span className="terminal-tab-dot running" role="img" aria-label="Running" />
                ) : null}
              </button>
              <Tooltip label="Hide tab, still running in the sidebar">
                <Button
                  type="button"
                  className="terminal-tab-close"
                  size="xs"
                  aria-label={`Hide tab ${ids.length > 1 ? everyone : label}`}
                  onClick={() => onClose(index)}
                  icon={<Icon name="close" size={12} />}
                />
              </Tooltip>
            </div>
          );
        })}
      </div>
      <Tooltip label="Find in terminal">
        <Button
          type="button"
          className="terminal-tabbar-find"
          aria-label="Find in terminal"
          onClick={onFind}
          icon={<Icon name="search" />}
        />
      </Tooltip>
    </div>
  );
}
