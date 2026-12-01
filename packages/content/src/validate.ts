// Validates raw content: shapes (Zod), then the rules a schema cannot express (unique ids, references
// between files, crop stages, stack sizes, translations). Every problem is reported, not just the first.
import {
  createIslandDocument,
  type PlacementRule,
  templateTerrainProblems,
  validateIslandDocument,
} from '@cozy/shared';
import {
  type Crop,
  type Decor,
  type Item,
  type ModuleTemplate,
  type Placeable,
  RawContent,
  type Recipe,
  type Resource,
  type Stack,
  type Station,
  type Tool,
} from './schema.ts';

export interface Content {
  readonly contentVersion: string;
  readonly items: ReadonlyMap<string, Item>;
  readonly tools: ReadonlyMap<string, Tool>;
  readonly crops: ReadonlyMap<string, Crop>;
  readonly recipes: ReadonlyMap<string, Recipe>;
  readonly stations: ReadonlyMap<string, Station>;
  readonly objects: ReadonlyMap<string, Placeable>;
  readonly resources: ReadonlyMap<string, Resource>;
  readonly decor: ReadonlyMap<string, Decor>;
  readonly modules: ReadonlyMap<string, ModuleTemplate>;
  readonly starterKit: readonly Stack[];
  readonly farming: { readonly waterLastsMs: number };
}

export interface ValidationResult {
  readonly content: Content | null;
  readonly issues: readonly string[];
}

/** Translation key of anything players see a name for. */
export const nameKey = (id: string): string => `${id}.name`;

