// The island state document (data model §3): terrain modules, spawn, dock, natural resources and sea decor.
// Schema version 2 (lot 3.1) gives resources a state: hits taken, and the server time they grow back at
// while they are gone. Version 3 (lot 3.4) adds the tilled soil and the crops, version 4 (lot 3.5) the
// placed objects (the workbench first), version 5 (lot 4.9) what lies on the ground. Older documents are
// brought up to date by pure migrations (migrations.ts). A fruit tree's `fruitAt` (lot 4.10) needs no new
// version: absent, the tree bears its fruit, as every tree of an older document does.
// `validateIslandDocument` enforces the joining rules that keep shores coherent.
import type { Slot } from '../inventory.ts';
import {
  footprintTiles,
  houseDoorstep,
  houseEntrance,
  type PlacementCatalog,
  structureTiles,
  type TilePoint,
} from './footprint.ts';
import {
  IslandTerrain,
  MAX_MODULE_RADIUS,
  moduleKey,
  parseModuleKey,
  TERRAIN_LAYERS,
  TILE,
  type TerrainLayer,
} from './terrain.ts';

export type { PlacementCatalog, PlacementRule, TilePoint } from './footprint.ts';
export { footprintTiles } from './footprint.ts';

export type Facing = 'north' | 'east' | 'south' | 'west';
export const FACING_STEP: Readonly<Record<Facing, readonly [number, number]>> = {
  north: [0, -1],
  east: [1, 0],
  south: [0, 1],
  west: [-1, 0],
};

export interface IslandModule {
  readonly templateId: string;
  readonly terrain: Readonly<Record<TerrainLayer, string>>;
}

/** A natural resource or a decor element; (x, y) is the bottom-left tile of its footprint. */
export interface PlacedThing extends TilePoint {
  readonly id: string;
  readonly def: string;
}

/**
 * A natural resource and its state. While `regrowAt` is set, the resource is gone (picked, felled) and
 * grows back at that server time (milliseconds since the epoch); its footprint stays reserved meanwhile,
 * so that nothing can be built where it will reappear.
 */
export interface ResourceThing extends PlacedThing {
  /** Hits taken since it last grew (trees and rocks take several). */
  readonly hits?: number;
  readonly regrowAt?: number;
  /**
   * A fruit tree whose fruit was shaken off (lot 4.10): the server time it bears fruit again. It outlives a
   * felling: a tree grown back bears fruit only once that time has come.
   */
  readonly fruitAt?: number;
}

/** Whether a resource stands on the island (it is not waiting to grow back). */
export const isPresent = (thing: ResourceThing): boolean => thing.regrowAt === undefined;

/** A tilled tile, watered until a server time (milliseconds since the epoch). */
export interface SoilTile extends TilePoint {
  readonly wateredUntil?: number;
}

/**
 * A crop on a tilled tile. Its growth is counted, not simulated: `progressMs` grown by `progressAt`
 * (server time), and it keeps growing from then while its soil is watered (rules/farming.ts). Dry soil
 * pauses it; nothing ever dies of an absence.
 */
export interface CropThing extends PlacedThing {
  readonly progressMs: number;
  readonly progressAt: number;
}

/** A placed object; one that stores (a chest) holds its slots, shared by the island (lot 3.6). */
export interface ObjectThing extends PlacedThing {
  readonly slots?: readonly Slot[];
}

/**
 * Something lying on the ground (lot 4.9): what a tool knocked out of a tree or a rock, until someone picks
 * it up. Where it lies, in world source pixels; the server time from which it may be picked up (once it
 * has landed); and who knocked it out, who alone may take it for a moment more (rules/drops.ts). Nothing
 * on the ground ever goes away by itself.
 */
export interface GroundDrop {
  readonly id: string;
  readonly item: string;
  readonly qty: number;
  readonly x: number;
  readonly y: number;
  readonly readyAt: number;
  readonly by?: string;
}

export const ISLAND_SCHEMA_VERSION = 5;

export interface IslandDocument {
  readonly schemaVersion: typeof ISLAND_SCHEMA_VERSION;
  readonly contentVersion: string;
  readonly spawn: TilePoint;
  /** Shore tile where the future boat docks; the pier extends from it towards `facing`. */
  readonly dock: TilePoint & { readonly facing: Facing };
  readonly modules: Readonly<Record<string, IslandModule>>;
  readonly resources: readonly ResourceThing[];
  /** Purely visual elements on the water around the island. */
  readonly decor: readonly PlacedThing[];
  readonly soil: readonly SoilTile[];
  readonly crops: readonly CropThing[];
  /** Objects placed on the land: crafting stations, and what players place (lot 3.6). */
  readonly objects: readonly ObjectThing[];
  /** What lies on the ground, waiting to be picked up (lot 4.9). */
  readonly drops: readonly GroundDrop[];
}

