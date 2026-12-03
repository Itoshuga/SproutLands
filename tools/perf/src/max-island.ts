// Island of the largest planned size, used as the load of the server budgets (checkpoint, wake).
// Hypothesis H-09 (decision log): extension radius R = 3, i.e. 7 × 7 = 49 modules of 10 × 10 tiles, and a
// heavily built island. The figures are deliberately pessimistic; revisit them when phase 4 sets R.
// The document follows the shape of data-model §3. Deterministic: the same seed gives the same document.
import {
  type CropThing,
  decodeLayer,
  type ObjectThing,
  encodeLayer,
  footprintTiles,
  type GroundDrop,
  houseDoorstep,
  INVENTORY_SLOTS,
  ISLAND_SCHEMA_VERSION,
  type IslandDocument,
  type IslandModule,
  IslandTerrain,
  MODULE_SIZE,
  moduleKey,
  parseModuleKey,
  type PlacedThing,
  type PlacementCatalog,
  RECENT_REQUESTS,
  type SoilTile,
  TERRAIN_LAYERS,
  type TerrainLayer,
  TILE,
} from '@cozy/shared';

export const MAX_ISLAND = {
  radius: 3,
  modules: 49,
  terrainLayers: ['ground', 'grass', 'darkGrass', 'tilled', 'path'],
  crops: 1_500, // about 30 % of the 4,900 tiles
  objects: 600,
  chests: 40,
  stacksPerChest: 30,
  resources: 300,
  characters: 8,
  /**
   * Things lying on the ground (lot 4.9): as many as an island holds one by one (MAX_GROUND_DROPS), half of
   * them about the arrival, where the camera starts, as if a forest had been felled there and left.
   */
  drops: 400,
} as const;

/** What the realistic island is built with: runs of fences and paths, signs, chests a third full of logs, a
 * furnished house (lot 4.8) and furniture about the island. */
export const PERF_PLACEABLES = {
  fence: 'object.fence',
  path: 'object.path.stone',
  sign: 'object.sign',
  chest: 'object.chest',
  item: 'item.log',
  ground: ['item.log', 'item.stick', 'item.stone'],
  house: 'object.house',
  furniture: [
    'object.chair.left',
    'object.chair.right',
    'object.table',
    'object.table.side',
    'object.stool',
    'object.armchair',
    'object.lamp.blue',
    'object.lamp.pink',
    'object.pot.sunflower',
    'object.pot.flower',
    'object.basket',
    'object.rug.green',
    'object.rug.pink',
  ],
} as const;

/** The furniture of the house, from its anchor (the front left corner): a bed, a dresser on a rug's side, a
 * table and its chair, a lamp, a plant and an armchair; the way from the door kept clear. */
const HOUSE_FURNITURE: readonly (readonly [string, number, number])[] = [
  ['object.bed.green.south', 0, -2],
  ['object.dresser', 1, -3],
  ['object.rug.blue', 1, -2],
  ['object.table', 3, -3],
  ['object.chair.left', 4, -3],
  ['object.lamp.green', 4, -1],
  ['object.pot.leafy', 0, -1],
  ['object.armchair', 3, -1],
];
/** Furniture set about the island, outside the house. */
const FURNITURE_OUTSIDE = 41;

