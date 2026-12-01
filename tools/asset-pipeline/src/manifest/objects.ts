// Crafted objects of the Asset Pack (lot 3.5): the icons of the fence, the stone path, the chest and the
// sign, as items in the bag and the workbench. Regions measured on 2026-12-01 (opaque bounds per cell).
// Their world sprites (fence and path autotiles, the chest opening, the signs) join with placement, lot 3.6.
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
    image: { kind: 'png', file: 'Tilesets/Building parts/Stone_Path.png' },
    // Two stepping stones of the vertical strip.
    sprites: { stone: icon(0, 16) },
  },
  {
    kind: 'sprites',
    id: 'icons.signs',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/signs.png' },
    // The blank sign, first of the sheet (the others bear a crop).
    sprites: { blank: icon(0, 0) },
  },
];
