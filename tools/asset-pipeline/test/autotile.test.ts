import { describe, expect, it } from 'vitest';
import { createImage, type Rect, type RgbaImage } from '@cozy/image-io';
import { NEIGHBOUR } from '@cozy/shared';
import { blobLookupFromLayout, SPROUT_LANDS_BLOB_LAYOUT, tileSignature } from '../src/autotile.ts';
import { tilesetTiles } from '../src/validate.ts';

const SIZE = 16;
const { columns, rows, masks } = SPROUT_LANDS_BLOB_LAYOUT;

function fill(image: RgbaImage, x0: number, y0: number, x1: number, y1: number): void {
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) image.data.set([90, 160, 70, 255], (y * image.width + x) * 4);
}

/** Paints a tile whose borders are opaque exactly on the edges of `mask` (a central blob plus arms). */
function paintTile(image: RgbaImage, column: number, row: number, mask: number): void {
  const x = column * SIZE;
  const y = row * SIZE;
  fill(image, x + 4, y + 4, x + 12, y + 12);
  if (mask & NEIGHBOUR.north) fill(image, x + 4, y, x + 12, y + 4);
  if (mask & NEIGHBOUR.south) fill(image, x + 4, y + 12, x + 12, y + 16);
  if (mask & NEIGHBOUR.west) fill(image, x, y + 4, x + 4, y + 12);
  if (mask & NEIGHBOUR.east) fill(image, x + 12, y + 4, x + 16, y + 12);
}

/** A synthetic tileset drawn after the layout; `override` replaces the mask painted in some cells. */
function syntheticTileset(override: Record<number, number | null> = {}): {
  image: RgbaImage;
  tiles: (Rect | null)[];
  ids: (string | null)[];
} {
  const image = createImage(columns * SIZE, rows * SIZE);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      const mask = index in override ? override[index] : masks[row]?.[column];
      if (mask !== null && mask !== undefined) paintTile(image, column, row, mask);
    }
  }
  const tiles = tilesetTiles(SIZE, image);
  return { image, tiles, ids: tiles.map((t, i) => (t ? `t#${i}` : null)) };
}

describe('SPROUT_LANDS_BLOB_LAYOUT', () => {
  it('covers each of the 47 canonical masks, the full tile having decorative variants', () => {
    const all = masks.flat().filter((m): m is number => m !== null);
    expect(new Set(all).size).toBe(47);
    expect(all.filter((m) => m === 255)).toHaveLength(13);
  });
});

describe('tileSignature', () => {
  it('reads the edges a tile continues on', () => {
    const { image, tiles } = syntheticTileset();
    // Cell 0 is drawn for mask 28 = east | southEast | south: its east and south edges are opaque.
    expect(tileSignature(image, tiles[0]!) & 85).toBe(NEIGHBOUR.east | NEIGHBOUR.south);
  });
});

describe('blobLookupFromLayout', () => {
  it('indexes every tile of a conforming tileset by mask, variants after the main tile', () => {
    const { image, tiles, ids } = syntheticTileset();
    const lookup = blobLookupFromLayout(SPROUT_LANDS_BLOB_LAYOUT, image, tiles, ids);
    expect(lookup.problems).toEqual([]);
    expect(Object.keys(lookup.tiles)).toHaveLength(47);
    expect(lookup.tiles['255']?.[0]).toBe('t#12'); // main full tile, then the 12 decorative ones
    expect(lookup.tiles['255']).toHaveLength(13);
  });

  it('rejects a tile whose edges contradict the layout', () => {
    const { image, tiles, ids } = syntheticTileset({ 3: 0 }); // cell 3 expects mask 16 (south)
    const lookup = blobLookupFromLayout(SPROUT_LANDS_BLOB_LAYOUT, image, tiles, ids);
    expect(lookup.problems).toEqual([
      'tile 3 has edges 0 but the layout expects 16',
      'no tile is drawn for blob masks 16',
    ]);
  });

  it('rejects tiles outside the layout and grids of another size', () => {
    const extra = syntheticTileset({ 10: 255 }); // cell 10 is unused by the layout
    expect(blobLookupFromLayout(SPROUT_LANDS_BLOB_LAYOUT, extra.image, extra.tiles, extra.ids).problems).toEqual([
      'tile 10 is not part of the blob layout',
    ]);
    const small = createImage(4 * SIZE, 4 * SIZE);
    paintTile(small, 0, 0, 0);
    const tiles = tilesetTiles(SIZE, small);
    expect(
      blobLookupFromLayout(
        SPROUT_LANDS_BLOB_LAYOUT,
        small,
        tiles,
        tiles.map(() => 'x'),
      ).problems,
    ).toEqual(['grid is not 11x7 tiles as the blob layout requires']);
  });
});
