// Crops, crop items, tools/materials and the workbench of the Asset Pack, identified visually on
// 2026-11-30 (see docs/assets/asset-inventory.md §5.3). Plants and items sheets share the same row order.
import type { AssetDeclaration, Region, Point } from './types.ts';

const TILE = 16;

/** Row of each crop in "Farming Plants.png" (stages in columns) and "Farming Plants items.png". */
export const CROP_ROWS = [
  { crop: 'corn', row: 1, stages: 5 }, // last two stages are two tiles tall (tops on row 0)
  { crop: 'carrot', row: 2, stages: 4 },
  { crop: 'cauliflower', row: 3, stages: 4 },
  { crop: 'tomato', row: 4, stages: 4 },
  { crop: 'eggplant', row: 5, stages: 4 },
  { crop: 'blue-flower', row: 6, stages: 4 },
  { crop: 'lettuce', row: 7, stages: 4 },
  { crop: 'wheat', row: 8, stages: 4 },
  { crop: 'pumpkin', row: 9, stages: 4 },
  { crop: 'parsnip', row: 10, stages: 4 },
  { crop: 'rose', row: 11, stages: 4 },
  { crop: 'beetroot', row: 12, stages: 4 },
  { crop: 'starfruit', row: 13, stages: 4 },
  { crop: 'cucumber', row: 14, stages: 4 },
] as const;

type Sprite = Region & { readonly pivot: Point };

function cropStages(): Record<string, Sprite> {
  const sprites: Record<string, Sprite> = {};
  for (const { crop, row, stages } of CROP_ROWS) {
    for (let stage = 0; stage < stages; stage++) {
      // Corn stages 3 and 4 start one row higher: their top half lies on row 0.
      const tall = crop === 'corn' && stage >= 3;
      const height = tall ? 2 * TILE : TILE;
      sprites[`${crop}.stage${stage}`] = {
        x: stage * TILE,
        y: row * TILE - (tall ? TILE : 0),
        width: TILE,
        height,
        pivot: { x: TILE / 2, y: height }, // bottom centre: planted on the tile below it
      };
    }
  }
  return sprites;
}

function cropItems(): Record<string, Sprite> {
  const sprites: Record<string, Sprite> = {};
  for (const { crop, row } of CROP_ROWS) {
    sprites[`${crop}.seeds`] = { x: 0, y: row * TILE, width: TILE, height: TILE, pivot: { x: 0, y: 0 } };
    sprites[crop] = { x: TILE, y: row * TILE, width: TILE, height: TILE, pivot: { x: 0, y: 0 } };
  }
  return sprites;
}

/** "tools and meterials.png", 4 x 3 icons. No pickaxe icon exists in the pack (gap, see inventory). */
const MATERIAL_ICONS = [
  'watering-can',
  'axe',
  'hoe',
  'leaves',
  'branch',
  'leafy-branch',
  'log',
  'stick',
  'plank',
  'stone',
  'stone-slab',
  'pebble',
] as const;

function materialIcons(): Record<string, Sprite> {
  return Object.fromEntries(
    MATERIAL_ICONS.map((name, i) => [
      name,
      { x: (i % 4) * TILE, y: Math.floor(i / 4) * TILE, width: TILE, height: TILE, pivot: { x: 0, y: 0 } },
    ]),
  );
}

/**
 * The pickaxe the pack lacks as an item (lot 3.3; only the character's mining animation holds one), redrawn on
 * 2026-12-02 after the owner found the first one weak: a crescent head with two points curving toward the
 * hand, set across the handle at its middle, as the pack draws it in the mining animation. It is shaded like
 * the pack's axe and hoe: a mid-grey contour on the edges facing the light (top, left), a light band just
 * inside it, dark grey on the side of the handle and on the right. Every pixel is the project's (overlay.ts),
 * the handle redrawn one pixel up on the hoe's own pattern (light, middle, dark, dark foot); only colours are
 * sampled, all of them on the hoe icon.
 */
const PICKAXE_OVERLAY = {
  // Outline, metal (contour, light, dark, body), wood (light, middle, dark): sampled on the hoe icon.
  palette: {
    A: { x: 7, y: 0 },
    B: { x: 7, y: 1 },
    C: { x: 7, y: 2 },
    D: { x: 7, y: 3 },
    E: { x: 10, y: 4 },
    F: { x: 10, y: 5 },
    G: { x: 10, y: 6 },
    H: { x: 11, y: 6 },
  },
  rows: [
    '.......AAA......',
    '......ABBBAA....',
    '.....ABDCCBBA...',
    '......AADCCCBA..',
    '........ADCECBA.',
    '........AFGDEDA.',
    '.......AFGHDEEBA',
    '......AFGHAABCDA',
    '.....AFGHA..ABDA',
    '....AFGHA...ADA.',
    '...AFGHA.....A..',
    '..AFGHA.........',
    '.AFGHA..........',
    '.AHHA...........',
    '..AA............',
    '................',
  ],
};

export const FARMING_DECLARATIONS: readonly AssetDeclaration[] = [
  {
    kind: 'sprites',
    id: 'icons.tools',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Items/tools and meterials.png' },
    sprites: {
      pickaxe: { x: 2 * TILE, y: 0, width: TILE, height: TILE, pivot: { x: 0, y: 0 }, overlay: PICKAXE_OVERLAY },
    },
  },
  {
    kind: 'sprites',
    id: 'crops',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Farming Plants.png' },
    sprites: cropStages(),
  },
  {
    kind: 'sprites',
    id: 'icons.crops',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Items/Farming Plants items.png' },
    sprites: cropItems(),
  },
  {
    kind: 'sprites',
    id: 'icons.materials',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Items/tools and meterials.png' },
    sprites: materialIcons(),
  },
  {
    kind: 'sprites',
    id: 'icons.fruits',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Items/fruit and berries items.png' },
    // The fruit of the trees (lot 4.10): the first row holds the apple, orange, pear and peach, 16 px each.
    sprites: {
      apple: { x: 0, y: 0, width: TILE, height: TILE, pivot: { x: 0, y: 0 } },
      pear: { x: 2 * TILE, y: 0, width: TILE, height: TILE, pivot: { x: 0, y: 0 } },
    },
  },
  {
    kind: 'sprites',
    id: 'stations',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/work station.png' },
    // Measured: opaque pixels span x 1-30 and y 10-29; pivot at the bottom centre of the base.
    sprites: { workbench: { x: 0, y: 0, width: 32, height: 32, pivot: { x: 16, y: 30 } } },
  },
];
