// Validates raw content: shapes (Zod), then the rules a schema cannot express (unique ids, references
// between files, crop stages, stack sizes, translations). Every problem is reported, not just the first.
import { type Crop, type Item, RawContent, type Recipe, type Station, type Tool } from './schema.ts';

export interface Content {
  readonly contentVersion: string;
  readonly items: ReadonlyMap<string, Item>;
  readonly tools: ReadonlyMap<string, Tool>;
  readonly crops: ReadonlyMap<string, Crop>;
  readonly recipes: ReadonlyMap<string, Recipe>;
  readonly stations: ReadonlyMap<string, Station>;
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

  // Every named thing has a French name; no translation points at nothing.
  const named = [...items.keys(), ...stations.keys()];
  for (const id of named) if (!locale[nameKey(id)]) issues.push(`${id}: missing translation ${nameKey(id)}`);
  const known = new Set(named.map(nameKey));
  for (const key of Object.keys(locale)) if (!known.has(key)) issues.push(`translation ${key} matches no content`);

  return {
    content:
      issues.length === 0
        ? { contentVersion: data.version.contentVersion, items, tools, crops, recipes, stations }
        : null,
    issues,
  };
}

/** Atlas references used by the content, for the cross-check against the asset manifest. */
export function spriteReferences(raw: RawContent): { frames: Map<string, string>; animations: Map<string, string> } {
  const frames = new Map<string, string>();
  const animations = new Map<string, string>();
  for (const i of raw.items) frames.set(i.icon, i.id);
  for (const s of raw.stations) frames.set(s.sprite, s.id);
  for (const c of raw.crops) for (const stage of c.stages) frames.set(stage.sprite, c.id);
  for (const t of raw.tools) animations.set(t.animation, t.id);
  return { frames, animations };
}
