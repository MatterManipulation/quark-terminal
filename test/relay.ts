// Matter's `Processes.pty` as Terminal's tests have it outside a Matter: a real
// pseudo-terminal through test/pty-relay.py, behind the same service, its
// writes one at a time as Matter's. A write is taken once the relay's pipe has
// it, before the PTY does: it shows order and one write at a time, not the
// PTY's backpressure, which quark.test.ts meets through Matter's own PTY.
// Tests only; macOS and Linux.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Processes, Pty } from "@matter/sdk/backend";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

const RELAY = fileURLToPath(new URL("./pty-relay.py", import.meta.url));

type Exited = Effect.Success<Pty["exited"]>;

/** A relay's PTY, ended with the scope it is started in. `wrote` hears each
 * write it takes, in order. */
export const relayPty =
  (wrote: (data: string) => void = () => undefined): (typeof Processes.Service)["pty"] =>
  (file, args, options) =>
    Effect.gen(function* () {
      const env: Record<string, string> = {};
      for (const [name, value] of Object.entries({ ...process.env, ...options.env }))
        if (value !== undefined) env[name] = value;
      const child = yield* Effect.acquireRelease(
        Effect.sync(() =>
          spawn("python3", [RELAY, String(options.cols), String(options.rows), file, ...args], {
            cwd: options.cwd,
            env,
            stdio: ["pipe", "pipe", "pipe", "pipe"],
          }),
        ),
        // Ended and gone before its scope is: nothing of it writes after.
        (child) =>
          Effect.callback<void>((resume) => {
            if (child.exitCode !== null || child.signalCode !== null) return resume(Effect.void);
            child.once("close", () => resume(Effect.void));
            child.kill("SIGKILL");
          }),
      );
      const exited = yield* Deferred.make<Exited>();
      let said = "";
      child.stderr?.on("data", (data: Buffer) => {
        said += data.toString();
      });
      child.on("close", () => {
        // How its program ended, as the relay says it; killed, it says nothing.
        const end: { code?: number; signal?: string } = said.startsWith("{")
          ? JSON.parse(said)
          : {};
        Deferred.doneUnsafe(
          exited,
          Effect.succeed(
            end.signal
              ? { kind: "signalled", signal: end.signal }
              : { kind: "exited", code: end.code ?? 0 },
          ),
        );
      });
      const { stdin, stdout } = child;
      const control = child.stdio[3] as NodeJS.WritableStream;
      if (!stdin || !stdout) return yield* Effect.die(new Error("The relay has no pipes."));
      stdout.setEncoding("utf8");
      // As Matter's: one write at a time, taken before the next is made.
      let writing = false;
      return {
        output: Stream.fromAsyncIterable(stdout as AsyncIterable<string>, (cause) => cause).pipe(
          Stream.orDie,
        ),
        write: (data) =>
          Effect.callback<void>((resume) => {
            if (writing)
              return resume(Effect.die(new Error("Wait for the last write before the next.")));
            writing = true;
            wrote(data);
            stdin.write(data, (error) => {
              writing = false;
              resume(error ? Effect.die(error) : Effect.void);
            });
          }),
        resize: (cols, rows) =>
          Effect.sync(() => {
            control.write(`${cols} ${rows}\n`);
          }),
        exited: Deferred.await(exited),
      } satisfies Pty;
    });

/** A shell this machine has, by its usual places; undefined when it hasn't. */
export function shellAt(...paths: string[]): string | undefined {
  return paths.find((path) => existsSync(path));
}