/** Small deterministic generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const id = (next: () => number): string =>
  Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(next() * 16)]).join('');

export function maxIslandDocument(seed = 1): Record<string, unknown> {
  const next = random(seed);
  const pick = <T>(values: readonly T[]): T => values[Math.floor(next() * values.length)] as T;
  const tile = (): { x: number; y: number } => ({ x: Math.floor(next() * 70) - 30, y: Math.floor(next() * 70) - 30 });
  const modules: Record<string, unknown> = {};
  for (let my = -MAX_ISLAND.radius; my <= MAX_ISLAND.radius; my++) {
    for (let mx = -MAX_ISLAND.radius; mx <= MAX_ISLAND.radius; mx++) {
      // 100 cells of one byte each, base64-encoded: the worst case of the planned RLE encoding (no run).
      const layer = (): string => Array.from({ length: 136 }, () => pick([...BASE64])).join('');
      modules[`${mx},${my}`] = {
        templateId: `module.template.${Math.floor(next() * 12)}`,
        terrain: Object.fromEntries(MAX_ISLAND.terrainLayers.map((name) => [name, layer()])),
      };
    }
  }
  const items = ['item.wood', 'item.stone', 'item.carrot', 'item.wheat', 'item.pumpkin', 'item.fiber', 'item.coal'];
  const objects = Array.from({ length: MAX_ISLAND.objects }, (_, i) => {
    const isChest = i < MAX_ISLAND.chests;
    return {
      id: id(next),
      def: isChest
        ? 'storage.chest.oak'
        : pick(['deco.fence', 'deco.lamp', 'deco.bench', 'station.workbench', 'deco.flowerpot']),
      ...tile(),
      placedBy: id(next),
      ownership: { kind: isChest ? 'shared' : 'island' },
      ...(isChest
        ? {
            inventory: Array.from({ length: MAX_ISLAND.stacksPerChest }, () => ({
              item: pick(items),
              qty: 1 + Math.floor(next() * 99),
            })),
          }
        : {}),
    };
  });
  const crops = Array.from({ length: MAX_ISLAND.crops }, () => ({
    ...tile(),
    def: pick(['crop.carrot', 'crop.cauliflower', 'crop.wheat', 'crop.pumpkin']),
    plantedBy: id(next),
    progressMs: Math.floor(next() * 3_600_000),
    progressUpdatedAt: '2026-11-30T10:00:00.000Z',
    wateredUntil: '2026-11-30T14:00:00.000Z',
  }));
  const resources = Array.from({ length: MAX_ISLAND.resources }, () => ({
    ...tile(),
    def: pick(['resource.tree.oak', 'resource.rock', 'resource.bush']),
    hp: 1 + Math.floor(next() * 3),
    respawnAt: null,
  }));
  // Things on the ground (lot 4.9), as many as an island lays one by one, each with its feller.
  const drops = Array.from({ length: MAX_ISLAND.drops }, () => ({
    id: id(next),
    item: pick(items),
    qty: 1 + Math.floor(next() * 99),
    x: Math.floor(next() * 1120) - 480,
    y: Math.floor(next() * 1120) - 480,
    readyAt: 1_796_000_000_000 + Math.floor(next() * 1_000_000),
    by: id(next),
  }));
  return {
    schemaVersion: ISLAND_SCHEMA_VERSION,
    contentVersion: '0.1.0',
    spawn: { x: 4, y: 6 },
    dock: { x: 9, y: 5, facing: 'east' },
    modules,
    objects,
    crops,
    resources,
    drops,
  };
}

/**
 * A full character document (@cozy/shared inventory.ts): every slot holds a stack, and the recent requests
 * are all remembered, as in the largest document a character can have.
 */
export function fullInventory(seed: number): Record<string, unknown> {
  const next = random(seed);
  return {
    v: 3,
    slots: Array.from({ length: INVENTORY_SLOTS }, (_, i) => ({
      item: `item.slot${i}`,
      qty: 1 + Math.floor(next() * 99),
    })),
    recent: Array.from({ length: RECENT_REQUESTS }, () => ({ id: id(next).slice(0, 36), outcome: 'gathered' })),

    // Experience in a handful of skills, and every item of the content found (phase 5).
    progress: {
      xp: Object.fromEntries(['farming', 'foraging', 'mining', 'crafting'].map((s) => [`skill.${s}`, 99_999])),
      found: Array.from({ length: 120 }, (_, i) => `item.found${i}`),
    },
  };
}

/**
 * The same hypothesis (H-09) in the island document format the game actually serves (lot 2.3, schema v3
 * since lot 3.4): 7 × 7 modules of land (4,900 tiles, three terrain layers), MAX_ISLAND.resources trees,
 * bushes, rocks and flowers, fields of tilled soil bearing MAX_ISLAND.crops crops (half of them watered, at
 * every stage), and lilies around it. A valid document: the real room loads it and the real client draws
 * it, with its placed objects, chests, house and furniture (phase 4) and what lies on its ground (lot 4.9).
 */
