import { createImage, type RgbaImage } from '@cozy/image-io';
import { describe, expect, it } from 'vitest';
import { bitmapFontCharacters, composeBitmapFont } from '../src/fonts/bitmap-font.ts';
import { checkFontCoverage, requiredCharacters } from '../src/glyphs.ts';
import { FONT_DECLARATIONS } from '../src/manifest/fonts.ts';
import type { BitmapFontDeclaration } from '../src/manifest/types.ts';

describe('requiredCharacters', () => {
  it('lists each character once, in code point order, without line breaks', () => {
    expect(requiredCharacters(['Blé', 'Bûche\nBlé'])).toEqual(['B', 'c', 'e', 'h', 'l', 'é', 'û']);
  });

  it('draws French no-break spaces as spaces and normalizes decomposed accents', () => {
    expect(requiredCharacters(['Prêt\u202f?', 'Oui\u00a0!'])).toEqual([
      ' ',
      '!',
      '?',
      'O',
      'P',
      'i',
      'r',
      't',
      'u',
      'ê',
    ]);
    expect(requiredCharacters(['é'])).toEqual(['é']);
  });
});

// A synthetic sheet in the pack's format: cream background, grid lines, black ink. Each 3x3 glyph is a
// plain square, except "I" (one column) and "." (one pixel), so widths and placements are predictable.
const ROWS = ['ACEIOUY', `<>.'"-*`];
const font: BitmapFontDeclaration = {
  kind: 'font',
  id: 'font.test',
  pack: 'test',
  image: { kind: 'png', file: 'test.png' },
  cell: { width: 3, height: 3 },
  gap: 1,
  rows: ROWS,
  stroke: 1,
};

function sheet(blank: string[] = []): RgbaImage {
  const width = 1 + 7 * 4;
  const height = 1 + 2 * 4;
  const image = createImage(width, height);
  const paint = (x: number, y: number, rgb: [number, number, number]): void =>
    image.data.set([...rgb, 255], (y * width + x) * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) paint(x, y, x % 4 === 0 || y % 4 === 0 ? [220, 224, 210] : [243, 244, 231]);
  ROWS.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      if (blank.includes(ch)) return;
      const cells =
        ch === 'I'
          ? [
              [1, 0],
              [1, 1],
              [1, 2],
            ]
          : ch === '.'
            ? [[1, 2]]
            : [0, 1, 2].flatMap((y) => [0, 1, 2].map((x) => [x, y]));
      for (const [x = 0, y = 0] of cells) paint(1 + c * 4 + x, 1 + r * 4 + y, [0, 0, 0]);
    }),
  );
  return image;
}

/** Ink of a composed glyph as text rows ('#' = ink), for readable assertions. */
const rows = (image: RgbaImage): string[] =>
  Array.from({ length: image.height }, (_, y) =>
    Array.from({ length: image.width }, (_, x) => (image.data[(y * image.width + x) * 4 + 3] ? '#' : '.')).join(''),
  );

describe('composeBitmapFont', () => {
  const composed = composeBitmapFont(font, sheet());

  it('cuts glyphs by ink colour, cropped to their ink columns, in a shared glyph box', () => {
    expect(composed.problems).toEqual([]);
    expect(composed).toMatchObject({ height: 3 + 3 + 2, baseline: 6, lineHeight: 9, spaceAdvance: 2 });
    expect(rows(composed.glyphs.get('I')?.image ?? createImage(0, 0))).toEqual([
      '.',
      '.',
      '.',
      '#',
      '#',
      '#',
      '.',
      '.',
    ]);
    expect(composed.glyphs.get('A')?.advance).toBe(4);
  });

  it('places original diacritics above the letter, one row apart, and the cedilla below', () => {
    expect(rows(composed.glyphs.get('É')?.image ?? createImage(0, 0))).toEqual([
      '..#',
      '.#.',
      '...',
      '###',
      '###',
      '###',
      '...',
      '...',
    ]);
    expect(rows(composed.glyphs.get('Ç')?.image ?? createImage(0, 0))).toEqual([
      '...',
      '...',
      '...',
      '###',
      '###',
      '###',
      '.#.',
      '##.',
    ]);
    // A mark wider than the letter widens the glyph and stays centred over it.
    expect(rows(composed.glyphs.get('Î')?.image ?? createImage(0, 0))).toEqual([
      '.#.',
      '#.#',
      '...',
      '.#.',
      '.#.',
      '.#.',
      '...',
      '...',
    ]);
  });

  it('joins ligatures on a shared stroke, and spaces guillemets and the ellipsis', () => {
    expect(composed.glyphs.get('Œ')?.image.width).toBe(3 + 3 - 1);
    expect(composed.glyphs.get('«')?.image.width).toBe(3 + 1 + 3);
    expect(rows(composed.glyphs.get('…')?.image ?? createImage(0, 0))[5]).toBe('#.#.#');
  });

  it('draws lowercase accents and typographic marks with existing glyphs', () => {
    expect(composed.aliases.get('é')).toBe('É');
    expect(composed.aliases.get('’')).toBe("'");
    expect(composed.aliases.get('×')).toBe('*');
  });

  it('reports blank cells, and claims only characters it can compose', () => {
    expect(composeBitmapFont(font, sheet(['Y'])).problems).toEqual(['"Y" (row 0, column 6) has no ink']);
    const withoutY: BitmapFontDeclaration = { ...font, rows: ['ACEIOU', `<>.'"-*`] };
    expect(bitmapFontCharacters(withoutY).has('Ÿ')).toBe(false);
    expect(bitmapFontCharacters(font).has('ÿ')).toBe(true);
  });
});

describe('checkFontCoverage', () => {
  it('blocks a font that cannot draw a text', () => {
    expect(checkFontCoverage([font], ['Œuf à l’été'])).toEqual([
      'font.test cannot draw 4 character(s) used by the texts: f l t u', // the test font has no lowercase
    ]);
  });

  it('accepts the Sprout Lands fonts for French, completed with composed characters (D-05)', () => {
    const french = "À l'œuf, Ça va ? « Élève » : Être, Noël, Île, Maïs, Hôtel, Où, Sûr, Aigüe, L'Haÿ, Cœur, Æ… ×3";
    expect(checkFontCoverage(FONT_DECLARATIONS, [french])).toEqual([]);
    expect(checkFontCoverage(FONT_DECLARATIONS, ['10 €'])).toHaveLength(FONT_DECLARATIONS.length);
  });
});
