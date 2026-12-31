// What a paste into a pane does: several lines into the shell's prompt show
// first, for the person to paste or not; anything else goes to the terminal.
// A clipboard that carries files names them by the device's paths: away from
// the terminal's computer, it pastes nothing.

/** What the clipboard holds: its text, and whether it carries files. */
export interface Clipped {
  readonly text: string;
  readonly files: boolean;
}

/** Whether a paste of `text` shows its lines first. */
export const previews = (text: string, atPrompt: boolean) =>
  atPrompt && /\r?\n./.test(text.replace(/\s+$/, ""));

/** Whether a paste of `clipped` is refused: files, where the person isn't at
 * the terminal's computer. Plain text is ordinary input anywhere. */
export const refused = (clipped: Clipped, here: boolean) => clipped.files && !here;

/** Pastes what the clipboard holds once it answers, by the prompt as it is then.
 * Answers whether it could be read: Android's WebView refuses, as a person may. */
export async function pasteClipboard(
  read: () => Promise<Clipped>,
  atPrompt: () => boolean,
  into: { preview(text: string): void; paste(text: string): void; refuse(): void },
  here: boolean,
): Promise<boolean> {
  const clipped = await read().catch(() => undefined);
  if (!clipped) return false;
  const { text } = clipped;
  if (refused(clipped, here)) into.refuse();
  else if (previews(text, atPrompt())) into.preview(text);
  else if (text) into.paste(text);
  return true;
}

/** The clipboard as the menu's Paste reads it: a type that isn't text is a
 * copied file's (or an image's), which a browser offers beside its name. */
export async function readClipboard(): Promise<Clipped> {
  const items = await navigator.clipboard.read();
  const text = items.find((item) => item.types.includes("text/plain"));
  return {
    text: text ? await (await text.getType("text/plain")).text() : "",
    files: items.some((item) => item.types.some((type) => !type.startsWith("text/"))),
  };
}
