// Bitmap fonts (decision D-05): glyphs are cut from the pack's letter sheets by ink colour, and the
// characters French needs are composed from them with original diacritics drawn in the same pixel
// style (é = E + acute). The pack's fonts are capitals only, so lowercase accented letters reuse the
// accented capitals. Everything here works on pixels in memory; the diacritics are our own work.
import { createImage, type RgbaImage } from '@cozy/image-io';
import type { BitmapFontDeclaration } from '../manifest/types.ts';

type Mark = 'acute' | 'grave' | 'circumflex' | 'diaeresis' | 'cedilla';

/** Original diacritics, per stroke weight of the font ('#' = ink). Above marks sit one row over the letter. */
export const DIACRITICS: Readonly<Record<1 | 2, Readonly<Record<Mark, readonly string[]>>>> = {
  1: {
    acute: ['.#', '#.'],
    grave: ['#.', '.#'],
    circumflex: ['.#.', '#.#'],
    diaeresis: ['#.#'],
    cedilla: ['.#', '##'],
  },
  2: {
    acute: ['.##', '##.'],
    grave: ['##.', '.##'],
    circumflex: ['.###.', '##.##'],
    diaeresis: ['##.##', '##.##'],
    cedilla: ['.##', '##.'],
  },
};

/** Accented capitals: base letter of the sheet + diacritic. */
export const ACCENTED: Readonly<Record<string, readonly [string, Mark]>> = {
  À: ['A', 'grave'],
  Â: ['A', 'circumflex'],
  Ä: ['A', 'diaeresis'],
  Ç: ['C', 'cedilla'],
  É: ['E', 'acute'],
  È: ['E', 'grave'],
  Ê: ['E', 'circumflex'],
  Ë: ['E', 'diaeresis'],
  Î: ['I', 'circumflex'],
  Ï: ['I', 'diaeresis'],
  Ô: ['O', 'circumflex'],
  Ö: ['O', 'diaeresis'],
  Ù: ['U', 'grave'],
  Û: ['U', 'circumflex'],
  Ü: ['U', 'diaeresis'],
  Ÿ: ['Y', 'diaeresis'],
};

/**
 * Glyphs joined side by side. `overlap` > 0 merges the stroke between them (Œ: the O's right side is
 * the E's stem); `overlap` < 0 leaves a gap (…, guillemets). In stroke units for letters.
 */
export const JOINED: Readonly<Record<string, { readonly parts: readonly string[]; readonly overlap: 'stroke' | -1 }>> =
  {
    Œ: { parts: ['O', 'E'], overlap: 'stroke' },
    Æ: { parts: ['A', 'E'], overlap: 'stroke' },
    '«': { parts: ['<', '<'], overlap: -1 },
    '»': { parts: ['>', '>'], overlap: -1 },
    '…': { parts: ['.', '.', '.'], overlap: -1 },
  };

/** Characters drawn with another character's glyph. */
export const ALIASES: Readonly<Record<string, string>> = {
  à: 'À',
  â: 'Â',
  ä: 'Ä',
  ç: 'Ç',
  é: 'É',
  è: 'È',
  ê: 'Ê',
  ë: 'Ë',
  î: 'Î',
  ï: 'Ï',
  ô: 'Ô',
  ö: 'Ö',
  ù: 'Ù',
  û: 'Û',
  ü: 'Ü',
  ÿ: 'Ÿ',
  œ: 'Œ',
  æ: 'Æ',
  '’': "'",
  '‘': "'",
  '“': '"',
  '”': '"',
  '–': '-',
  '—': '-',
  '×': '*',
};

/** Every character a declared font can draw, from the declaration alone (usable in CI, without pixels). */
export function bitmapFontCharacters(decl: BitmapFontDeclaration): Set<string> {
  const sheet = new Set(decl.rows.join(''));
  const composed = [...Object.entries(ACCENTED)].filter(([, [base]]) => sheet.has(base)).map(([ch]) => ch);
  const joined = Object.entries(JOINED)
    .filter(([, j]) => j.parts.every((p) => sheet.has(p)))
    .map(([ch]) => ch);
  const drawable = new Set([' ', ...sheet, ...composed, ...joined]);
  for (const [alias, target] of Object.entries(ALIASES)) if (drawable.has(target)) drawable.add(alias);
  return drawable;
}

export interface ComposedGlyph {
  /** White ink on transparent pixels (tinted when drawn), full glyph box height. */
  readonly image: RgbaImage;
  readonly advance: number;
}

export interface ComposedFont {
  /** Glyph box: `markRows + 1` rows for accents, the letter cell, then rows for the cedilla. */
  readonly height: number;
  /** Row of the box where the letter cell ends. */
  readonly baseline: number;
  readonly lineHeight: number;
  readonly spaceAdvance: number;
  readonly glyphs: ReadonlyMap<string, ComposedGlyph>;
  readonly aliases: ReadonlyMap<string, string>;
  readonly problems: readonly string[];
}

