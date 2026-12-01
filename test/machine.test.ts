import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { afterEach, vi } from "vitest";
import { folderName } from "../src/held.js";
import { Machine, pathsOnDisk } from "../src/machine.js";
import { shortPath } from "../src/model.js";
import { homeWith } from "./fixtures.js";

const homeVariable = process.platform === "win32" ? "USERPROFILE" : "HOME";
afterEach(() => vi.unstubAllEnvs());

const linkedHome = Effect.gen(function* () {
  const root = yield* homeWith();
  const target = join(root, "real-home");
  const home = join(root, "linked-home");
  yield* Effect.promise(async () => {
    await mkdir(join(target, "sub"), { recursive: true });
    await symlink(target, home, "junction");
  });
  const resolved = yield* Effect.promise(() => realpath(target));
  expect(home).not.toBe(resolved);
  vi.stubEnv(homeVariable, home);
  const machine = yield* Machine.pipe(Effect.provide(Machine.layer));
  return { resolved, machine };
});

it.effect("a shell reporting the resolved linked home is named Home", () =>
  Effect.gen(function* () {
    const { resolved, machine } = yield* linkedHome;
    expect(folderName(resolved, machine.home)).toBe("Home");
  }),
);

it.effect.each([
  { folder: "", shown: "~" },
  { folder: "sub", shown: `~${sep}sub` },
])("a shell's resolved home path '$folder' shortens to $shown", ({ folder, shown }) =>
  Effect.gen(function* () {
    const { resolved, machine } = yield* linkedHome;
    expect(shortPath(join(resolved, folder), machine.home)).toBe(shown);
  }),
);

it.effect("a home that cannot be resolved keeps its given path", () =>
  Effect.gen(function* () {
    const root = yield* homeWith();
    const missing = join(root, "missing");
    vi.stubEnv(homeVariable, missing);
    const machine = yield* Machine.pipe(Effect.provide(Machine.layer));
    expect(machine.home).toBe(missing);
  }),
);

it.effect("paths on disk keep their typed text and order, including home paths and folders", () =>
  Effect.gen(function* () {
    const home = yield* homeWith();
    const folder = join(home, "folder");
    const file = join(home, "notes.txt");
    yield* Effect.promise(() => mkdir(folder));
    yield* Effect.promise(() => writeFile(file, "notes"));
    const found = yield* pathsOnDisk(
      home,
      ["folder", "missing", "notes.txt", "~/notes.txt", folder],
      home,
    );
    expect(found).toEqual([
      { text: "folder", path: folder, directory: true },
      { text: "notes.txt", path: file, directory: false },
      { text: "~/notes.txt", path: file, directory: false },
      { text: folder, path: folder, directory: true },
    ]);
  }),
);
