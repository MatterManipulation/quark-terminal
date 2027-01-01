// Each terminal's last screen on disk, so a terminal listed after Matter
// restarts still shows what it showed. A screen too large to keep is kept as
// that, never left as an older one.
// What a screen's file becomes is said whole beside it first (`.change`), so a
// keeping killed or failed at any step is finished as Terminal next starts.

import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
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
  /** Keeps `screen` as `id`'s after the first `over` bytes of the one kept, in
   * place of all it held there, or that it was too large to keep. Once begun
   * it is finished: an interrupted caller waits for the file to be whole, and
   * one stopped partway is read as it was before or as it is after. Answers
   * whether it was kept: a screen gone is never begun again with only a part. */
  readonly keep: (id: string, screen: string | undefined, over: number) => Effect.Effect<boolean>;
  readonly remove: (id: string) => Effect.Effect<void>;
}

const file = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({
    try: work,
    catch: (cause) => new UnknownError(cause, "An error occurred in Effect.tryPromise"),
  });

/** What a screen's file is about to be: `data` after its first `over` bytes. */
interface Change {
  readonly over: number;
  readonly data: Buffer;
}

/** `text` as the file at `path`, in one step. On the disk before it has the
 * name: a power cut would leave the name with nothing in it. */
const put = (path: string, text: string | Buffer) =>
  Effect.andThen(
    file(() => writeFile(`${path}.new`, text, { mode: 0o600, flush: true })),
    file(() => rename(`${path}.new`, path)),
  );

/** What `work` answers of a file; undefined when there is none. */
const ifThere = <A>(work: () => Promise<A>) =>
  file(work).pipe(
    Effect.catch((error) =>
      (error.cause as NodeJS.ErrnoException).code === "ENOENT"
        ? Effect.succeed(undefined)
        : Effect.fail(error),
    ),
  );

/** The screens in `folder`, each keeping a stopped run left partway finished. */
export const openScreens = (folder: string): Effect.Effect<Screens> =>
  Effect.gen(function* () {
    const screen = (id: string) => join(folder, `${id}.ans`);
    const tooLarge = (id: string) => join(folder, `${id}.too-large`);
    // There only while the screen's own file is being changed, and says to what.
    const changing = (id: string) => join(folder, `${id}.change`);
    const changeOf = (id: string) =>
      Effect.map(
        ifThere(() => readFile(changing(id))),
        (bytes): Change | undefined => {
          const [head, over, length] =
            /^(\d+) (\d+)\n/.exec(bytes?.toString("latin1", 0, 40) ?? "") ?? [];
          const data = bytes?.subarray(head?.length);
          // One a power cut left without all its bytes was never begun.
          return data && data.length === Number(length) ? { over: Number(over), data } : undefined;
        },
      );
    const sizeOf = (id: string) =>
      Effect.map(
        ifThere(() => stat(screen(id))),
        (found) => found?.size ?? 0,
      );
    /** Makes the file what its change says; again from the start, if stopped.
     * Of a file damaged since, shorter or gone, what is there stays before it. */
    const finish = (id: string, { over, data }: Change) =>
      Effect.gen(function* () {
        const at = Math.min(over, yield* sizeOf(id));
        if (at === 0) yield* put(screen(id), data);
        else {
          yield* file(() => truncate(screen(id), at));
          // On the disk before its change is gone.
          yield* file(() => appendFile(screen(id), data, { flush: true }));
        }
        yield* file(() => rm(changing(id), { force: true }));
      });
    const unkept = (what: string) => (cause: unknown) =>
      Effect.logWarning(`A terminal's screen wasn't ${what}`, cause);
    yield* Effect.promise(() => mkdir(folder, { recursive: true }));
    for (const name of yield* Effect.promise(() => readdir(folder))) {
      if (name.endsWith(".new"))
        yield* Effect.promise(() => rm(join(folder, name), { force: true }));
      if (!name.endsWith(".change")) continue;
      const id = name.slice(0, -".change".length);
      yield* changeOf(id).pipe(
        Effect.flatMap((change) =>
          change ? finish(id, change) : file(() => rm(changing(id), { force: true })),
        ),
        Effect.catch(unkept("kept")),
      );
    }
    return {
      read: (id) =>
        Effect.gen(function* (): Effect.fn.Return<Kept, UnknownError> {
          const bytes = yield* ifThere(() => readFile(screen(id)));
          const change = yield* changeOf(id);
          const data = change
            ? Buffer.concat([(bytes ?? Buffer.alloc(0)).subarray(0, change.over), change.data])
            : bytes;
          if (data?.length) return { kind: "screen", data: data.toString("utf8") };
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
      keep: (id, text, over) =>
        Effect.gen(function* () {
          if (text === undefined) {
            yield* file(() => rm(changing(id), { force: true }));
            yield* file(() => rm(screen(id), { force: true }));
            yield* file(() => writeFile(tooLarge(id), "", { mode: 0o600 }));
            return true;
          }
          // Damaged as Terminal runs, it is kept whole next, from the terminal.
          if (over > (yield* sizeOf(id)))
            return yield* Effect.fail(
              new UnknownError(undefined, "The kept screen was cut short."),
            );
          // In place of a change that failed partway too: a whole screen needs
          // nothing of the file.
          const data = Buffer.from(text);
          yield* put(changing(id), Buffer.concat([Buffer.from(`${over} ${data.length}\n`), data]));
          yield* finish(id, { over, data });
          yield* file(() => rm(tooLarge(id), { force: true }));
          return true;
        }).pipe(
          Effect.catch((cause) => Effect.as(unkept("kept")(cause), false)),
          Effect.uninterruptible,
        ),
      remove: (id) =>
        Effect.gen(function* () {
          yield* file(() => rm(changing(id), { force: true }));
          yield* file(() => rm(screen(id), { force: true }));
          yield* file(() => rm(tooLarge(id), { force: true }));
        }).pipe(Effect.catch(unkept("removed")), Effect.uninterruptible),
    };
  });
