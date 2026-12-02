// Which terrain tile to draw where, independent of any renderer: blob-47 masks computed over the whole
// island (so shores join across modules), resolved to atlas frames by the caller's tileset tables.
import { blobMaskAt } from '../terrain/blob-autotile.ts';
import { type IslandTerrain, TERRAIN_LAYERS, type TerrainLayer } from './terrain.ts';

export interface TerrainTile {
  readonly layer: TerrainLayer;
  readonly x: number;
  readonly y: number;
  readonly frame: string;
}

/** Frames per reduced neighbour mask (decimal string); extra frames are decorative variants. */
export type BlobTable = Readonly<Record<string, readonly string[]>>;

/** Deterministic hash of a tile: the same island always shows the same variants. */
function tileHash(x: number, y: number, salt: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(salt, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Share of full tiles drawn with a decorative variant (tufts, flowers, moss). */
export const VARIANT_SHARE = 0.18;

/**
 * The tiles to draw, bottom layer first, row by row. `modules` ("mx,my") limits the plan to their tiles
 * (around an extension, lot 4.3): their frames still look at the whole island around them.
 */
export function planTerrain(
  terrain: IslandTerrain,
  tables: Readonly<Record<TerrainLayer, BlobTable>>,
  modules?: ReadonlySet<string>,
): TerrainTile[] {
  const tiles: TerrainTile[] = [];
  const all = [...terrain.tiles(modules)].sort((a, b) => a.y - b.y || a.x - b.x);
  TERRAIN_LAYERS.forEach((layer, salt) => {
    const filled = (x: number, y: number): boolean => terrain.has(layer, x, y);
    for (const { x, y } of all) {
      if (!filled(x, y)) continue;
      const frames = tables[layer][String(blobMaskAt(filled, x, y))];
      if (!frames?.length) throw new Error(`no ${layer} tile for the neighbourhood of ${x},${y}`);
      const roll = tileHash(x, y, salt);
      const variants = frames.length - 1;
      const frame =
        variants > 0 && roll < VARIANT_SHARE ? frames[1 + Math.floor((roll / VARIANT_SHARE) * variants)] : frames[0];
      tiles.push({ layer, x, y, frame: frame ?? frames[0] ?? '' });
    }
  });
  return tiles;
}
