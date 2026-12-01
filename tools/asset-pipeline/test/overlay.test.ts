import { createImage } from '@cozy/image-io';
import { describe, expect, it } from 'vitest';
import { applyOverlay, overlayProblems } from '../src/overlay.ts';

/** A 3 × 2 sprite: red, green, blue on the first row, white on the second. */
function sprite() {
  const image = createImage(3, 2);
  image.data.set([
    255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
  ]);
  return image;
}
const px = (image: ReturnType<typeof createImage>, x: number, y: number) => [
  ...image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4),
];

describe('overlay', () => {
  it('paints sampled colours, clears with "." and keeps with " "', () => {
    const out = applyOverlay(sprite(), { palette: { R: { x: 0, y: 0 }, B: { x: 2, y: 0 } }, rows: ['B.R', ' R '] });
    expect([px(out, 0, 0), px(out, 1, 0), px(out, 2, 0)]).toEqual([
      [0, 0, 255, 255],
      [0, 0, 0, 0],
      [255, 0, 0, 255],
    ]);
    expect([px(out, 0, 1), px(out, 1, 1)]).toEqual([
      [255, 255, 255, 255],
      [255, 0, 0, 255],
    ]);
  });

  it('samples the colours before painting: a painted pixel does not change the palette', () => {
    const out = applyOverlay(sprite(), { palette: { R: { x: 0, y: 0 }, G: { x: 1, y: 0 } }, rows: ['GR ', '   '] });
    expect([px(out, 0, 0), px(out, 1, 0)]).toEqual([
      [0, 255, 0, 255],
      [255, 0, 0, 255],
    ]);
  });

  it('reports rows of the wrong width, unknown letters and samples outside the sprite', () => {
    expect(overlayProblems({ palette: { R: { x: 0, y: 0 } }, rows: ['R.', 'RRR', 'RRR'] }, 3, 2)).toEqual([
      'overlay has 3 rows for a sprite 2 high',
      'overlay row 0 is 2 pixels wide, not 3',
    ]);
    expect(overlayProblems({ palette: { R: { x: 5, y: 0 } }, rows: ['RXR'] }, 3, 2)).toEqual([
      'overlay row 0: "X" is not in the palette',
      'palette "R" samples outside the sprite',
    ]);
  });
});