/** Tiles of the pier and the moored boat beyond the dock tile: they must stay open water. */
export const DOCK_WATER_TILES = 3;
/** Sea decor stays within this many tiles of the land (Chebyshev distance). */
export const DECOR_REACH = 4;

const NEIGHBOURS_8 = [-1, 0, 1]
  .flatMap((dy) => [-1, 0, 1].map((dx) => [dx, dy] as const))
  .filter(([dx, dy]) => dx || dy);

export function validateIslandDocument(doc: IslandDocument, catalog: PlacementCatalog): string[] {
  const problems: string[] = [];
  if (doc.schemaVersion !== ISLAND_SCHEMA_VERSION) return [`unsupported schema version ${String(doc.schemaVersion)}`];

  // Modules: valid keys, within the extension radius, orthogonally connected to the starting module.
  const keys = Object.keys(doc.modules);
  for (const key of keys) {
    const at = parseModuleKey(key);
    if (!at) problems.push(`module "${key}": invalid key`);
    else if (Math.abs(at.mx) > MAX_MODULE_RADIUS || Math.abs(at.my) > MAX_MODULE_RADIUS)
      problems.push(`module ${key}: beyond the extension radius ${MAX_MODULE_RADIUS}`);
    const module = doc.modules[key];
    if (!module?.templateId) problems.push(`module ${key}: missing template`);
    const layers = Object.keys(module?.terrain ?? {}).sort();
    if (layers.join() !== [...TERRAIN_LAYERS].sort().join())
      problems.push(`module ${key}: layers must be ${TERRAIN_LAYERS.join(', ')}`);
  }
  if (!doc.modules[moduleKey(0, 0)]) problems.push('the starting module 0,0 is missing');
  const reached = new Set([moduleKey(0, 0)]);
  const queue = [{ mx: 0, my: 0 }];
  while (queue.length > 0) {
    const { mx, my } = queue.shift() ?? { mx: 0, my: 0 };
    for (const [dx, dy] of Object.values(FACING_STEP)) {
      const key = moduleKey(mx + dx, my + dy);
      if (doc.modules[key] && !reached.has(key)) {
        reached.add(key);
        queue.push({ mx: mx + dx, my: my + dy });
      }
    }
  }
  for (const key of keys) if (!reached.has(key)) problems.push(`module ${key}: not connected to the island`);
  if (problems.length > 0) return problems;

  let terrain: IslandTerrain;
  try {
    terrain = new IslandTerrain(doc.modules);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }

  // Joining rules. Each layer lies inside the one below, with a one-tile margin all around, so that no
  // grass edge ever covers a shore (the sand tile carries the foam line) and no dark grass edge shows bare
  // sand. A layer bit outside its parent would simply never be drawn: it is reported too.
  for (const { x, y } of terrain.tiles()) {
    for (const [upper, lower] of [
      ['grass', 'ground'],
      ['darkGrass', 'grass'],
    ] as const) {
      if (!terrain.has(upper, x, y)) continue;
      if (!terrain.has(lower, x, y)) problems.push(`tile ${x},${y}: ${upper} outside ${lower}`);
      else if (NEIGHBOURS_8.some(([dx, dy]) => !terrain.has(lower, x + dx, y + dy)))
        problems.push(`tile ${x},${y}: ${upper} must have ${lower} on all 8 sides (incoherent edge)`);
    }
  }
  const land = [...terrain.landTiles()];
  // The land is one orthogonally connected piece: no islet, no tile joined only by a corner.
  if (land.length === 0) problems.push('the island has no land');
  const seen = new Set<string>();
  let pieces = 0;
  for (const start of land) {
    if (seen.has(`${start.x},${start.y}`)) continue;
    pieces++;
    seen.add(`${start.x},${start.y}`);
    const stack = [start];
    while (stack.length > 0) {
      const { x, y } = stack.pop() ?? start;
      for (const [dx, dy] of Object.values(FACING_STEP)) {
        const key = `${x + dx},${y + dy}`;
        if (terrain.isLand(x + dx, y + dy) && !seen.has(key)) {
          seen.add(key);
          stack.push({ x: x + dx, y: y + dy });
        }
      }
    }
  }
  if (pieces > 1) problems.push(`the land is split into ${pieces} pieces`);

  // Dock: a shore tile facing open water for the pier and the boat.
  const [fx, fy] = FACING_STEP[doc.dock.facing] ?? [0, 0];
  if (!terrain.isLand(doc.dock.x, doc.dock.y)) problems.push('dock: not on land');
  for (let i = 1; i <= DOCK_WATER_TILES; i++) {
    if (terrain.isLand(doc.dock.x + fx * i, doc.dock.y + fy * i))
      problems.push(`dock: tile ${i} towards ${doc.dock.facing} must be water`);
  }
  const dockTiles = new Set(
    Array.from({ length: DOCK_WATER_TILES + 1 }, (_, i) => `${doc.dock.x + fx * i},${doc.dock.y + fy * i}`),
  );

  // Resources, decor and objects: known definitions, allowed ground, no overlap between blocking footprints.
  const blocked = new Map<string, string>();
  const ids = new Set<string>();
  for (const [kind, things] of [
    ['resource', doc.resources],
    ['decor', doc.decor],
    ['object', doc.objects],
  ] as const) {
    for (const thing of things) {
      const label = `${kind} ${thing.id} (${thing.def})`;
      if (ids.has(thing.id)) problems.push(`${label}: duplicate id`);
      ids.add(thing.id);
      if (kind === 'resource') {
        const { hits, regrowAt, fruitAt } = thing as ResourceThing;
        if (hits !== undefined && !(Number.isInteger(hits) && hits > 0)) problems.push(`${label}: invalid hits`);
        if (regrowAt !== undefined && !(Number.isSafeInteger(regrowAt) && regrowAt > 0))
          problems.push(`${label}: invalid regrowth time`);
        if (fruitAt !== undefined && !(Number.isSafeInteger(fruitAt) && fruitAt > 0))
          problems.push(`${label}: invalid fruit time`);
      }
      const rule = catalog(thing.def);
      if (!rule) {
        problems.push(`${label}: unknown definition`);
        continue;
      }
      if ((kind === 'decor') !== (rule.on === 'water'))
        problems.push(`${label}: ${kind === 'decor' ? 'decor stands on water' : `${kind}s stand on land`}`);
      for (const tile of footprintTiles(thing, rule)) {
        const at = `${tile.x},${tile.y}`;
        if (rule.on === 'water') {
          if (terrain.isLand(tile.x, tile.y)) problems.push(`${label}: tile ${at} is land`);
          const near = land.some((l) => Math.max(Math.abs(l.x - tile.x), Math.abs(l.y - tile.y)) <= DECOR_REACH);
          if (!near) problems.push(`${label}: tile ${at} is farther than ${DECOR_REACH} tiles from the land`);
        } else if (!terrain.has(rule.on, tile.x, tile.y)) {
          problems.push(`${label}: tile ${at} is not ${rule.on}`);
        }
        if (dockTiles.has(at)) problems.push(`${label}: tile ${at} is on the dock`);
      }
      // A house blocks by its walls only: what stands in its interior is no overlap (lot 4.6).
      for (const tile of rule.blocking ? structureTiles(thing, rule) : []) {
        const at = `${tile.x},${tile.y}`;
        const other = blocked.get(at);
        if (other) problems.push(`${label}: overlaps ${other} at ${at}`);
        blocked.set(at, thing.id);
      }
    }
  }

  // An object stands on free land: never over a resource, even one that blocks nothing (a flower).
  const resourceTiles = new Set<string>();
  for (const thing of doc.resources) {
    const rule = catalog(thing.def);
    if (rule) for (const t of footprintTiles(thing, rule)) resourceTiles.add(`${t.x},${t.y}`);
  }
  const objectTiles = new Set<string>();
  // Objects share a tile only across layers: a table on a rug, never two rugs or two tables.
  const layerTiles = new Map<string, string>();
  for (const thing of doc.objects) {
    const rule = catalog(thing.def);
    // A storing object holds exactly its slots, each empty or a stack of a positive whole quantity.
    const label = `object ${thing.id} (${thing.def})`;
    if (rule?.storage !== undefined) {
      const { slots } = thing;
      if (!Array.isArray(slots) || slots.length !== rule.storage)
        problems.push(`${label}: holds ${rule.storage} slots`);
      else if (
        slots.some((s: Slot) => s !== null && !(typeof s.item === 'string' && Number.isInteger(s.qty) && s.qty > 0))
      )
        problems.push(`${label}: invalid slot`);
    } else if (thing.slots !== undefined) {
      problems.push(`${label}: stores nothing`);
    }
    for (const t of rule ? footprintTiles(thing, rule) : []) {
      const at = `${t.x},${t.y}`;
      if (resourceTiles.has(at)) problems.push(`object ${thing.id} (${thing.def}): over a resource at ${at}`);
      objectTiles.add(at);
    }
    // A house's walls and door take every layer; the tile inside its door is kept free of what stands.
    const layered = (layer: string, t: TilePoint): void => {
      const key = `${layer}:${t.x},${t.y}`;
      const other = layerTiles.get(key);
      if (other && other !== thing.id) problems.push(`${label}: overlaps ${other} at ${t.x},${t.y}`);
      layerTiles.set(key, thing.id);
    };
    if (rule?.house) {
      for (const t of structureTiles(thing, rule)) for (const layer of ['standing', 'floor']) layered(layer, t);
      // Its door stays usable: nothing stands just inside it, nor just outside it.
      for (const t of [houseEntrance(thing, rule), houseDoorstep(thing, rule)]) if (t) layered('standing', t);
    } else {
      for (const t of rule ? footprintTiles(thing, rule) : []) layered(rule?.layer ?? 'standing', t);
    }
  }

  // Soil: on grass, one per tile, never under a resource (standing or growing back) or an object.
  const soilAt = new Set<string>();
  const reserved = new Set([...blocked.keys(), ...resourceTiles, ...objectTiles]);
  for (const tile of doc.soil) {
    const at = `${tile.x},${tile.y}`;
    if (soilAt.has(at)) problems.push(`soil ${at}: twice`);
    soilAt.add(at);
    if (!terrain.has('grass', tile.x, tile.y)) problems.push(`soil ${at}: not on grass`);
    if (reserved.has(at)) problems.push(`soil ${at}: under a resource or an object`);
    if (tile.wateredUntil !== undefined && !Number.isSafeInteger(tile.wateredUntil))
      problems.push(`soil ${at}: invalid watering`);
  }
  // Crops: known definitions, on tilled soil, one per tile, with a growth that makes sense.
  const cropAt = new Set<string>();
  for (const crop of doc.crops) {
    const at = `${crop.x},${crop.y}`;
    const label = `crop ${crop.id} (${crop.def})`;
    if (ids.has(crop.id)) problems.push(`${label}: duplicate id`);
    ids.add(crop.id);
    if (!catalog(crop.def)) problems.push(`${label}: unknown definition`);
    if (!soilAt.has(at)) problems.push(`${label}: not on tilled soil`);
    if (cropAt.has(at)) problems.push(`${label}: another crop at ${at}`);
    cropAt.add(at);
    if (!(Number.isFinite(crop.progressMs) && crop.progressMs >= 0) || !Number.isSafeInteger(crop.progressAt))
      problems.push(`${label}: invalid growth`);
  }

  // What lies on the ground: a whole positive quantity of an item, on land, ready from a server time.
  for (const drop of doc.drops) {
    const label = `drop ${drop.id} (${drop.item})`;
    if (ids.has(drop.id)) problems.push(`${label}: duplicate id`);
    ids.add(drop.id);
    if (typeof drop.item !== 'string' || drop.item === '') problems.push(`${label}: no item`);
    if (!(Number.isInteger(drop.qty) && drop.qty > 0)) problems.push(`${label}: invalid quantity`);
    if (!Number.isInteger(drop.x) || !Number.isInteger(drop.y)) problems.push(`${label}: invalid position`);
    else if (!terrain.isLand(Math.floor(drop.x / TILE), Math.floor(drop.y / TILE)))
      problems.push(`${label}: not on land`);
    if (!(Number.isSafeInteger(drop.readyAt) && drop.readyAt >= 0)) problems.push(`${label}: invalid time`);
    if (drop.by !== undefined && typeof drop.by !== 'string') problems.push(`${label}: invalid owner`);
  }

  // Spawn: open land, so that a player never arrives inside a tree.
  if (!terrain.isLand(doc.spawn.x, doc.spawn.y)) problems.push('spawn: not on land');
  if (blocked.has(`${doc.spawn.x},${doc.spawn.y}`)) problems.push('spawn: occupied by a blocking resource or object');
  return problems;
}
