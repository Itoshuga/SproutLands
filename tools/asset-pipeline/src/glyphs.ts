// Glyph coverage of the game's bitmap fonts against the localized texts (lot 1.4, decision D-05). The
// characters a font can draw follow from its declaration and the composition tables alone, so the check
// runs without the licensed sheets, in CI as well; the asset build then composes exactly those glyphs.
import { bitmapFontCharacters } from './fonts/bitmap-font.ts';
import type { BitmapFontDeclaration } from './manifest/types.ts';

/**
 * Characters a text renderer must draw for these strings. Line breaks are layout, not glyphs; other
 * whitespace (no-break spaces of French typography) is drawn as a space, a rule the game's text
 * renderer must apply. Decomposed accents are normalized first.
 */
export function requiredCharacters(strings: Iterable<string>): string[] {
  const characters = new Set<string>();
  for (const text of strings) {
    for (const ch of text.normalize('NFC')) {
      if (ch === '\n' || ch === '\r' || ch === '\t') continue;
      characters.add(/\s/u.test(ch) ? ' ' : ch);
    }
  }
  return [...characters].sort((a, b) => (a.codePointAt(0) ?? 0) - (b.codePointAt(0) ?? 0));
}

/** One problem per font that cannot draw every text: any text may be drawn with any game font. */
export function checkFontCoverage(fonts: readonly BitmapFontDeclaration[], texts: Iterable<string>): string[] {
  const required = requiredCharacters(texts);
  return fonts.flatMap((font) => {
    const drawable = bitmapFontCharacters(font);
    const missing = required.filter((ch) => !drawable.has(ch));
    return missing.length === 0
      ? []
      : [`${font.id} cannot draw ${missing.length} character(s) used by the texts: ${missing.join(' ')}`];
  });
}
