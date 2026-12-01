import { expect, test } from "vitest";
import { commands } from "../../src/service.js";

test.each(["splitRight", "splitDown", "find", "newTerminal"] as const)(
  "%s can run while typing when given keys in Settings",
  (name) => {
    expect(commands[name].spec.inFields).toBe(true);
  },
);
