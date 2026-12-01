// Text cut into pieces of at most `units` UTF-16 units, never inside a
// character: a cut between the two halves of a pair would send each half as a
// replacement character. One rule for the window's long pastes and the
// backend's writes to the shell.

/** `data` in pieces of at most `units` UTF-16 units, never splitting a pair. */
export function* piecesOf(data: string, units: number): Generator<string> {
  for (let at = 0; at < data.length; ) {
    let end = Math.min(data.length, at + units);
    const code = data.charCodeAt(end - 1);
    if (end < data.length && code >= 0xd800 && code <= 0xdbff) end -= 1;
    yield data.slice(at, end);
    at = end;
  }
}
