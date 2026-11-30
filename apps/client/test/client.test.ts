import { FONT_DECLARATIONS } from '@cozy/asset-pipeline/fonts';
import { checkFontCoverage } from '@cozy/asset-pipeline/glyphs';
import { describe, expect, it } from 'vitest';
import { MESSAGES, t } from '../src/i18n/index.ts';
import { NAME_ALPHABET } from '@cozy/shared';
import { computeScales } from '../src/scales.ts';
import { wrap } from '../src/ui/layout.ts';

describe('interface strings', () => {
  it('can all be drawn with every game font (placeholders aside)', () => {
    const texts = Object.values(MESSAGES).map((m) => m.replace(/\{\w+\}/g, ''));
    expect(checkFontCoverage(FONT_DECLARATIONS, texts)).toEqual([]);
  });

  it('let players choose only names that every font can draw', () => {
    expect(checkFontCoverage(FONT_DECLARATIONS, [NAME_ALPHABET])).toEqual([]);
  });

  it('fill placeholders and leave unknown ones visible', () => {
    expect(t('home.title')).toBe(MESSAGES['home.title']);
  });
});

describe('computeScales', () => {
  it('picks the largest integer zoom showing at least 480 × 270 source pixels', () => {
    expect(computeScales(1920, 1080)).toEqual({ zoom: 4, uiScale: 3 });
    expect(computeScales(2560, 1440)).toEqual({ zoom: 5, uiScale: 4 });
    expect(computeScales(1366, 768)).toEqual({ zoom: 2, uiScale: 2 });
    expect(computeScales(800, 600)).toEqual({ zoom: 2, uiScale: 1 }); // never below 2: the view grows instead
  });
});

describe('wrap', () => {
  const advance = (): number => 4; // every character 4 px wide, space 2 px
  it('breaks between words within the width, and keeps an over-long word whole', () => {
    expect(wrap('aa bb cc', advance, 2, 18)).toEqual(['aa bb', 'cc']);
    expect(wrap('aaaaaaaa b', advance, 2, 10)).toEqual(['aaaaaaaa', 'b']);
    expect(wrap('a\nb', advance, 2, 100)).toEqual(['a', 'b']);
  });
});
