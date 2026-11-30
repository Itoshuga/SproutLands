import { describe, expect, it } from 'vitest';
import { BLOB_MASKS, blobMaskAt, NEIGHBOUR, reduceBlobMask } from '../src/terrain/blob-autotile.ts';

const { north, northEast, east, southEast, south, southWest, west, northWest } = NEIGHBOUR;
const ALL = 255;

describe('reduceBlobMask', () => {
  it('yields exactly the 47 canonical tiles', () => {
    expect(BLOB_MASKS).toHaveLength(47);
    expect(BLOB_MASKS[0]).toBe(0);
    expect(BLOB_MASKS.at(-1)).toBe(ALL);
  });

  it('is idempotent', () => {
    for (let mask = 0; mask < 256; mask++) expect(reduceBlobMask(reduceBlobMask(mask))).toBe(reduceBlobMask(mask));
  });

  it('keeps a corner only when both adjacent edges are filled', () => {
    expect(reduceBlobMask(northEast)).toBe(0);
    expect(reduceBlobMask(north | northEast)).toBe(north);
    expect(reduceBlobMask(north | east | northEast)).toBe(north | east | northEast);
    expect(reduceBlobMask(ALL & ~southWest)).toBe(ALL & ~southWest); // single inner corner
    expect(reduceBlobMask(ALL & ~south)).toBe(north | northEast | east | west | northWest); // south edge cuts two corners
  });
});

describe('blobMaskAt', () => {
  // 3x3 square of terrain at (1..3, 1..3) inside a 5x5 grid.
  const filled = (x: number, y: number): boolean => x >= 1 && x <= 3 && y >= 1 && y <= 3;

  it('reads every neighbour of an interior cell', () => {
    expect(blobMaskAt(filled, 2, 2)).toBe(ALL);
  });

  it('describes edges and corners of the square', () => {
    expect(blobMaskAt(filled, 2, 1)).toBe(east | southEast | south | southWest | west); // top edge
    expect(blobMaskAt(filled, 1, 1)).toBe(east | southEast | south); // top-left corner
    expect(blobMaskAt(filled, 3, 3)).toBe(north | west | northWest); // bottom-right corner
  });

  it('treats an isolated cell as mask 0', () => {
    expect(blobMaskAt((x, y) => x === 0 && y === 0, 0, 0)).toBe(0);
  });
});
