// Each terminal's last screen on disk, so a terminal listed after Matter
// restarts still shows what it showed. A screen too large to keep is kept as
// that, never left as an older one.

import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  truncate,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { UnknownError } from "effect/Cause";
import * as Effect from "effect/Effect";

/** What a terminal's last screen was: its text, too large to keep, kept but
 * unreadable now, or none kept. */
export type Kept =
  | { kind: "screen"; data: string }
  | { kind: "too-large" }
  | { kind: "unreadable" }
  | { kind: "none" };

export interface Screens {
  readonly read: (id: string) => Effect.Effect<Kept>;
  /** Keeps `screen` as `id`'s, or that it was too large to keep. Once begun
   * it is finished: an interrupted caller waits for the file to be whole.
   * Answers whether it was kept. */
  readonly keep: (id: string, screen: string | undefined) => Effect.Effect<boolean>;
  /** Puts `rest` after the first `bytes` of the screen kept as `id`'s, in place
   * of all it held there; finished once begun too. Answers whether all of it
   * was: a screen gone is never begun again with only this. */
  readonly redraw: (id: string, bytes: number, rest: string) => Effect.Effect<boolean>;
  readonly remove: (id: string) => Effect.Effect<void>;
}

const file = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({
    try: work,
    catch: (cause) => new UnknownError(cause, "An error occurred in Effect.tryPromise"),
  });

/** The screens in `folder`, without what a run stopped in the middle of keeping left. */
export const openScreens = (folder: string): Effect.Effect<Screens> =>
  Effect.gen(function* () {
    const screen = (id: string) => join(folder, `${id}.ans`);
    const tooLarge = (id: string) => join(folder, `${id}.too-large`);
    yield* Effect.promise(() => mkdir(folder, { recursive: true }));
    for (const name of yield* Effect.promise(() => readdir(folder)))
      if (name.endsWith(".new"))
        yield* Effect.promise(() => rm(join(folder, name), { force: true }));
    const unkept = (what: string) => (cause: unknown) =>
      Effect.logWarning(`A terminal's screen wasn't ${what}`, cause);
    const notKept = Effect.catch((cause: unknown) => Effect.as(unkept("kept")(cause), false));
    return {
      read: (id) =>
        Effect.gen(function* (): Effect.fn.Return<Kept, UnknownError> {
          const data = yield* file(() => readFile(screen(id))).pipe(
            // A character cut by a crash as it was written is left out.
            Effect.map((bytes) => new StringDecoder("utf8").write(bytes)),
            Effect.catch((error) =>
              (error.cause as NodeJS.ErrnoException).code === "ENOENT"
                ? Effect.succeed(undefined)
                : Effect.fail(error),
            ),
          );
          if (data) return { kind: "screen", data };
          const marked = yield* file(() => readFile(tooLarge(id))).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
          return marked ? { kind: "too-large" } : { kind: "none" };
        }).pipe(
          // A file that is there but can't be read is said so, never as none.
          Effect.catch((cause) =>
            Effect.as(unkept("read")(cause), { kind: "unreadable" } as const),
          ),
        ),
      keep: (id, data) =>
        Effect.gen(function* () {
          if (data === undefined) {
            yield* file(() => rm(screen(id), { force: true }));
            yield* file(() => writeFile(tooLarge(id), "", { mode: 0o600 }));
            return true;
          }
          yield* file(() => writeFile(`${screen(id)}.new`, data, { mode: 0o600 }));
          yield* file(() => rename(`${screen(id)}.new`, screen(id)));
          yield* file(() => rm(tooLarge(id), { force: true }));
          return true;
        }).pipe(notKept, Effect.uninterruptible),
      redraw: (id, bytes, rest) =>
        Effect.gen(function* () {
          // Cut first: that fails when the file is gone, and stopped between
          // the two, what is left still reads.
          yield* file(() => truncate(screen(id), bytes));
          yield* file(() => appendFile(screen(id), rest));
          return true;
        }).pipe(notKept, Effect.uninterruptible),
      remove: (id) =>
        Effect.gen(function* () {
          yield* file(() => rm(screen(id), { force: true }));
          yield* file(() => rm(tooLarge(id), { force: true }));
        }).pipe(Effect.catch(unkept("removed")), Effect.uninterruptible),
    };
  });