export function maxIslandV1(
  catalog: PlacementCatalog,
  defs: readonly string[],
  seed = 1,
  cropDefs: readonly string[] = [],
  /** The placeable objects of the content, by kind: runs of fences, paths, signs and chests. */
  placeables: {
    fence?: string;
    path?: string;
    sign?: string;
    chest?: string;
    item?: string;
    /** Items lying on the ground (lot 4.9). */
    ground?: readonly string[];
    house?: string;
    furniture?: readonly string[];
  } = {},
): IslandDocument {
  const next = random(seed);
  const span = (2 * MAX_ISLAND.radius + 1) * MODULE_SIZE;
  const min = -MAX_ISLAND.radius * MODULE_SIZE;
  const max = min + span - 1;
  // Grass inside a one-tile sandy shore; dark grass patches inside the grass, with a one-tile margin.
  const patches = Array.from({ length: 24 }, () => ({
    x: min + 4 + Math.floor(next() * (span - 8)),
    y: min + 4 + Math.floor(next() * (span - 8)),
    r: 1.5 + next() * 2.5,
  }));
  const layerAt = (layer: TerrainLayer, x: number, y: number): boolean => {
    if (layer === 'ground') return true;
    const inner = layer === 'grass' ? 1 : 2;
    if (x < min + inner || x > max - inner || y < min + inner || y > max - inner) return false;
    if (layer === 'grass') return true;
    return patches.some((p) => (x - p.x) ** 2 + (y - p.y) ** 2 <= p.r * p.r);
  };
  const modules: Record<string, IslandModule> = {};
  for (let my = -MAX_ISLAND.radius; my <= MAX_ISLAND.radius; my++) {
    for (let mx = -MAX_ISLAND.radius; mx <= MAX_ISLAND.radius; mx++) {
      const terrain = Object.fromEntries(
        TERRAIN_LAYERS.map((layer) => {
          const cells = Array.from({ length: MODULE_SIZE * MODULE_SIZE }, (_, i) =>
            layerAt(layer, mx * MODULE_SIZE + (i % MODULE_SIZE), my * MODULE_SIZE + Math.floor(i / MODULE_SIZE)),
          );
          return [layer, encodeLayer(cells)];
        }),
      ) as Record<TerrainLayer, string>;
      modules[moduleKey(mx, my)] = { templateId: mx === 0 && my === 0 ? 'module.start' : 'module.perf', terrain };
    }
  }
  // Dark grass must have grass on all 8 sides: drop the patch cells that would break the rule.
  const terrain = new IslandTerrain(modules);
  for (const key of Object.keys(modules)) {
    const at = parseModuleKey(key);
    const module = modules[key];
    if (!at || !module) continue;
    const dark = decodeLayer(module.terrain.darkGrass).map((on, i) => {
      const x = at.mx * MODULE_SIZE + (i % MODULE_SIZE);
      const y = at.my * MODULE_SIZE + Math.floor(i / MODULE_SIZE);
      return on && [-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => terrain.has('grass', x + dx, y + dy)));
    });
    modules[key] = { ...module, terrain: { ...module.terrain, darkGrass: encodeLayer(dark) } };
  }

  const dock = { x: max, y: 4, facing: 'east' as const };
  const spawn = { x: max - 3, y: 4 };
  const occupied = new Set<string>([`${spawn.x},${spawn.y}`, `${dock.x},${dock.y}`]);
  const final = new IslandTerrain(modules);
  // The house (lot 4.8): west of the arrival, its front along the player's way, furnished inside. Its tiles
  // and its doorstep are kept from everything else.
  const objects: ObjectThing[] = [];
  const houseRule = placeables.house ? catalog(placeables.house) : undefined;
  if (placeables.house && houseRule) {
    const house = { x: spawn.x - 6, y: spawn.y - 2 };
    for (const t of footprintTiles(house, houseRule)) occupied.add(`${t.x},${t.y}`);
    const doorstep = houseDoorstep(house, houseRule);
    if (doorstep) occupied.add(`${doorstep.x},${doorstep.y}`);
    objects.push({ id: 'perf-house', def: placeables.house, ...house });
    for (const [def, dx, dy] of HOUSE_FURNITURE)
      objects.push({ id: `perf-h${objects.length}`, def, x: house.x + dx, y: house.y + dy });
  }
  const resources: PlacedThing[] = [];
  let n = 0;
  for (let attempt = 0; resources.length < MAX_ISLAND.resources && attempt < 50_000; attempt++) {
    const def = defs[Math.floor(next() * defs.length)] ?? '';
    const rule = catalog(def);
    if (!rule || rule.on === 'water') continue;
    const thing = { x: min + Math.floor(next() * span), y: min + Math.floor(next() * span) };
    const tiles = footprintTiles(thing, rule);
    if (tiles.some((t) => occupied.has(`${t.x},${t.y}`) || !final.has(rule.on as TerrainLayer, t.x, t.y))) continue;
    for (const t of tiles) occupied.add(`${t.x},${t.y}`);
    resources.push({ id: `perf-r${++n}`, def, ...thing });
  }
  // Fields: rectangles of tilled grass, most tiles sown, half of the fields watered (for a long time: their
  // crops keep growing, and change stage, while the load runs).
  const soil: SoilTile[] = [];
  const crops: CropThing[] = [];
  const watered = Date.UTC(2100, 0, 1);
  for (let attempt = 0; crops.length < MAX_ISLAND.crops && cropDefs.length > 0 && attempt < 20_000; attempt++) {
    const [w, h] = [3 + Math.floor(next() * 5), 2 + Math.floor(next() * 4)];
    const [x0, y0] = [min + Math.floor(next() * span), min + Math.floor(next() * span)];
    const tiles = Array.from({ length: w * h }, (_, i) => ({ x: x0 + (i % w), y: y0 + Math.floor(i / w) }));
    if (tiles.some((t) => occupied.has(`${t.x},${t.y}`) || !final.has('grass', t.x, t.y))) continue;
    const wet = next() < 0.5;
    for (const t of tiles) {
      occupied.add(`${t.x},${t.y}`);
      soil.push(wet ? { ...t, wateredUntil: watered } : t);
      if (next() < 0.85 && crops.length < MAX_ISLAND.crops) {
        const def = cropDefs[Math.floor(next() * cropDefs.length)] ?? '';
        crops.push({
          id: `perf-c${crops.length + 1}`,
          def,
          ...t,
          progressMs: Math.floor(next() * 600_000),
          progressAt: 0,
        });
      }
    }
  }
  // Placed objects (H-09: 600): the house and its furniture, fences in runs of 5, paths in strips, signs,
  // chests a third full, and furniture about the island (one-tile pieces).
  const place = (def: string | undefined, length: number, horizontal: boolean, wanted: number): void => {
    const rule = def ? catalog(def) : undefined;
    if (!def || !rule) return;
    for (let attempt = 0, placed = 0; placed < wanted && attempt < 20_000; attempt++) {
      const [x0, y0] = [min + Math.floor(next() * span), min + Math.floor(next() * span)];
      const tiles = Array.from({ length }, (_, i) => (horizontal ? { x: x0 + i, y: y0 } : { x: x0, y: y0 + i }));
      if (tiles.some((t) => occupied.has(`${t.x},${t.y}`) || !final.has('ground', t.x, t.y))) continue;
      for (const t of tiles) {
        occupied.add(`${t.x},${t.y}`);
        const storage = rule.storage;
        const slots =
          storage === undefined
            ? undefined
            : Array.from({ length: storage }, (_, i) =>
                i % 3 === 0 && placeables.item ? { item: placeables.item, qty: 1 + Math.floor(next() * 99) } : null,
              );
        objects.push({ id: `perf-o${objects.length + 1}`, def, ...t, ...(slots ? { slots } : {}) });
        placed += 1;
      }
    }
  };
  const inHouse = objects.length; // the house and its furniture, counted among the 600
  place(placeables.fence, 5, true, 150);
  place(placeables.path, 6, false, 300);
  const single = (placeables.furniture ?? []).filter((def) => {
    const rule = catalog(def);
    return rule?.footprint.width === 1 && rule.footprint.height === 1;
  });
  const outside = single.length > 0 ? FURNITURE_OUTSIDE : 0;
  place(placeables.sign, 1, true, 100 - inHouse - outside);
  place(placeables.chest, 1, true, 50);
  for (let i = 0; i < outside; i++) place(single[Math.floor(next() * single.length)], 1, true, 1);
  // Things lying on the ground (lot 4.9), on land, half within a dozen tiles of the arrival, ready long ago.
  const drops: GroundDrop[] = [];
  const ground = placeables.ground ?? [];
  for (let i = 0; ground.length > 0 && drops.length < MAX_ISLAND.drops && i < 20_000; i++) {
    const near = drops.length < MAX_ISLAND.drops / 2;
    const tx = near ? spawn.x - Math.floor(next() * 24) : min + Math.floor(next() * span);
    const ty = near ? spawn.y - 12 + Math.floor(next() * 24) : min + Math.floor(next() * span);
    if (!final.isLand(tx, ty)) continue;
    const item = ground[Math.floor(next() * ground.length)] ?? 'item.log';
    const x = tx * TILE + 2 + Math.floor(next() * 12);
    const y = ty * TILE + 2 + Math.floor(next() * 12);
    drops.push({ id: `perf-g${drops.length + 1}`, item, qty: 1, x, y, readyAt: 0 });
  }
  // Lilies on the water along the shore, within reach of the land.
  const decor: PlacedThing[] = [];
  for (let i = 0; i < 60; i++) {
    const side = Math.floor(next() * 4);
    const along = min + Math.floor(next() * span);
    const off = 1 + Math.floor(next() * 3);
    const at = [
      { x: along, y: min - off },
      { x: along, y: max + off },
      { x: min - off, y: along },
      { x: max + off, y: along },
    ][side] ?? { x: min - 1, y: min - 1 };
    if (Math.abs(at.y - dock.y) <= 1 && at.x > max) continue; // keep the pier and the boat in open water
    if (occupied.has(`${at.x},${at.y}`)) continue;
    occupied.add(`${at.x},${at.y}`);
    decor.push({ id: `perf-d${i}`, def: next() < 0.5 ? 'decor.lily' : 'decor.lily-flower', ...at });
  }
  return {
    schemaVersion: ISLAND_SCHEMA_VERSION,
    contentVersion: '0.0.0',
    spawn,
    dock,
    modules,
    resources,
    decor,
    soil,
    crops,
    // The workbench of its starting module is given by the server when the island wakes, as for any island.
    objects,
    drops,
  };
}

