// v0 asset manifest: what the rendering spike (lot 1.2) needs. Facts behind each value are
// recorded in docs/assets/asset-inventory.md (grids, pivots, timings read from Aseprite sources).
import type { AssetDeclaration, GridAnimation } from './types.ts';
import { FARMING_DECLARATIONS } from './farming.ts';
import { FONT_DECLARATIONS } from './fonts.ts';

const CHARACTER_FRAME_MS = 100; // Aseprite source: 100 ms per frame
const WATER_FRAME_MS = 500; // Aseprite source: 4 frames x 500 ms

/** Row blocks of the character source, each holding the four directions in this order. */
const CHARACTER_ACTIONS = [
  { action: 'idle', firstRow: 0, loop: true },
  { action: 'walk', firstRow: 4, loop: true },
  { action: 'run', firstRow: 8, loop: true },
  { action: 'till', firstRow: 12, loop: false },
  { action: 'chop', firstRow: 16, loop: false },
  { action: 'water', firstRow: 20, loop: false },
  { action: 'mine', firstRow: 24, loop: false }, // only in the Aseprite source, not in the exported PNG
] as const;

/** Verified visually: front, back, then the profile facing right and its exact mirror facing left. */
export const CHARACTER_DIRECTIONS = ['down', 'up', 'right', 'left'] as const;

function characterAnimations(): Record<string, GridAnimation> {
  const animations: Record<string, GridAnimation> = {};
  for (const { action, firstRow, loop } of CHARACTER_ACTIONS) {
    CHARACTER_DIRECTIONS.forEach((direction, offset) => {
      animations[`${action}.${direction}`] = { row: firstRow + offset, frames: 8, frameMs: CHARACTER_FRAME_MS, loop };
    });
  }
  return animations;
}

export const ASSET_DECLARATIONS: readonly AssetDeclaration[] = [
  {
    kind: 'sheet',
    id: 'character.player',
    pack: 'sprout-lands.asset-pack',
    image: {
      kind: 'aseprite',
      file: 'Characters/Charakter Spritesheet and animations.aseprite',
      layer: 'Layer 1',
      frame: 0,
      crop: { x: 0, y: 0, width: 384, height: 1344 }, // the ninth column only holds layer labels
    },
    cell: { width: 48, height: 48 },
    pivot: { x: 24, y: 32 },
    animations: characterAnimations(),
  },
  {
    kind: 'sheet',
    id: 'terrain.water',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Tilesets/ground tiles/water frames/Water.png' },
    cell: { width: 16, height: 16 },
    pivot: { x: 0, y: 0 },
    animations: { flow: { row: 0, frames: 4, frameMs: WATER_FRAME_MS, loop: true } },
  },
  {
    kind: 'tileset',
    id: 'terrain.soil',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Tilesets/ground tiles/New tiles/Soil_Ground_Tiles.png' },
    tileSize: 16,
    autotile: 'sprout-lands-blob-11x7',
  },
  {
    kind: 'tileset',
    id: 'terrain.grass',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Tilesets/ground tiles/New tiles/Grass_Tile_Layers.png' },
    tileSize: 16,
    autotile: 'sprout-lands-blob-11x7',
  },
  {
    kind: 'tileset',
    id: 'terrain.grass-dark',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Tilesets/ground tiles/New tiles/Darker_Grass_Tile_Layers.png' },
    tileSize: 16,
    autotile: 'sprout-lands-blob-11x7',
  },
  {
    kind: 'sheet',
    id: 'nature.tree',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Tree animations/tree_sprites.png' },
    cell: { width: 48, height: 48 },
    pivot: { x: 24, y: 43 }, // measured: lowest opaque trunk row is 42, trunk spans x 23-24
    animations: { static: { row: 0, frames: 1, frameMs: CHARACTER_FRAME_MS, loop: false } },
  },
  {
    kind: 'sprites',
    id: 'ui.panel',
    pack: 'sprout-lands.ui-pack',
    image: { kind: 'png', file: 'UI Sprites/Other UI sprites/Setting menu.png' },
    // The blank right-hand panel; drawn as a 9-slice (corners and borders fit in 8 px).
    sprites: { blank: { x: 139, y: 12, width: 106, height: 122, pivot: { x: 0, y: 0 } } },
  },
  {
    kind: 'sprites',
    id: 'ui.slot',
    pack: 'sprout-lands.ui-pack',
    image: { kind: 'png', file: 'emojis/emoji style ui/Inventory_Spritesheet.png' },
    // Measured: rounded slots, light tone for idle and darker tone for the selected state.
    sprites: {
      idle: { x: 281, y: 121, width: 30, height: 32, pivot: { x: 0, y: 0 } },
      selected: { x: 329, y: 121, width: 30, height: 32, pivot: { x: 0, y: 0 } },
    },
  },
  {
    kind: 'tileset',
    id: 'items.all',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Items/All items.png' },
    tileSize: 16,
  },
  ...FARMING_DECLARATIONS,
  ...FONT_DECLARATIONS,
];
