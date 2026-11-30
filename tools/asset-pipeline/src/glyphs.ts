// Glyph coverage of the declared fonts against the localized texts (lot 1.4). It reads the character
// lists recorded by the asset audit (committed metadata), so it runs without the licensed fonts, in CI
// as well; the asset build separately guarantees that the font files match the audit (SHA-256).
import type { FontDeclaration } from './manifest/fonts.ts';

/**
 * Characters a text renderer must draw for these strings. Line breaks are layout, not glyphs; other
 * whitespace (no-break spaces of French typography) is drawn with the space glyph, a rule the game's
 * text renderer must apply.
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

export interface AuditedFont {
  readonly path: string;
  readonly font?: { readonly coverage?: { readonly characters?: string } | null };
}

export interface FontCoverageResult {
  /** Problems that must fail the check (selected fonts). */
  readonly blocking: string[];
  /** One line per candidate font. */
  readonly report: string[];
}

export function checkFontCoverage(
  fonts: readonly FontDeclaration[],
  audited: readonly AuditedFont[],
  texts: Iterable<string>,
): FontCoverageResult {
  const required = requiredCharacters(texts);
  const blocking: string[] = [];
  const report: string[] = [];
  for (const font of fonts) {
    const characters = audited.find((entry) => entry.path === font.file)?.font?.coverage?.characters;
    let line: string;
    if (characters === undefined) {
      line = `${font.id}: no character list in the asset audit for ${font.file} (run pnpm assets:audit)`;
    } else {
      const available = new Set(characters);
      const missing = required.filter((ch) => !available.has(ch));
      line =
        missing.length === 0
          ? `${font.id}: covers the ${required.length} characters used by the texts`
          : `${font.id}: ${missing.length} of the ${required.length} characters used by the texts are missing: ${missing.join(' ')}`;
      if (missing.length === 0 && font.status === 'selected') continue;
    }
    (font.status === 'selected' ? blocking : report).push(line);
  }
  return { blocking, report };
}
