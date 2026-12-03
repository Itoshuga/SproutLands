// Crafted objects of the Asset Pack: the icons of the fence, the stone path, the chest and the sign, as
// items in the bag and the workbench (lot 3.5), and their sprites in the world once placed (lot 3.6): fences
// and stepping stones joined to their neighbours, the chest and its opening, the sign. Regions measured on
// 2026-12-01 (opaque bounds per cell).
import type { AssetDeclaration } from './types.ts';

/** A 16 px icon at a cell of a sheet, pivot at its top left like every item icon. */
const icon = (x: number, y: number) => ({ x, y, width: 16, height: 16, pivot: { x: 0, y: 0 } });

export const OBJECT_DECLARATIONS: readonly AssetDeclaration[] = [
  {
    kind: 'sprites',
    id: 'icons.objects',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Tilesets/Building parts/Chest.png' },
    // The closed chest of the first 48 px cell spans x 16-31, y 18-31.
    sprites: { chest: icon(16, 16) },
  },
  {
    kind: 'sprites',
    id: 'icons.fences',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Tilesets/Building parts/Fences.png' },
    // The middle piece of the bottom row: a post with its rails on both sides.
    sprites: { fence: icon(32, 48) },
  },
  {
    kind: 'sprites',
    id: 'icons.paths',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Tilesets/ground tiles/New tiles/Stone_Ground_Tiles.png' },
    // The single paved tile of the stone ground (column 3, row 3 of its blob layout).
    sprites: { stone: icon(48, 48) },
  },
  {
    kind: 'sprites',
    id: 'icons.signs',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/signs.png' },
    // The blank sign, first of the sheet (the others bear a crop).
    sprites: { blank: icon(0, 0) },
  },
  {
    kind: 'tileset',
    id: 'objects.fences',
    pack: 'sprout-lands.asset-pack',
    // 8 x 4 tiles: the first four columns join a post to its neighbours (measured from the pixels at the
    // edges of each cell: all 16 combinations), the last four are broken pieces.
    image: { kind: 'png', file: 'Tilesets/Building parts/Fences.png' },
    tileSize: 16,
  },
  {
    kind: 'tileset',
    id: 'objects.stone-path',
    pack: 'sprout-lands.asset-pack',
    // A paved path: the stone ground of the new tiles, in the blob layout of the terrain (each tile joined to
    // its 8 neighbours). The stepping stones of Stone_Path.png straddle their tiles: they only work in fixed
    // arrangements, not placed tile by tile.
    image: { kind: 'png', file: 'Tilesets/ground tiles/New tiles/Stone_Ground_Tiles.png' },
    tileSize: 16,
    autotile: 'sprout-lands-blob-11x7',
  },
  {
    kind: 'sprites',
    id: 'objects.crate',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Tilesets/Building parts/Chest.png' },
    // The merchant's crate (lot 6.3): the pack has none, so the project draws it entirely over the closed
    // chest's cell, in the chest's own colours: outline, gold (dark, middle, light), wood (light, middle, dark).
    sprites: {
      crate: {
        x: 16,
        y: 16,
        width: 16,
        height: 16,
        pivot: { x: 8, y: 15 },
        overlay: {
          palette: {
            a: { x: 2, y: 2 },
            b: { x: 2, y: 3 },
            c: { x: 1, y: 4 },
            f: { x: 1, y: 8 },
            e: { x: 5, y: 4 },
            d: { x: 4, y: 4 },
            i: { x: 3, y: 11 },
          },
          rows: [
            '................',
            '.aaaaaaaaaaaaaa.',
            'aeeeeeeeeeeeeeea',
            'adddddddddddddda',
            'aaaaaaaaaaaaaaaa',
            'aieeeeeeeeeeeeia',
            'aidddddbbdddddia',
            'aiddddbcfbddddia',
            'aiiiiibccbiiiiia',
            'aieeeeebbeeeeeia',
            'aiddddddddddddia',
            'aiddddddddddddia',
            'aiiiiiiiiiiiiiia',
            'aieeeeeeeeeeeeia',
            '.aaaaaaaaaaaaaa.',
            '................',
          ],
        },
      },
    },
  },
  {
    kind: 'sheet',
    id: 'objects.chest',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Tilesets/Building parts/Chest.png' },
    cell: { width: 48, height: 48 },
    // The chest stands on the bottom of its cell (opaque rows end at 31), centred.
    pivot: { x: 24, y: 32 },
    // Row 0: closed, squashed (anticipation), lid rising, open, open settled. Timing is a design choice.
    animations: { open: { row: 0, frames: 5, frameMs: 60, loop: false } },
  },
  {
    kind: 'sprites',
    id: 'objects.ground',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Items/item shadow.png' },
    // The shadow of an item lying on the ground (lot 4.9): the pack's 16 px cell, drawn at the same place as
    // the item's icon, whose bottom rests on it (opaque rows 12-15).
    sprites: { shadow: { x: 0, y: 0, width: 16, height: 16, pivot: { x: 8, y: 15 } } },
  },
  {
    kind: 'sprites',
    id: 'objects.signs',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/signs.png' },
    sprites: { blank: { x: 0, y: 0, width: 16, height: 16, pivot: { x: 8, y: 16 } } },
  },
];
