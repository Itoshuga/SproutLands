import { describe, expect, it } from 'vitest';
import { checkFontCoverage, requiredCharacters } from '../src/glyphs.ts';
import { FONT_DECLARATIONS, type FontDeclaration } from '../src/manifest/fonts.ts';

describe('requiredCharacters', () => {
  it('lists each character once, in code point order, without line breaks', () => {
    expect(requiredCharacters(['Blé', 'Bûche\nBlé'])).toEqual(['B', 'c', 'e', 'h', 'l', 'é', 'û']);
  });

  it('draws French no-break spaces with the space glyph and normalizes decomposed accents', () => {
    expect(requiredCharacters(['Prêt ?', 'Oui !'])).toEqual([' ', '!', '?', 'O', 'P', 'i', 'r', 't', 'u', 'ê']);
    expect(requiredCharacters(['é'])).toEqual(['é']); // "e" + combining acute → "é"
  });
});

describe('checkFontCoverage', () => {
  const font = (status: FontDeclaration['status']): FontDeclaration => ({
    id: `font.${status}`,
    pack: 'sprout-lands.ui-pack',
    file: `fonts/${status}.ttf`,
    status,
  });
  const audit = (file: string, characters: string) => ({ path: file, font: { coverage: { characters } } });

  it('blocks a selected font that cannot draw a text, and only reports a candidate', () => {
    const result = checkFontCoverage(
      [font('selected'), font('candidate')],
      [audit('fonts/selected.ttf', ' Bel'), audit('fonts/candidate.ttf', ' Bel')],
      ['Blé'],
    );
    expect(result.blocking).toEqual(['font.selected: 1 of the 3 characters used by the texts are missing: é']);
    expect(result.report).toEqual(['font.candidate: 1 of the 3 characters used by the texts are missing: é']);
  });

  it('accepts a selected font that covers every text', () => {
    const result = checkFontCoverage([font('selected')], [audit('fonts/selected.ttf', 'Blé')], ['Blé']);
    expect(result).toEqual({ blocking: [], report: [] });
  });

  it('blocks a selected font absent from the audit, whose coverage is unknown', () => {
    const result = checkFontCoverage([font('selected')], [{ path: 'fonts/selected.ttf' }], ['Blé']);
    expect(result.blocking[0]).toMatch(/run pnpm assets:audit/);
  });

  it('declares the five Sprout Lands fonts as candidates until decision D-05', () => {
    expect(FONT_DECLARATIONS).toHaveLength(5);
    expect(FONT_DECLARATIONS.every((f) => f.status === 'candidate')).toBe(true);
  });
});
