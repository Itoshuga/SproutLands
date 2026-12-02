// Furniture and decoration (lot 4.5): beds, a dresser, chairs, tables, lamps, potted plants and rugs of the
// Asset Pack's Basic_Furniture sheet, and the picnic basket. Regions measured on 2026-12-02 (opaque bounds of
// each piece, by connected components): every piece sits in a 16 px cell, the beds in a 16 x 32 one.
//
// Icons: the Early Access sheet of wooden furniture items draws outlined 16 px icons of the same pieces in
// four woods; its third row is the Basic_Furniture wood (same four browns, 90625d to dcb98a). Pieces it has
// no icon for (lamps, pots, rugs, basket) use their own cell, like the other placed objects. Not used here:
// the paintings and the wall clocks (they hang on walls, lot 4.6), the table clock (it stands on furniture),
// the large rugs (24 px wide, no 16 px icon in the pack).
import type { AssetDeclaration } from './types.ts';

const BASIC = 'Tilesets/Building parts/Basic_Furniture.png';
/** A piece standing on the bottom of its 16 px cell, anchored at the middle of its bottom edge. */
const cell = (x: number, y: number) => ({ x, y, width: 16, height: 16, pivot: { x: 8, y: 16 } });
/** A bed: one tile wide, two long, standing on the bottom of its 16 x 32 cell. */
const bed = (x: number, y: number) => ({ x, y, width: 16, height: 32, pivot: { x: 8, y: 32 } });
/** A 16 px icon at a cell of a sheet, pivot at its top left like every item icon. */
const icon = (x: number, y: number) => ({ x, y, width: 16, height: 16, pivot: { x: 0, y: 0 } });
/** The Early Access item row in the Basic_Furniture wood. */
const OAK_ROW = 32;

export const FURNITURE_DECLARATIONS: readonly AssetDeclaration[] = [
  {
    kind: 'sprites',
    id: 'objects.furniture',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: BASIC },
    sprites: {
      // Beds: blanket green, blue, pink; the head to the north (pillow at the top), then to the south.
      'bed-green-north': bed(0, 16),
      'bed-blue-north': bed(16, 16),
      'bed-pink-north': bed(32, 16),
      'bed-green-south': bed(0, 48),
      'bed-blue-south': bed(16, 48),
      'bed-pink-south': bed(32, 48),
      dresser: cell(48, 32),
      // The chair's back on its left: it faces right; then the mirror piece, facing left.
      'chair-right': cell(64, 32),
      'chair-left': cell(80, 32),
      armchair: cell(96, 32),
      stool: cell(112, 32),
      table: cell(48, 48),
      'side-table': cell(64, 48),
      'lamp-green': cell(48, 16),
      'lamp-blue': cell(64, 16),
      'lamp-pink': cell(80, 16),
      'pot-sunflower': cell(48, 0),
      'pot-leafy': cell(64, 0),
      'pot-flower': cell(80, 0),
      // Small rugs, laid flat: 16 x 13 at the bottom of the sheet.
      'rug-green': cell(0, 80),
      'rug-pink': cell(16, 80),
      'rug-blue': cell(32, 80),
    },
  },
  {
    kind: 'sprites',
    id: 'icons.furniture',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: BASIC },
    sprites: {
      'lamp-green': icon(48, 16),
      'lamp-blue': icon(64, 16),
      'lamp-pink': icon(80, 16),
      'pot-sunflower': icon(48, 0),
      'pot-leafy': icon(64, 0),
      'pot-flower': icon(80, 0),
      'rug-green': icon(0, 80),
      'rug-pink': icon(16, 80),
      'rug-blue': icon(32, 80),
    },
  },
  {
    kind: 'sprites',
    id: 'icons.wooden-furniture',
    pack: 'sprout-lands.early-access',
    image: { kind: 'png', file: 'Early Access/Plant update 2/Furniture/new Wooden Furniture items.png' },
    // One row per wood: chest, beds (green, blue, pink), dresser, chair (right, left), armchair, stool, table,
    // side table, crib.
    sprites: {
      'bed-green': icon(16, OAK_ROW),
      'bed-blue': icon(32, OAK_ROW),
      'bed-pink': icon(48, OAK_ROW),
      dresser: icon(64, OAK_ROW),
      chair: icon(80, OAK_ROW),
      armchair: icon(112, OAK_ROW),
      stool: icon(128, OAK_ROW),
      table: icon(144, OAK_ROW),
      'side-table': icon(160, OAK_ROW),
    },
  },
  {
    kind: 'sprites',
    id: 'objects.picnic',
    pack: 'sprout-lands.early-access',
    // Also found as Objects/Piknik basket.png (the same pixels): taken from the Early Access folder, its
    // documented origin.
    image: { kind: 'png', file: 'Early Access/Plant update 2/piknik/Piknik basket.png' },
    sprites: {
      basket: cell(0, 0),
      'basket-icon': icon(0, 0),
    },
  },
];
