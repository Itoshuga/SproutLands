// The wooden house (lot 4.6), composed in place from the Asset Pack's building parts: the walls tileset (a
// frame of walls round a floor seen from above, the front wall's face along the bottom), the roof tileset,
// laid over the walls two rows higher (the walls' height), and the door that opens in the front wall.
// Regions measured on 2026-12-02 (opaque bounds of each 16 px cell): the side walls are 5 px thick, on the
// inner edge of the outer cells, and the roof's edges match them. The window of the walls tileset is a hole
// in the front wall: the floor laid under it shows through, as a lit window. Pivots at the top left: the
// client lays the parts on the tile grid. Not used: the cross-shaped roof pieces (a roof turning a corner)
// and the second chimney (a whole cell, drawn over a ridge of another style).
import type { AssetDeclaration } from './types.ts';

const BUILDING = 'Tilesets/Building parts';
/** A 16 px cell of a tileset, by column and row. */
const cell = (column: number, row: number) => ({
  x: column * 16,
  y: row * 16,
  width: 16,
  height: 16,
  pivot: { x: 0, y: 0 },
});
const EDGES = [
  ['left', 0],
  ['', 1],
  ['right', 2],
] as const;
/** The three cells of a row of a 3-wide piece: "<row>-left", "<row>", "<row>-right". */
const row = (name: string, y: number) =>
  Object.fromEntries(EDGES.map(([edge, x]) => [edge ? `${name}-${edge}` : name, cell(x, y)]));

export const HOUSE_DECLARATIONS: readonly AssetDeclaration[] = [
  {
    kind: 'sprites',
    id: 'buildings.house-walls',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: `${BUILDING}/Wooden_House_Walls_Tilset.png` },
    // The back wall (its frame and its inner face), the side walls round the floor, the front wall's face.
    sprites: {
      ...row('top', 0),
      left: cell(0, 1),
      floor: cell(1, 1),
      right: cell(2, 1),
      ...row('bottom', 2),
      window: cell(3, 2),
    },
  },
  {
    kind: 'sprites',
    id: 'buildings.house-roof',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: `${BUILDING}/Wooden_House_Roof_Tilset.png` },
    sprites: {
      // Top edge, shingles above the ridge, the ridge, shingles below it, bottom edge (the eaves).
      ...row('top', 0),
      ...row('upper', 1),
      ...row('ridge', 2),
      ...row('lower', 3),
      ...row('bottom', 4),
      // Plain shingles in four arrangements, for variety (the same edges join them).
      'upper-1': cell(3, 2),
      'upper-2': cell(4, 2),
      'upper-3': cell(5, 2),
      'upper-4': cell(6, 2),
      'lower-1': cell(3, 4),
      'lower-2': cell(4, 4),
      'lower-3': cell(5, 4),
      'lower-4': cell(6, 4),
      // The chimney alone (opaque x 99-108, y 0-8), stood on the ridge.
      chimney: { x: 99, y: 0, width: 10, height: 9, pivot: { x: 0, y: 0 } },
    },
  },
  {
    kind: 'sheet',
    id: 'buildings.house-door',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: `${BUILDING}/door animation sprites.png` },
    cell: { width: 16, height: 16 },
    pivot: { x: 0, y: 0 },
    // Row 0: the door of a front wall, from open (a doorway) to closed. Played forward it closes, back it
    // opens. Row 1 (a double door) is not used. Timing is a design choice.
    animations: { close: { row: 0, frames: 6, frameMs: 50, loop: false } },
  },
  {
    kind: 'sprites',
    id: 'icons.house',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: `${BUILDING}/door animation sprites.png` },
    // No house icon in the pack: its closed door in the front wall, the last frame of row 0.
    sprites: { house: cell(5, 0) },
  },
];
