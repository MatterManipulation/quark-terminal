// @vitest-environment jsdom
// Links programs print with OSC 8, as `ls --hyperlink` does for every name:
// xterm goes over all it holds at each line, so it holds only those it opens.

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { test, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../src/model.js";
import { makeTwin } from "../src/twin.js";
import { draw } from "../ui/xterm.js";

vi.stubGlobal("matchMedia", () => ({ addListener: () => {}, removeListener: () => {} }));
// jsdom has no fonts: one a terminal loads never comes.
vi.stubGlobal(
  "FontFace",
  class {
    loaded = new Promise(() => undefined);
  },
);
Object.assign(document, { fonts: { add: () => undefined } });

const WEB = "https://example.com/a;b";
const FILE = "file:///home/me/a.ts";
const starts = (url: string, params = "") => `\x1b]8;${params};${url}\x1b\\`;
const ENDS = starts("");
const link = (url: string, text: string) => `${starts(url)}${text}${ENDS}`;

/** A pane's terminal once it drew `text`: what it shows, the links it holds,
 * and which of its first line's characters are one. */
async function drawn(text: string) {
  const element = document.body.appendChild(document.createElement("div"));
  const { term, dispose } = draw(element, DEFAULT_SETTINGS, { theme: {}, font: "monospace" });
  await new Promise<void>((done) => term.write(text, done));
  const line = term.buffer.active.getLine(0);
  const shown = line?.translateToString(true) ?? "";
  const linked = Array.from(shown, (char, x) => (line?.getCell(x)?.isUnderline() ? char : "-"));
  const held = term.markers.length;
  dispose();
  element.remove();
  return { shown, held, linked: linked.join("") };
}

it.effect("the backend's terminal holds no link, and shows their text", () =>
  Effect.gen(function* () {
    const twin = yield* makeTwin(40, 5, 100);
    yield* twin.write(`${link(FILE, "a.ts")} ${link(WEB, "site")}\r\n`);
    expect(twin.xterm.markers).toHaveLength(0);
    expect(twin.serializer.serialize()).toMatch(/^a\.ts site/);
  }),
);

test("a pane holds the web links, which open, and none to files", async () => {
  expect(
    await drawn(`${link(FILE, "a.ts")} ${link(WEB, "site")} ${link(FILE, "b.ts")} end`),
  ).toEqual({ shown: "a.ts site b.ts end", held: 1, linked: "-----site---------" });
});

test("a web link ends where a link to a file starts, and after it none goes on", async () => {
  const text = `${starts(WEB, "id=1")}site${starts(FILE)} a.ts${ENDS} end ${link(FILE, "b.ts")}`;
  const { shown, linked } = await drawn(text);
  expect(shown).toBe("site a.ts end b.ts");
  expect(linked.slice(-9)).toBe("---------");
});

// Each was meant to end the link, and xterm takes none of them as its end.
test.each(["id=1;", "", "id=1"])(
  "a web link ended wrongly, with %j, still ends where it is ended",
  async (wrong) => {
    const text = `${starts(WEB, "id=1")}web\x1b]8;${wrong}\x1b\\ on${ENDS} plain ${link(FILE, "b.ts")} end`;
    const { shown, linked } = await drawn(text);
    expect(shown).toBe("web on plain b.ts end");
    expect(linked).toBe("web-on---------------".replace("b-o", "b o"));
  },
);

test("a web link with a space before it, or in capitals, is one", async () => {
  expect((await drawn(`${link(" HTTPS://example.com", "site")}`)).held).toBe(1);
});

test("a listing of thousands of linked names leaves nothing to go over", async () => {
  const names = Array.from({ length: 2_000 }, (_, n) => link(`${FILE}${n}`, `a${n}.ts`));
  expect((await drawn(names.join("\r\n"))).held).toBe(0);
});
