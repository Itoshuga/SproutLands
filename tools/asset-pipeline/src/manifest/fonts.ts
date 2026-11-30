import type { PackId } from './sources.ts';

/**
 * - `selected`: the game renders text with this font, so every localized string must be fully covered
 *   (`pnpm content:check` fails otherwise);
 * - `candidate`: reported only, until decision D-05 picks or extends a font.
 */
export type FontStatus = 'selected' | 'candidate';

export interface FontDeclaration {
  readonly id: string;
  readonly pack: PackId;
  /** Path relative to assets/, as recorded by the asset audit. */
  readonly file: string;
  readonly status: FontStatus;
}

// The five fonts of the UI pack (register R-02; the author ships them in both packs). None is selected
// yet: none of them has French accents (decision D-05).
export const FONT_DECLARATIONS = [
  {
    id: 'font.sprout.5x4',
    pack: 'sprout-lands.ui-pack',
    file: 'fonts/Font files TTF/pixelFont-1-5x4-sproutLands.ttf',
    status: 'candidate',
  },
  {
    id: 'font.sprout.5x5',
    pack: 'sprout-lands.ui-pack',
    file: 'fonts/Font files TTF/pixelFont-2-5x5-sproutLands.ttf',
    status: 'candidate',
  },
  {
    id: 'font.sprout.7x5',
    pack: 'sprout-lands.ui-pack',
    file: 'fonts/Font files TTF/pixelFont-3-7x5-sproutLands.ttf',
    status: 'candidate',
  },
  {
    id: 'font.sprout.7x7',
    pack: 'sprout-lands.ui-pack',
    file: 'fonts/Font files TTF/pixelFont-4-7x7-sproutLands.ttf',
    status: 'candidate',
  },
  {
    id: 'font.sprout.8x14',
    pack: 'sprout-lands.ui-pack',
    file: 'fonts/Font files TTF/pixelFont-7-8x14-sproutLands.ttf',
    status: 'candidate',
  },
] as const satisfies readonly FontDeclaration[];
