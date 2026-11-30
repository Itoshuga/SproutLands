// Text layout (pure: tested without a browser).

/** Splits text into lines no wider than `maxWidth` source pixels (a single long word overflows). */
export function wrap(text: string, advance: (ch: string) => number, space: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    let width = 0;
    for (const word of paragraph.split(' ')) {
      const w = [...word].reduce((sum, ch) => sum + advance(ch), 0);
      if (line && width + space + w > maxWidth) {
        lines.push(line);
        line = word;
        width = w;
      } else {
        line = line ? `${line} ${word}` : word;
        width = line === word ? w : width + space + w;
      }
    }
    lines.push(line);
  }
  return lines;
}