/**
 * The largest island less one module: the place left free for an extension (lot 4.3, the appearance of the
 * 49th module). The grass keeps its sandy margin along the new shore, and whatever stood where the land went,
 * or no longer stands on its ground, goes (the sea decor stays: the hole is sea); the island stays valid.
 */
export function withFreeSlot(
  island: IslandDocument,
  catalog: PlacementCatalog,
  mx: number,
  my: number,
): IslandDocument {
  const kept = Object.fromEntries(Object.entries(island.modules).filter(([key]) => key !== moduleKey(mx, my)));
  const land = new IslandTerrain(kept);
  const around = (layer: TerrainLayer, x: number, y: number): boolean =>
    [-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => land.has(layer, x + dx, y + dy)));
  const modules: Record<string, IslandModule> = {};
  for (const [key, module] of Object.entries(kept)) {
    const at = parseModuleKey(key);
    if (!at) continue;
    const cell = (i: number): [number, number] => [
      at.mx * MODULE_SIZE + (i % MODULE_SIZE),
      at.my * MODULE_SIZE + Math.floor(i / MODULE_SIZE),
    ];
    const grass = decodeLayer(module.terrain.grass).map((on, i) => on && around('ground', ...cell(i)));
    modules[key] = { ...module, terrain: { ...module.terrain, grass: encodeLayer(grass) } };
  }
  const withGrass = new IslandTerrain(modules);
  const darkModules: Record<string, IslandModule> = {};
  for (const [key, module] of Object.entries(modules)) {
    const at = parseModuleKey(key);
    if (!at) continue;
    const dark = decodeLayer(module.terrain.darkGrass).map((on, i) => {
      const x = at.mx * MODULE_SIZE + (i % MODULE_SIZE);
      const y = at.my * MODULE_SIZE + Math.floor(i / MODULE_SIZE);
      return on && [-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => withGrass.has('grass', x + dx, y + dy)));
    });
    darkModules[key] = { ...module, terrain: { ...module.terrain, darkGrass: encodeLayer(dark) } };
  }
  const final = new IslandTerrain(darkModules);
  const stands = (thing: { def: string; x: number; y: number }): boolean => {
    const rule = catalog(thing.def);
    if (!rule) return false;
    const on = rule.on;
    return footprintTiles(thing, rule).every((t) =>
      on === 'water' ? !final.isLand(t.x, t.y) : final.has(on, t.x, t.y),
    );
  };
  const onGrass = (t: { x: number; y: number }): boolean => final.has('grass', t.x, t.y);
  return {
    ...island,
    modules: darkModules,
    resources: island.resources.filter(stands),
    objects: island.objects.filter(stands),
    soil: island.soil.filter(onGrass),
    crops: island.crops.filter(onGrass),
    drops: island.drops.filter((d) => final.isLand(Math.floor(d.x / TILE), Math.floor(d.y / TILE))),
  };
}