export function validateContent(raw: unknown, locale: Readonly<Record<string, string>>): ValidationResult {
  const parsed = RawContent.safeParse(raw);
  if (!parsed.success) {
    return { content: null, issues: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
  }
  const data = parsed.data;
  const issues: string[] = [];

  const index = <T extends { id: string }>(list: readonly T[]): Map<string, T> => {
    const map = new Map<string, T>();
    for (const entry of list) {
      if (map.has(entry.id)) issues.push(`${entry.id}: declared more than once`);
      map.set(entry.id, entry);
    }
    return map;
  };
  const items = index(data.items);
  const tools = index(data.tools);
  const crops = index(data.crops);
  const recipes = index(data.recipes);
  const stations = index(data.stations);
  const objects = index(data.objects);
  const resources = index(data.resources);
  const decor = index(data.decor);
  const modules = index(data.modules);

  // Module templates: terrain text first, then the joining rules on the island they would create.
  const catalog = (def: string): PlacementRule | undefined => {
    const resource = resources.get(def);
    if (resource) return { footprint: resource.footprint, blocking: resource.blocking, on: resource.on };
    const station = stations.get(def);
    if (station) return { footprint: station.footprint, blocking: station.blocking, on: station.on };
    const object = objects.get(def);
    if (object) return { footprint: object.footprint, blocking: object.blocking, on: object.on };
    return decor.has(def) ? { footprint: { width: 1, height: 1 }, blocking: false, on: 'water' } : undefined;
  };
  for (const template of data.modules) {
    const terrainProblems = templateTerrainProblems(template);
    if (terrainProblems.length > 0) {
      issues.push(...terrainProblems.map((p) => `${template.id}: ${p}`));
      continue;
    }
    let counter = 0;
    const island = createIslandDocument(template, data.version.contentVersion, () => `${template.id}#${++counter}`);
    issues.push(...validateIslandDocument(island, catalog).map((p) => `${template.id}: ${p}`));
  }
  if (!modules.has('module.start')) issues.push('module.start: the starting module template is missing');

  const item = (owner: string, itemId: string, category?: Item['category']): Item | undefined => {
    const found = items.get(itemId);
    if (!found) issues.push(`${owner}: unknown item ${itemId}`);
    else if (category && found.category !== category)
      issues.push(`${owner}: ${itemId} must be a ${category}, not a ${found.category}`);
    return found;
  };

  for (const tool of data.tools) item(tool.id, tool.item, 'tool');

  for (const crop of data.crops) {
    item(crop.id, crop.seedItem, 'seed');
    item(crop.id, crop.produce.item, 'crop');
    if (crop.produce.min > crop.produce.max) issues.push(`${crop.id}: produce min is above max`);
    const progress = crop.stages.map((s) => s.fromProgress);
    if (progress[0] !== 0) issues.push(`${crop.id}: the first stage must start at progress 0`);
    if (progress.at(-1) !== 1) issues.push(`${crop.id}: the last stage (ripe) must start at progress 1`);
    if (progress.some((p, i) => i > 0 && p <= (progress[i - 1] ?? 0)))
      issues.push(`${crop.id}: stage progress must strictly increase`);
  }
  const seedUsers = new Map(data.crops.map((c) => [c.seedItem, c.id]));
  for (const seed of data.items.filter((i) => i.category === 'seed')) {
    if (!seedUsers.has(seed.id)) issues.push(`${seed.id}: no crop grows from this seed`);
  }

  for (const recipe of data.recipes) {
    if (!stations.has(recipe.station)) issues.push(`${recipe.id}: unknown station ${recipe.station}`);
    for (const stack of [...recipe.inputs, ...recipe.outputs]) {
      const found = item(recipe.id, stack.item);
      if (found && stack.qty > found.stackSize)
        issues.push(`${recipe.id}: ${stack.qty} x ${stack.item} exceeds its stack size`);
    }
    const inputs = new Set(recipe.inputs.map((s) => s.item));
    if (recipe.outputs.some((s) => inputs.has(s.item))) issues.push(`${recipe.id}: an output is also an input`);
  }

  // Placeable objects: each placeable item places exactly one object, and only placeable items do.
  const placedBy = new Map<string, string>();
  for (const object of data.objects) {
    const found = item(object.id, object.item);
    if (found && found.category !== 'placeable') issues.push(`${object.id}: ${object.item} is not a placeable item`);
    const other = placedBy.get(object.item);
    if (other) issues.push(`${object.id}: ${object.item} already places ${other}`);
    placedBy.set(object.item, object.id);
    if (object.storage !== undefined && object.look.kind !== 'chest') issues.push(`${object.id}: only a chest stores`);
  }
  for (const placeable of data.items.filter((i) => i.category === 'placeable')) {
    if (!placedBy.has(placeable.id)) issues.push(`${placeable.id}: no object is placed from this item`);
  }

  for (const resource of data.resources) {
    for (const drop of resource.harvest?.drops ?? []) {
      const found = item(resource.id, drop.item);
      if (drop.min > drop.max) issues.push(`${resource.id}: drop min is above max for ${drop.item}`);
      if (found && drop.max > found.stackSize)
        issues.push(`${resource.id}: ${drop.max} x ${drop.item} exceeds its stack size`);
    }
  }
  for (const stack of data.starterKit) {
    const found = item('starter kit', stack.item);
    if (found && stack.qty > found.stackSize)
      issues.push(`starter kit: ${stack.qty} x ${stack.item} exceeds its stack size`);
  }

  // Every named thing has a French name; no translation points at nothing.
  const named = [...items.keys(), ...stations.keys()];
  for (const id of named) if (!locale[nameKey(id)]) issues.push(`${id}: missing translation ${nameKey(id)}`);
  const known = new Set(named.map(nameKey));
  for (const key of Object.keys(locale)) if (!known.has(key)) issues.push(`translation ${key} matches no content`);

  return {
    content:
      issues.length === 0
        ? {
            contentVersion: data.version.contentVersion,
            items,
            tools,
            crops,
            recipes,
            stations,
            objects,
            resources,
            decor,
            modules,
            starterKit: data.starterKit,
            farming: data.farming,
          }
        : null,
    issues,
  };
}

/** Atlas references used by the content, for the cross-check against the asset manifest. */
export function spriteReferences(raw: RawContent): {
  frames: Map<string, string>;
  animations: Map<string, string>;
  /** Animations without directions (a chest opening). */
  plainAnimations: Map<string, string>;
  tilesets: Map<string, string>;
} {
  const frames = new Map<string, string>();
  const animations = new Map<string, string>();
  const plainAnimations = new Map<string, string>();
  const tilesets = new Map<string, string>();
  for (const i of raw.items) frames.set(i.icon, i.id);
  for (const s of raw.stations) frames.set(s.sprite, s.id);
  for (const c of raw.crops) for (const stage of c.stages) frames.set(stage.sprite, c.id);
  for (const r of raw.resources) {
    frames.set(r.sprite, r.id);
    if (r.harvest?.remains) frames.set(r.harvest.remains.sprite, r.id);
  }
  for (const d of raw.decor) frames.set(d.sprite, d.id);
  for (const t of raw.tools) animations.set(t.animation, t.id);
  for (const o of raw.objects) {
    if (o.look.kind === 'sprite') frames.set(o.look.sprite, o.id);
    if (o.look.kind === 'connected' || o.look.kind === 'blob') tilesets.set(o.look.tileset, o.id);
    if (o.look.kind === 'chest') plainAnimations.set(o.look.animation, o.id);
  }
  return { frames, animations, plainAnimations, tilesets };
}
