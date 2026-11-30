// Engine-independent description of the spike scene: terrain tiles resolved with the blob-47
// autotile, animated water, wandering characters, trees and a slow camera path. Both engines
// render exactly this plan so their measurements are comparable.
import type { AtlasDescription } from '@cozy/asset-pipeline/atlas-format';
import { blobMaskAt } from '@cozy/shared';

export const TILE = 16;
export const WORLD_TILES = { width: 64, height: 40 } as const;
const ISLAND_ORIGIN = { x: 27, y: 15 } as const;

/** Hand-made start module (10 x 10): S sand, g grass on sand, d dark grass on grass. */
const START_MODULE = [
  'SSSSSSSSSS',
  'SggggggSSS',
  'SgggggggSS',
  'SggddggggS',
  'SggddddggS',
  'SgggddgggS',
  'SSgggggggS',
  'SSSggggSSS',
  'SSSSggSSSS',
  'SSSSSSSSSS',
];

const LAYERS = [
  { tileset: 'terrain.soil', has: (c: string) => c === 'S' || c === 'g' || c === 'd' },
  { tileset: 'terrain.grass', has: (c: string) => c === 'g' || c === 'd' },
  { tileset: 'terrain.grass-dark', has: (c: string) => c === 'd' },
] as const;

export interface TilePlacement {
  readonly frame: string;
  readonly x: number;
  readonly y: number;
}

export interface Entity {
  x: number;
  y: number;
  vx: number;
  vy: number;
  animation: string;
}

/** Small deterministic PRNG (mulberry32): identical scenes in both engines and across runs. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cellAt = (x: number, y: number): string => START_MODULE[y - ISLAND_ORIGIN.y]?.[x - ISLAND_ORIGIN.x] ?? ' ';

/** Water under every cell (shore tiles are transparent beyond their rounded edge) and the island layers, bottom to top. */
export function terrainPlan(atlas: AtlasDescription): { water: TilePlacement[]; land: TilePlacement[] } {
  const water: TilePlacement[] = [];
  const land: TilePlacement[] = [];
  const pick = random(7);
  for (let y = 0; y < WORLD_TILES.height; y++) {
    for (let x = 0; x < WORLD_TILES.width; x++) {
      water.push({ frame: 'terrain.water/flow/0', x: x * TILE, y: y * TILE });
    }
  }
  for (const layer of LAYERS) {
    const blob = atlas.tilesets[layer.tileset]?.blob;
    if (!blob) throw new Error(`Atlas lacks the blob lookup of ${layer.tileset}: rebuild it with pnpm assets:build`);
    const filled = (x: number, y: number): boolean => layer.has(cellAt(x, y));
    for (let y = ISLAND_ORIGIN.y; y < ISLAND_ORIGIN.y + START_MODULE.length; y++) {
      for (let x = ISLAND_ORIGIN.x; x < ISLAND_ORIGIN.x + 10; x++) {
        if (!filled(x, y)) continue;
        const variants = blob[String(blobMaskAt(filled, x, y))];
        if (!variants?.length) throw new Error(`No ${layer.tileset} tile for cell ${x},${y}`);
        // Mostly the main tile, sometimes a decorative variant, chosen deterministically.
        const roll = pick();
        const frame = roll < 0.8 ? variants[0] : variants[Math.floor(roll * variants.length)];
        land.push({ frame: frame ?? variants[0] ?? '', x: x * TILE, y: y * TILE });
      }
    }
  }
  return { water, land };
}

export const TREES: readonly { x: number; y: number }[] = [
  { x: 29.5, y: 17.5 },
  { x: 33.5, y: 18.2 },
  { x: 31, y: 20.8 },
  { x: 34.6, y: 21.5 },
].map((t) => ({ x: Math.round(t.x * TILE), y: Math.round(t.y * TILE) })); // snapped to source pixels (ADR 0005)

const DIRECTIONS = ['down', 'up', 'right', 'left'] as const;

export function createEntities(count: number): Entity[] {
  const rand = random(42);
  const centre = { x: (ISLAND_ORIGIN.x + 5) * TILE, y: (ISLAND_ORIGIN.y + 5) * TILE };
  return Array.from({ length: count }, () => {
    const speed = 12 + rand() * 24;
    const angle = rand() * Math.PI * 2;
    return {
      x: centre.x + (rand() - 0.5) * 30 * TILE,
      y: centre.y + (rand() - 0.5) * 18 * TILE,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      animation: '',
    };
  });
}

/** Moves entities, bounces them inside the world and picks the walk animation facing their motion. */
export function stepEntities(entities: Entity[], dtMs: number): void {
  const dt = dtMs / 1000;
  const maxX = WORLD_TILES.width * TILE - 24;
  const maxY = WORLD_TILES.height * TILE - 8;
  for (const e of entities) {
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    if (e.x < 24 || e.x > maxX) e.vx = -e.vx;
    if (e.y < 40 || e.y > maxY) e.vy = -e.vy;
    const direction = Math.abs(e.vx) > Math.abs(e.vy) ? (e.vx > 0 ? 2 : 3) : e.vy > 0 ? 0 : 1;
    e.animation = `character.player/walk.${DIRECTIONS[direction]}`;
  }
}

/** Camera centre at time t: a slow, sub-pixel drift around the island (exercises pixel snapping). */
export function cameraCentre(tMs: number): { x: number; y: number } {
  const t = tMs / 1000;
  return {
    x: (ISLAND_ORIGIN.x + 5) * TILE + Math.sin(t * 0.21) * 40,
    y: (ISLAND_ORIGIN.y + 5) * TILE + Math.cos(t * 0.17) * 24,
  };
}

export function readParams(): {
  zoom: number;
  entities: number;
  ui: 'none' | 'dom' | 'canvas';
  uiScale: number;
  /** Render the world at source-pixel resolution, then upscale the canvas by `zoom` (fill rate ÷ zoom²). */
  lowRes: boolean;
} {
  const params = new URLSearchParams(location.search);
  const ui = params.get('ui');
  return {
    ui: ui === 'dom' || ui === 'canvas' ? ui : 'none',
    uiScale: Math.max(1, Math.round(Number(params.get('uiScale') ?? 3))),
    zoom: Math.max(1, Math.round(Number(params.get('zoom') ?? 4))),
    entities: Math.max(0, Math.round(Number(params.get('entities') ?? 100))),
    lowRes: params.get('lowres') === '1',
  };
}
