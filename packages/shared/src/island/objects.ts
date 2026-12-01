// Objects a module template places from the start (the workbench, lot 3.5) are given to an island that
// lacks them: an island created before they existed gets its workbench when it wakes. Each takes its place
// in the template when that place is free, otherwise the nearest free place around it (searched ring by
// ring, in a fixed order: the same island always gets the same place). Free means: the right land, and
// none of a resource (even growing back, even a flower), tilled soil, another object, the spawn or the dock.
// The caller names each object from the island and its definition, so that an object given again after a
// crash (before the island was saved) is the same object, with the same identifier.
import { type IslandDocument, footprintTiles, type PlacedThing, type PlacementCatalog } from './document.ts';
import type { ModuleTemplate } from './template.ts';
import { IslandTerrain, MODULE_SIZE, parseModuleKey } from './terrain.ts';

/** How far around its place in the template an object is looked for a free place. */
const SEARCH_RADIUS = MODULE_SIZE;

export function provideObjects(
  island: IslandDocument,
  templates: ReadonlyMap<string, ModuleTemplate>,
  catalog: PlacementCatalog,
  idOf: (def: string) => string,
): { readonly document: IslandDocument; readonly placed: readonly PlacedThing[] } {
  const terrain = new IslandTerrain(island.modules);
  const taken = new Set<string>([`${island.spawn.x},${island.spawn.y}`, `${island.dock.x},${island.dock.y}`]);
  const take = (thing: PlacedThing): void => {
    const rule = catalog(thing.def);
    for (const t of rule ? footprintTiles(thing, rule) : []) taken.add(`${t.x},${t.y}`);
  };
  island.resources.forEach(take);
  island.objects.forEach(take);
  for (const tile of island.soil) taken.add(`${tile.x},${tile.y}`);

  const placed: PlacedThing[] = [];
  const present = new Set(island.objects.map((o) => o.def));
  for (const [key, module] of Object.entries(island.modules)) {
    const template = templates.get(module.templateId);
    const at = parseModuleKey(key);
    if (!template || !at) continue;
    for (const wanted of template.objects) {
      if (present.has(wanted.def)) continue; // one of each per island
      const rule = catalog(wanted.def);
      if (!rule || rule.on === 'water') continue;
      const land = rule.on;
      const home = { x: at.mx * MODULE_SIZE + wanted.x, y: at.my * MODULE_SIZE + wanted.y };
      const fits = (x: number, y: number): boolean =>
        footprintTiles({ x, y }, rule).every((t) => !taken.has(`${t.x},${t.y}`) && terrain.has(land, t.x, t.y));
      const spot = nearest(home, fits);
      if (!spot) continue;
      const thing: PlacedThing = { id: idOf(wanted.def), def: wanted.def, ...spot };
      placed.push(thing);
      present.add(wanted.def);
      take(thing);
    }
  }
  return placed.length === 0
    ? { document: island, placed }
    : { document: { ...island, objects: [...island.objects, ...placed] }, placed };
}

/** The first place that fits, at the home place or ring by ring around it (rows first, then columns). */
function nearest(
  home: { x: number; y: number },
  fits: (x: number, y: number) => boolean,
): { x: number; y: number } | undefined {
  for (let d = 0; d <= SEARCH_RADIUS; d++) {
    for (let dy = -d; dy <= d; dy++) {
      for (let dx = -d; dx <= d; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== d) continue;
        if (fits(home.x + dx, home.y + dy)) return { x: home.x + dx, y: home.y + dy };
      }
    }
  }
  return undefined;
}
