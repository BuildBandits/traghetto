/**
 * Contents of each BEGIN:name ... END:name block, in one pass over the text. Each one
 * starts with a line break, so every property is preceded by one.
 */
export function* blocks(text: string, name: string): Generator<string> {
  const [opening, closing] = [`\nBEGIN:${name}`, `\nEND:${name}`];
  let at = 0;
  while ((at = text.indexOf(opening, at)) >= 0) {
    const begin = at + opening.length;
    const end = text.indexOf(closing, begin);
    if (end < 0) return;
    yield text.slice(begin, end + 1);
    at = end;
  }
}
