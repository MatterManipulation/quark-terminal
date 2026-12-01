// Who is who on the wire. No Node.

import * as Schema from "effect/Schema";

export const terminalIdSchema = Schema.String.check(Schema.isPattern(/^t[0-9a-z]{4,32}$/));
/** Which pane asks: the one that follows a terminal, types into it, sizes it. */
export const paneSchema = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{8,64}$/));

/** A name for one window or gluon showing terminals, made as it opens. */
export const newView = (): string => crypto.randomUUID().replaceAll("-", "").slice(0, 16);

/** The pane one view shows one terminal in: the same pane however a split or
 * a tab redraws it, so it goes on sizing its terminal. */
export const paneOf = (view: string, terminal: string): string => `p${view}-${terminal}`;
