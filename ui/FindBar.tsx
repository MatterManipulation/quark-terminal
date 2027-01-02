// Find in a terminal's scrollback: as the person types, with the count of
// matches, case and pattern toggles, next and previous. In the hand it is the
// page's bar, on the keyboard, and the toggles are in the page's menu.

import {
  Button,
  TextField,
  Tooltip,
  useEscapeToClose,
  useInHand,
  WindowActions,
  WindowDock,
} from "@matter/ui";
import type { SearchAddon } from "@xterm/addon-search";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Icon } from "./icons.js";
import type { matchColors } from "./palette.js";

export function FindBar({
  search,
  colors,
  box,
  onClose,
}: {
  search: SearchAddon;
  colors: ReturnType<typeof matchColors>;
  /** Its box, which a proposal's card is placed below. */
  box?: RefObject<HTMLElement | null>;
  onClose(): void;
}) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCase] = useState(false);
  const [regex, setRegex] = useState(false);
  const [results, setResults] = useState<{ index: number; count: number } | undefined>();
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    field.current?.focus();
    const changed = search.onDidChangeResults(({ resultIndex, resultCount }) =>
      setResults({ index: resultIndex, count: resultCount }),
    );
    return () => {
      changed.dispose();
      search.clearDecorations();
    };
  }, [search]);

  /** Finds what was typed, as the toggles say: the next or previous match, or,
   * as the person types or toggles, the first from where the last one was. */
  const find = (forward: boolean, incremental = false, by = { query, caseSensitive, regex }) => {
    if (!by.query) {
      search.clearDecorations();
      setResults(undefined);
      return;
    }
    const options = { caseSensitive: by.caseSensitive, regex: by.regex, decorations: colors };
    try {
      if (forward) search.findNext(by.query, { ...options, incremental });
      else search.findPrevious(by.query, options);
    } catch {
      // A pattern still being typed: no matches yet.
      setResults({ index: -1, count: 0 });
    }
  };

  /** As the toggles now say: the addon counts the same words anew only once it
   * has forgotten them, whatever else changed. */
  const findBy = (by: { caseSensitive: boolean; regex: boolean }) => {
    setCase(by.caseSensitive);
    setRegex(by.regex);
    search.clearDecorations();
    find(true, true, { query, ...by });
  };
  const toggleCase = () => findBy({ caseSensitive: !caseSensitive, regex });
  const toggleRegex = () => findBy({ caseSensitive, regex: !regex });

  const count = !query
    ? ""
    : !results || results.count === 0
      ? "No results"
      : `${results.index + 1} of ${results.count}`;

  const inHand = useInHand();
  // Back closes it before it leaves the terminal.
  useEscapeToClose(onClose, inHand);
  const bar = (
    <search ref={box} className="terminal-find" aria-label="Find in terminal">
      <TextField
        ref={field}
        size="sm"
        mono
        aria-label="Find"
        placeholder="Find"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          find(true, true, { query: event.target.value, caseSensitive, regex });
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            find(!event.shiftKey);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
      />
      <span className="terminal-find-count" aria-live="polite">
        {count}
      </span>
      {!inHand && (
        <>
          <Tooltip label="Match case">
            <Button
              type="button"
              className="terminal-find-toggle"
              variant="ghost"
              active={caseSensitive}
              aria-pressed={caseSensitive}
              aria-label="Match case"
              onClick={toggleCase}
              icon={<Icon name="case" />}
            />
          </Tooltip>
          <Tooltip label="Use a regular expression">
            <Button
              type="button"
              className="terminal-find-toggle"
              variant="ghost"
              active={regex}
              aria-pressed={regex}
              aria-label="Use a regular expression"
              onClick={toggleRegex}
              icon={<Icon name="regex" />}
            />
          </Tooltip>
        </>
      )}
      <Tooltip label="Previous match">
        <Button
          type="button"
          aria-label="Previous match"
          title="Previous match"
          disabled={!results?.count}
          onClick={() => find(false)}
          icon={<Icon name="up" />}
        />
      </Tooltip>
      <Tooltip label="Next match">
        <Button
          type="button"
          aria-label="Next match"
          title="Next match"
          disabled={!results?.count}
          onClick={() => find(true)}
          icon={<Icon name="down" />}
        />
      </Tooltip>
      <Tooltip label="Close find">
        <Button
          type="button"
          aria-label="Close find"
          onClick={onClose}
          icon={<Icon name="close" />}
        />
      </Tooltip>
    </search>
  );
  if (!inHand) return bar;
  return (
    <>
      <WindowActions
        more={[
          [
            { label: "Match case", pressed: caseSensitive, onSelect: toggleCase },
            { label: "Regular expression", pressed: regex, onSelect: toggleRegex },
          ],
        ]}
      />
      <WindowDock label="Find">{bar}</WindowDock>
    </>
  );
}
