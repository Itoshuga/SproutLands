import type { BitmapFontDeclaration } from './types.ts';

/**
 * Character order of the Sprout Lands letter sheets: 13 columns, read row by row; it matches the 81
 * characters of the pack's TTF files. The sheets are capitals only: the last two rows repeat A–Z for
 * the lowercase letters. The second glyph of row 5 is drawn as a multiplication sign and mapped to "*".
 */
const SPROUT_FONT_ROWS = [
  'ABCDEFGHIJKLM',
  'NOPQRSTUVWXYZ',
  '1234567890',
  `><.:,;'"(!?)+`,
  '-*/=',
  'abcdefghijklm',
  'nopqrstuvwxyz',
] as const;

const sproutFont = (
  id: string,
  file: string,
  cell: { width: number; height: number },
  stroke: 1 | 2,
): BitmapFontDeclaration => ({
  kind: 'font',
  id,
  pack: 'sprout-lands.ui-pack', // register R-02: the author ships the fonts in both packs
  image: { kind: 'png', file: `fonts/${file}` },
  cell,
  gap: 1,
  rows: SPROUT_FONT_ROWS,
  stroke,
});

/** The five pixel fonts of the pack, completed with composed French characters (decision D-05). */
export const FONT_DECLARATIONS: readonly BitmapFontDeclaration[] = [
  sproutFont('font.sprout.5x4', 'pixel-letters-1-5x4.png', { width: 5, height: 4 }, 1),
  sproutFont('font.sprout.5x5', 'pixel-letters-2-5x5.png', { width: 5, height: 5 }, 1),
  sproutFont('font.sprout.7x5', 'pixel-letters-3-7x5.png', { width: 7, height: 5 }, 2),
  sproutFont('font.sprout.7x7', 'pixel-letters-4-7x7.png', { width: 7, height: 7 }, 2),
  sproutFont('font.sprout.8x14', 'pixel-letters-7-8x14.png', { width: 8, height: 14 }, 1),
];
