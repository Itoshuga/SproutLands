// Island extensions (phase 4, data model §4): a new module of 10 × 10 tiles, joined to the island. Pure
// rules, shared by the server (which decides) and the client (which shows where an extension may go):
// 1. the module does not exist yet;
// 2. it lies within the extension radius;
// 3. it is orthogonally next to a module of the island (the island stays one piece);
// 4. it never covers the water of the pier and of the moored boat (the boat's place stays reachable);
// 5. sea decor it covers with land goes with the water; resources, crops and objects are never touched.
// Its terrain and things come from a hand-made template, chosen from the island and the position (the
// same island always grows the same way). Where the new land meets the old shore, the strip of sand left
// between two meadows becomes grass, never within a tile of the water (`blendSeams`): the only change made
// outside the new module, to its grass layer alone.
import { DOCK_WATER_TILES, FACING_STEP, type IslandDocument, type IslandModule, type PlacedThing } from './document.ts';
import {
  decodeLayer,
  encodeLayer,
  IslandTerrain,
  MAX_MODULE_RADIUS,
  MODULE_SIZE,
  moduleKey,
  parseModuleKey,
  TERRAIN_LAYERS,
  type TerrainLayer,
} from './terrain.ts';
import { TERRAIN_LEGEND, templateTerrainProblems } from './template.ts';

/** A hand-made extension: terrain and natural things, positions local to the module. */
export interface ExtensionTemplate {
  readonly id: string;
  /** 10 rows of 10 characters of TERRAIN_LEGEND, north first. */
  readonly terrain: readonly string[];
  readonly resources: readonly Omit<PlacedThing, 'id'>[];
  readonly decor: readonly Omit<PlacedThing, 'id'>[];
}

export type ExtensionRefusal = 'exists' | 'too-far' | 'not-adjacent' | 'covers-dock';

const SIDES = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
] as const;

/** Why a module may not be added at (mx, my), or undefined when it may (rules 1 to 4). */
export function extensionRefusal(island: IslandDocument, mx: number, my: number): ExtensionRefusal | undefined {
  if (island.modules[moduleKey(mx, my)]) return 'exists';
  if (Math.abs(mx) > MAX_MODULE_RADIUS || Math.abs(my) > MAX_MODULE_RADIUS) return 'too-far';
  if (!SIDES.some(([dx, dy]) => island.modules[moduleKey(mx + dx, my + dy)])) return 'not-adjacent';
  const [fx, fy] = FACING_STEP[island.dock.facing];
  for (let i = 1; i <= DOCK_WATER_TILES; i++) {
    const x = island.dock.x + fx * i;
    const y = island.dock.y + fy * i;
    if (Math.floor(x / MODULE_SIZE) === mx && Math.floor(y / MODULE_SIZE) === my) return 'covers-dock';
  }
  return undefined;
}

/** Every place where the island may grow now, north first then clockwise around each module. */
export function extensionSlots(island: IslandDocument): { mx: number; my: number }[] {
  const seen = new Set<string>();
  const slots: { mx: number; my: number }[] = [];
  for (const key of Object.keys(island.modules).sort()) {
    const at = parseModuleKey(key);
    if (!at) continue;
    for (const [dx, dy] of SIDES) {
      const [mx, my] = [at.mx + dx, at.my + dy];
      const slot = moduleKey(mx, my);
      if (seen.has(slot)) continue;
      seen.add(slot);
      if (!extensionRefusal(island, mx, my)) slots.push({ mx, my });
    }
  }
  return slots;
}

/** 32-bit FNV-1a: a stable number from text, the same on every machine. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** The template an island grows at (mx, my): always the same for the same island and place. */
export function templateFor<T extends { readonly id: string }>(
  templates: readonly T[],
  islandId: string,
  mx: number,
  my: number,
): T {
  const sorted = [...templates].sort((a, b) => (a.id < b.id ? -1 : 1));
  const template = sorted[hash(`${islandId}:${mx},${my}`) % sorted.length];
  if (!template) throw new Error('no extension template');
  return template;
}

function encodeTerrain(template: ExtensionTemplate): Record<TerrainLayer, string> {
  const cells = template.terrain.flatMap((row) => [...row]);
  return Object.fromEntries(
    TERRAIN_LAYERS.map((layer) => [
      layer,
      encodeLayer(cells.map((ch) => TERRAIN_LEGEND[ch]?.includes(layer) ?? false)),
    ]),
  ) as Record<TerrainLayer, string>;
}

/**
 * The island with the module at (mx, my) made from `template` (the rules must allow it: see
 * extensionRefusal). `newId` gives the new things their identifiers.
 */
