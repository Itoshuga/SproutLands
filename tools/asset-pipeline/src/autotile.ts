// Blob-47 autotiling for tilesets that follow a known layout. The layout table says which reduced
// neighbour mask each grid cell is drawn for; the pixels of every tileset are cross-checked against
// it so that a tileset with another arrangement fails the build instead of rendering wrong shores.
import type { Rect, RgbaImage } from '@cozy/image-io';
import { BLOB_MASKS, NEIGHBOUR, reduceBlobMask } from '@cozy/shared';

const EDGES = NEIGHBOUR.north | NEIGHBOUR.east | NEIGHBOUR.south | NEIGHBOUR.west;

/**
 * Layout of the Sprout Lands "New tiles" terrain tilesets: 11 x 7 cells, row-major, null = unused.
 * Read from the borders of Grass_Tile_Layers.png and Darker_Grass_Tile_Layers.png, which yield the
 * same table (2026-11-30). Rows 5-6 hold decorative variants of the full tile (mask 255).
 */
export const SPROUT_LANDS_BLOB_LAYOUT = {
  columns: 11,
  rows: 7,
  masks: [
    [28, 124, 112, 16, 20, 116, 92, 80, 84, 221, null],
    [31, 255, 241, 17, 23, 247, 223, 209, 215, 119, null],
    [7, 199, 193, 1, 29, 253, 127, 113, 125, 93, 117],
    [4, 68, 64, 0, 5, 197, 71, 65, 69, 87, 213],
    [null, null, null, null, 21, 245, 95, 81, 85, null, null],
    [255, 255, 255, 255, 255, 255, null, null, null, null, null],
    [255, 255, 255, 255, 255, 255, null, null, null, null, null],
  ] as readonly (readonly (number | null)[])[],
} as const;

export type BlobLayout = typeof SPROUT_LANDS_BLOB_LAYOUT;

/** Reduced neighbour mask suggested by the opacity of a tile's borders. Edges are reliable; corners are not
 * (foam or outlines may cover the corner pixel of a concave corner), so only edges are cross-checked. */
export function tileSignature(image: RgbaImage, tile: Rect): number {
  const opaque = (x: number, y: number): boolean =>
    (image.data[((tile.y + y) * image.width + tile.x + x) * 4 + 3] ?? 0) > 0;
  const last = tile.width - 1;
  const middle = Math.floor(tile.width / 2);
  // An edge continues when most of its central pixels are opaque (rounded outlines never reach them).
  const edge = (pixel: (i: number) => boolean): boolean =>
    [middle - 2, middle - 1, middle, middle + 1].filter((i) => pixel(i)).length >= 3;

  let mask = 0;
  if (edge((i) => opaque(i, 0))) mask |= NEIGHBOUR.north;
  if (edge((i) => opaque(last, i))) mask |= NEIGHBOUR.east;
  if (edge((i) => opaque(i, last))) mask |= NEIGHBOUR.south;
  if (edge((i) => opaque(0, i))) mask |= NEIGHBOUR.west;
  if (opaque(last, 0)) mask |= NEIGHBOUR.northEast;
  if (opaque(last, last)) mask |= NEIGHBOUR.southEast;
  if (opaque(0, last)) mask |= NEIGHBOUR.southWest;
  if (opaque(0, 0)) mask |= NEIGHBOUR.northWest;
  return reduceBlobMask(mask);
}

export interface BlobLookup {
  /** Frame ids per canonical mask, in tileset order: the first is the main tile, the others are variants. */
  readonly tiles: Readonly<Record<string, readonly string[]>>;
  readonly problems: readonly string[];
}

/** Applies a layout to a tileset grid and cross-checks every visible tile against it. */
export function blobLookupFromLayout(
  layout: BlobLayout,
  image: RgbaImage,
  tiles: readonly (Rect | null)[],
  frameIds: readonly (string | null)[],
): BlobLookup {
  const problems: string[] = [];
  const columns = image.width / (tiles.find((t) => t)?.width ?? 1);
  if (columns !== layout.columns || tiles.length !== layout.columns * layout.rows) {
    return { tiles: {}, problems: [`grid is not ${layout.columns}x${layout.rows} tiles as the blob layout requires`] };
  }
  const byMask = new Map<number, string[]>();
  tiles.forEach((tile, index) => {
    const mask = layout.masks[Math.floor(index / layout.columns)]?.[index % layout.columns] ?? null;
    const id = frameIds[index];
    if (!tile || !id) return;
    if (mask === null) {
      problems.push(`tile ${index} is not part of the blob layout`);
      return;
    }
    const detectedEdges = tileSignature(image, tile) & EDGES;
    if (detectedEdges !== (mask & EDGES)) {
      problems.push(`tile ${index} has edges ${detectedEdges} but the layout expects ${mask & EDGES}`);
      return;
    }
    byMask.set(mask, [...(byMask.get(mask) ?? []), id]);
  });
  const missing = BLOB_MASKS.filter((m) => !byMask.has(m));
  if (missing.length > 0) problems.push(`no tile is drawn for blob masks ${missing.join(', ')}`);
  return {
    tiles: Object.fromEntries(BLOB_MASKS.filter((m) => byMask.has(m)).map((m) => [String(m), byMask.get(m) ?? []])),
    problems,
  };
}
