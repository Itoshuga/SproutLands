// Module templates (data model §4): hand-composed terrain and placements, from which islands are built.
// The terrain is written as text for level designers: 10 rows of 10 characters.
import {
  type Facing,
  type IslandDocument,
  ISLAND_SCHEMA_VERSION,
  type PlacedThing,
  type TilePoint,
} from './document.ts';
import { encodeLayer, MODULE_SIZE, moduleKey, TERRAIN_LAYERS, type TerrainLayer } from './terrain.ts';

/** Terrain legend: which layers each character stacks. */
export const TERRAIN_LEGEND: Readonly<Record<string, readonly TerrainLayer[]>> = {
  '~': [],
  s: ['ground'],
  g: ['ground', 'grass'],
  d: ['ground', 'grass', 'darkGrass'],
};

export interface ModuleTemplate {
  readonly id: string;
  /** 10 rows of 10 characters of TERRAIN_LEGEND, north first. */
  readonly terrain: readonly string[];
  /** Positions are local to the module; sea decor may lie around it. */
  readonly spawn: TilePoint;
  readonly dock: TilePoint & { readonly facing: Facing };
  readonly resources: readonly Omit<PlacedThing, 'id'>[];
  readonly decor: readonly Omit<PlacedThing, 'id'>[];
  /** Objects placed from the start (the workbench). */
  readonly objects: readonly Omit<PlacedThing, 'id'>[];
}

export function templateTerrainProblems(template: Pick<ModuleTemplate, 'terrain'>): string[] {
  const problems: string[] = [];
  if (template.terrain.length !== MODULE_SIZE) problems.push(`terrain must have ${MODULE_SIZE} rows`);
  template.terrain.forEach((row, y) => {
    if ([...row].length !== MODULE_SIZE) problems.push(`terrain row ${y} must have ${MODULE_SIZE} characters`);
    for (const ch of row) if (!(ch in TERRAIN_LEGEND)) problems.push(`terrain row ${y}: unknown character "${ch}"`);
  });
  return problems;
}

export function encodeTemplateTerrain(template: ModuleTemplate): Record<TerrainLayer, string> {
  const problems = templateTerrainProblems(template);
  if (problems.length > 0) throw new Error(`template ${template.id}: ${problems.join('; ')}`);
  const cells = template.terrain.flatMap((row) => [...row]);
  return Object.fromEntries(
    TERRAIN_LAYERS.map((layer) => [
      layer,
      encodeLayer(cells.map((ch) => TERRAIN_LEGEND[ch]?.includes(layer) ?? false)),
    ]),
  ) as Record<TerrainLayer, string>;
}

/** A new island made of the starting module at 0,0. `newId` gives stable identifiers to its things. */
export function createIslandDocument(
  template: ModuleTemplate,
  contentVersion: string,
  newId: () => string,
): IslandDocument {
  const place = (things: ModuleTemplate['resources']): PlacedThing[] => things.map((t) => ({ id: newId(), ...t }));
  return {
    schemaVersion: ISLAND_SCHEMA_VERSION,
    contentVersion,
    spawn: { ...template.spawn },
    dock: { ...template.dock },
    modules: { [moduleKey(0, 0)]: { templateId: template.id, terrain: encodeTemplateTerrain(template) } },
    resources: place(template.resources),
    decor: place(template.decor),
    soil: [],
    crops: [],
    objects: place(template.objects),
    drops: [],
  };
}