/** Ink pixels of a glyph, as a boolean grid (rows × columns). */
type Ink = boolean[][];

const MARK_ROWS = 2;
const DESCENT_ROWS = 2;

const isInk = (image: RgbaImage, x: number, y: number): boolean => {
  const i = (y * image.width + x) * 4;
  const [r = 255, g = 255, b = 255, a = 0] = image.data.subarray(i, i + 4);
  return a > 128 && r < 64 && g < 64 && b < 64;
};

/** Ink of one sheet cell, cropped horizontally to its ink columns (empty array when blank). */
function cellInk(image: RgbaImage, decl: BitmapFontDeclaration, row: number, column: number): Ink {
  const x0 = decl.gap + column * (decl.cell.width + decl.gap);
  const y0 = decl.gap + row * (decl.cell.height + decl.gap);
  const grid: Ink = [];
  for (let y = 0; y < decl.cell.height; y++) {
    const line: boolean[] = [];
    for (let x = 0; x < decl.cell.width; x++) line.push(isInk(image, x0 + x, y0 + y));
    grid.push(line);
  }
  const used = grid[0]?.map((_, x) => grid.some((line) => line[x])) ?? [];
  const first = used.indexOf(true);
  if (first < 0) return [];
  const last = used.lastIndexOf(true);
  return grid.map((line) => line.slice(first, last + 1));
}

const pattern = (rows: readonly string[]): Ink => rows.map((r) => [...r].map((c) => c === '#'));
const widthOf = (ink: Ink): number => ink[0]?.length ?? 0;

/** Draws ink grids into a glyph box of `width` × `height`, as white opaque pixels. */
function render(width: number, height: number, layers: readonly { ink: Ink; x: number; y: number }[]): RgbaImage {
  const image = createImage(width, height);
  for (const { ink, x, y } of layers) {
    ink.forEach((line, dy) =>
      line.forEach((on, dx) => {
        if (!on) return;
        const i = ((y + dy) * width + (x + dx)) * 4;
        image.data.set([255, 255, 255, 255], i);
      }),
    );
  }
  return image;
}

export function composeBitmapFont(decl: BitmapFontDeclaration, sheet: RgbaImage): ComposedFont {
  const problems: string[] = [];
  const top = MARK_ROWS + 1; // first row of the letter cell inside the glyph box
  const height = top + decl.cell.height + DESCENT_ROWS;
  const inks = new Map<string, Ink>();
  decl.rows.forEach((chars, row) =>
    [...chars].forEach((ch, column) => {
      const ink = cellInk(sheet, decl, row, column);
      if (ink.length === 0) problems.push(`"${ch}" (row ${row}, column ${column}) has no ink`);
      else inks.set(ch, ink);
    }),
  );

  const glyphs = new Map<string, ComposedGlyph>();
  const add = (ch: string, width: number, layers: { ink: Ink; x: number; y: number }[]): void => {
    glyphs.set(ch, { image: render(width, height, layers), advance: width + 1 });
  };
  for (const [ch, ink] of inks) add(ch, widthOf(ink), [{ ink, x: 0, y: top }]);

  const marks = DIACRITICS[decl.stroke];
  for (const [ch, [base, mark]] of Object.entries(ACCENTED)) {
    const letter = inks.get(base);
    if (!letter) continue; // not declared: bitmapFontCharacters does not claim it either
    const shape = pattern(marks[mark]);
    const width = Math.max(widthOf(letter), widthOf(shape));
    const markY = mark === 'cedilla' ? top + decl.cell.height : top - 1 - shape.length;
    add(ch, width, [
      { ink: letter, x: Math.floor((width - widthOf(letter)) / 2), y: top },
      // An acute leans right of the centre, every other mark left of it, when the letter width is odd.
      { ink: shape, x: (mark === 'acute' ? Math.ceil : Math.floor)((width - widthOf(shape)) / 2), y: markY },
    ]);
  }

  for (const [ch, { parts, overlap }] of Object.entries(JOINED)) {
    const pieces = parts.map((p) => inks.get(p));
    if (pieces.some((p) => !p)) continue;
    const step = overlap === 'stroke' ? -decl.stroke : 1;
    const layers: { ink: Ink; x: number; y: number }[] = [];
    let x = 0;
    for (const ink of pieces as Ink[]) {
      layers.push({ ink, x, y: top });
      x += widthOf(ink) + step;
    }
    add(ch, x - step, layers);
  }

  const aliases = new Map<string, string>();
  for (const [alias, target] of Object.entries(ALIASES)) if (glyphs.has(target)) aliases.set(alias, target);

  return {
    height,
    baseline: top + decl.cell.height,
    lineHeight: height + 1,
    spaceAdvance: Math.max(2, Math.ceil(decl.cell.width / 2)),
    glyphs,
    aliases,
    problems,
  };
}