export function extendIsland(
  island: IslandDocument,
  mx: number,
  my: number,
  template: ExtensionTemplate,
  newId: () => string,
): IslandDocument {
  const refusal = extensionRefusal(island, mx, my);
  if (refusal) throw new Error(`module ${moduleKey(mx, my)}: ${refusal}`);
  const problems = templateTerrainProblems(template);
  if (problems.length > 0) throw new Error(`template ${template.id}: ${problems.join('; ')}`);
  const left = mx * MODULE_SIZE;
  const top = my * MODULE_SIZE;
  const modules = blendSeams(
    { ...island.modules, [moduleKey(mx, my)]: { templateId: template.id, terrain: encodeTerrain(template) } },
    mx,
    my,
  );
  const land = new IslandTerrain(modules);
  const place = (things: ExtensionTemplate['resources']): PlacedThing[] =>
    things.map((t) => ({ id: newId(), ...t, x: t.x + left, y: t.y + top }));
  return {
    ...island,
    modules,
    resources: [...island.resources, ...place(template.resources)],
    // Sea decor covered by the new land goes with the water (rule 5).
    decor: [...island.decor.filter((d) => !land.isLand(d.x, d.y)), ...place(template.decor)],
  };
}

/**
 * Where the new module (mx, my) meets the island, the old shore is a strip of sand: wherever it lies
 * between grass on both sides, it becomes grass, on both sides of the seam, but never within a tile of
 * the water (the grass keeps its margin from the shore). Only the grass layer changes.
 */
function blendSeams(
  modules: Readonly<Record<string, IslandModule>>,
  mx: number,
  my: number,
): Record<string, IslandModule> {
  const layers = new Map<string, Record<TerrainLayer, boolean[]>>();
  const layersOf = (key: string): Record<TerrainLayer, boolean[]> | undefined => {
    let decoded = layers.get(key);
    const module = modules[key];
    if (!decoded && module) {
      decoded = Object.fromEntries(
        TERRAIN_LAYERS.map((layer) => [layer, decodeLayer(module.terrain[layer])]),
      ) as Record<TerrainLayer, boolean[]>;
      layers.set(key, decoded);
    }
    return decoded;
  };
  const at = (layer: TerrainLayer, x: number, y: number): boolean => {
    const key = moduleKey(Math.floor(x / MODULE_SIZE), Math.floor(y / MODULE_SIZE));
    const cells = layersOf(key)?.[layer];
    const lx = x - Math.floor(x / MODULE_SIZE) * MODULE_SIZE;
    const ly = y - Math.floor(y / MODULE_SIZE) * MODULE_SIZE;
    return cells?.[ly * MODULE_SIZE + lx] ?? false;
  };
  const allLandAround = (x: number, y: number): boolean => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!at('ground', x + dx, y + dy)) return false;
    return true;
  };
  const sandOnly = (x: number, y: number): boolean => at('ground', x, y) && !at('grass', x, y);
  const promote: [number, number][] = [];
  const left = mx * MODULE_SIZE;
  const top = my * MODULE_SIZE;
  for (const [dx, dy] of SIDES) {
    if (!modules[moduleKey(mx + dx, my + dy)]) continue;
    for (let i = 0; i < MODULE_SIZE; i++) {
      // c: the new module's edge tile on this side; b: the neighbour's tile across the seam; then one
      // tile further into each (e inside the new module, a inside the neighbour).
      const cx = dx === 0 ? left + i : dx > 0 ? left + MODULE_SIZE - 1 : left;
      const cy = dy === 0 ? top + i : dy > 0 ? top + MODULE_SIZE - 1 : top;
      const [bx, by] = [cx + dx, cy + dy];
      const [ax, ay] = [bx + dx, by + dy];
      const [ex, ey] = [cx - dx, cy - dy];
      const grassOr = (x: number, y: number, behindX: number, behindY: number): boolean =>
        at('grass', x, y) || (sandOnly(x, y) && at('grass', behindX, behindY));
      if (sandOnly(bx, by) && at('grass', ax, ay) && grassOr(cx, cy, ex, ey) && allLandAround(bx, by))
        promote.push([bx, by]);
      if (sandOnly(cx, cy) && at('grass', ex, ey) && grassOr(bx, by, ax, ay) && allLandAround(cx, cy))
        promote.push([cx, cy]);
    }
  }
  const result: Record<string, IslandModule> = { ...modules };
  const touched = new Set<string>();
  for (const [x, y] of promote) {
    const key = moduleKey(Math.floor(x / MODULE_SIZE), Math.floor(y / MODULE_SIZE));
    const cells = layersOf(key);
    if (!cells) continue;
    cells.grass[
      (y - Math.floor(y / MODULE_SIZE) * MODULE_SIZE) * MODULE_SIZE + (x - Math.floor(x / MODULE_SIZE) * MODULE_SIZE)
    ] = true;
    touched.add(key);
  }
  for (const key of touched) {
    const module = modules[key];
    const cells = layers.get(key);
    if (module && cells) result[key] = { ...module, terrain: { ...module.terrain, grass: encodeLayer(cells.grass) } };
  }
  return result;
}
