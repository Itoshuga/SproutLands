// Validates raw content: shapes (Zod), then the rules a schema cannot express (unique ids, references
// between files, crop stages, stack sizes, translations). Every problem is reported, not just the first.
import {
  DEFAULT_LOOK,
  LOOK_FAMILIES,
  LOOK_VALUES,
  createIslandDocument,
  extendIsland,
  extensionRefusal,
  extensionSlots,
  type PlacementRule,
  templateTerrainProblems,
  validateIslandDocument,
} from '@cozy/shared';
import {
  type Crop,
  type Decor,
  type ExtensionCost,
  type ExtensionTemplate,
  HOUSE_ROOF_PARTS,
  HOUSE_WALL_PARTS,
  type Item,
  type ModuleTemplate,
  type Placeable,
  RawContent,
  type Recipe,
  type Resource,
  type CollectionPage,
  type Quest,
  type Achievement,
  type Cosmetic,
  type Economy,
  type Skill,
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
  /** Extension modules (phase 4), and what each one costs. */
  readonly extensions: ReadonlyMap<string, ExtensionTemplate>;
  readonly extensionCost: ExtensionCost;
  readonly starterKit: readonly Stack[];
  readonly farming: { readonly waterLastsMs: number };
  /** Skills (phase 5), in the order players see them. */
  readonly skills: ReadonlyMap<string, Skill>;
  /** The pages of the collection (lot 5.2), in order. */
  readonly collections: ReadonlyMap<string, CollectionPage>;
  /** The letters (lot 5.5), in order. */
  readonly quests: ReadonlyMap<string, Quest>;
  /** Achievements and their titles (lot 5.6), in order. */
  readonly achievements: ReadonlyMap<string, Achievement>;
  /** The free cosmetics of the wardrobe (lot 5.8b), in order. */
  readonly cosmetics: ReadonlyMap<string, Cosmetic>;
  /** Prices in Solins (lot 6.2). */
  readonly economy: Economy;
  /** What the merchant's crate pays for an item; absent for what it never takes. */
  readonly sellPrice: ReadonlyMap<string, number>;
  /** What the merchant's counter asks for one of an item it sells (lot 6.4). */
  readonly buyPrice: ReadonlyMap<string, number>;
  /** The common clock (lot 5.7). */
  readonly clock: { readonly dayMs: number };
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
  const skills = index(data.skills);
  const collections = index(data.collections);
  const quests = index(data.quests);
  const achievements = index(data.achievements);
  const cosmetics = index(data.cosmetics);
  const extensions = index(data.extensions);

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

  // Extension templates: their terrain, then joined to the island on every side the rules allow, to one
  // another, and a module closing a corner between two (data model §4): every island they make is valid.
  for (const template of data.extensions) {
    if (modules.has(template.id)) issues.push(`${template.id}: also a starting module id`);
    const problems = templateTerrainProblems(template);
    if (problems.length > 0) issues.push(...problems.map((p) => `${template.id}: ${p}`));
  }
  const startTemplate = data.modules.find((m) => m.id === 'module.start');
  if (startTemplate && issues.length === 0) {
    let counter = 0;
    const newId = (): string => `check#${++counter}`;
    const start = createIslandDocument(startTemplate, data.version.contentVersion, newId);
    const check = (label: string, steps: readonly (readonly [number, number, ExtensionTemplate])[]): void => {
      let island = start;
      for (const [mx, my, template] of steps) {
        const refusal = extensionRefusal(island, mx, my);
        if (refusal) {
          issues.push(`${label}: module ${mx},${my} refused (${refusal})`);
          return;
        }
        island = extendIsland(island, mx, my, template, newId);
      }
      issues.push(...validateIslandDocument(island, catalog).map((p) => `${label}: ${p}`));
    };
    for (const a of data.extensions) {
      for (const { mx, my } of extensionSlots(start)) check(`${a.id} at ${mx},${my}`, [[mx, my, a]]);
      for (const b of data.extensions) {
        check(`${a.id} then ${b.id} north of it`, [
          [0, -1, a],
          [0, -2, b],
        ]);
        check(`${a.id} then ${b.id} west of it`, [
          [-1, 0, a],
          [-2, 0, b],
        ]);
        check(`${a.id} and ${b.id} closing a corner`, [
          [0, -1, a],
          [-1, 0, b],
          [-1, -1, a],
        ]);
      }
    }
  }

  const item = (owner: string, itemId: string, category?: Item['category']): Item | undefined => {
    const found = items.get(itemId);
    if (!found) issues.push(`${owner}: unknown item ${itemId}`);
    else if (category && found.category !== category)
      issues.push(`${owner}: ${itemId} must be a ${category}, not a ${found.category}`);
    return found;
  };

  for (const tool of data.tools) item(tool.id, tool.item, 'tool');
  for (const cost of data.extensionCost.items) item('extension cost', cost.item);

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

  // Placeable objects: each placeable item places at least one object, and only placeable items do. Several
  // are the ways it can be turned (lot 4.5): they differ by their look only, so turning an object never
  // changes the room it takes, whether it blocks, what it holds or what takes it back.
  const placedBy = new Map<string, (typeof data.objects)[number]>();
  const rulesOf = (o: (typeof data.objects)[number]): string =>
    JSON.stringify([o.footprint, o.blocking, o.on, o.removedWith, o.storage, o.layer, o.surface, o.house, o.limit]);
  for (const object of data.objects) {
    const found = item(object.id, object.item);
    if (found && found.category !== 'placeable') issues.push(`${object.id}: ${object.item} is not a placeable item`);
    const first = placedBy.get(object.item);
    if (first && rulesOf(first) !== rulesOf(object))
      issues.push(`${object.id}: a turn of ${first.id} must keep its footprint, blocking, ground, storage and layer`);
    if (!first) placedBy.set(object.item, object);
    if (object.storage !== undefined && object.look.kind !== 'chest') issues.push(`${object.id}: only a chest stores`);
    // Flat looks lie on the floor, and only they; the floor never blocks.
    const flat = object.look.kind === 'blob' || object.look.kind === 'flat';
    if (flat !== (object.layer === 'floor')) issues.push(`${object.id}: a flat look lies on the floor, and only it`);
    if (object.layer === 'floor' && object.blocking) issues.push(`${object.id}: what lies on the floor never blocks`);
    // Removed with no tool: build mode only, for a house; anything else is taken back with its tool.
    if (object.removedWith.length === 0 && !object.house) issues.push(`${object.id}: needs a tool that takes it back`);
    issues.push(...houseIssues(object));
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
    const harvest = resource.harvest;
    if (harvest?.fruit) {
      item(resource.id, harvest.fruit.item);
      // Its tool shakes the fruit off: a tree picked by hand has nothing to shake it with.
      if (harvest.tool === 'hand') issues.push(`${resource.id}: fruit is shaken off by a tool`);
    }
  }
  for (const stack of data.starterKit) {
    const found = item('starter kit', stack.item);
    if (found && stack.qty > found.stackSize)
      issues.push(`starter kit: ${stack.qty} x ${stack.item} exceeds its stack size`);
  }

  // Skills: rising levels, and sources that each name something of the content.
  const subjects = [...resources.keys(), ...crops.keys(), ...recipes.keys(), ...items.keys()];
  for (const skill of data.skills) {
    if (skill.levels.some((need, i) => i > 0 && need <= (skill.levels[i - 1] ?? 0)))
      issues.push(`${skill.id}: levels must need more experience each time`);
    for (const source of skill.sources) {
      const of = source.of;
      if (of === undefined) continue;
      const matches = of.endsWith('.*') ? subjects.some((s) => s.startsWith(of.slice(0, -1))) : subjects.includes(of);
      if (!matches) issues.push(`${skill.id}: "${of}" matches nothing of the content`);
    }
    // A bonus is reached by a level of the skill, and only for what the skill itself rewards.
    for (const perk of skill.perks ?? []) {
      if (perk.level > skill.levels.length) issues.push(`${skill.id}: no level ${perk.level} to reach its bonus`);
      const fed = skill.sources.some(
        (s) => s.on === perk.on && (perk.of === undefined ? s.of === undefined : s.of === perk.of),
      );
      if (!fed)
        issues.push(
          `${skill.id}: its bonus on ${perk.on} ${perk.of ?? ''} rewards nothing it gives experience for`
            .replace(/ +$/, '')
            .replace('  ', ' '),
        );
    }
  }

  // What unlocks a recipe exists: a level its skill has, a page of the collection.
  for (const recipe of data.recipes) {
    const unlock = recipe.unlock;
    if (!unlock) continue;
    if ('skill' in unlock) {
      const skill = data.skills.find((s) => s.id === unlock.skill);
      if (!skill) issues.push(`${recipe.id}: unknown skill ${unlock.skill}`);
      else if (unlock.level > skill.levels.length)
        issues.push(`${recipe.id}: ${unlock.skill} has no level ${unlock.level}`);
    } else if (!data.collections.some((p) => p.id === unlock.collection))
      issues.push(`${recipe.id}: unknown page ${unlock.collection}`);
  }

  // The letters: what they count names something of the content, their rewards are items, their chains lead
  // back to a first letter (no letter waits for itself).
  for (const quest of data.quests) {
    const of = quest.goal.of;
    if (of !== undefined) {
      const matches = of.endsWith('.*') ? subjects.some((s) => s.startsWith(of.slice(0, -1))) : subjects.includes(of);
      if (!matches) issues.push(`${quest.id}: "${of}" matches nothing of the content`);
    }
    for (const stack of quest.reward) item(quest.id, stack.item);
    const seen = new Set<string>([quest.id]);
    for (let before = quest.after; before !== undefined; before = quests.get(before)?.after) {
      if (!quests.has(before)) {
        issues.push(`${quest.id}: comes after unknown ${before}`);
        break;
      }
      if (seen.has(before)) {
        issues.push(`${quest.id}: its chain loops`);
        break;
      }
      seen.add(before);
    }
  }

  // An achievement can be reached: a level its skill has, a page, no more letters or finds than exist.
  const findable = new Set([...items.keys()]).size;
  for (const a of [...data.achievements, ...data.cosmetics]) {
    if (!a.needs) continue;
    const needs = a.needs;
    if ('skill' in needs) {
      const skill = data.skills.find((s) => s.id === needs.skill);
      if (!skill) issues.push(`${a.id}: unknown skill ${needs.skill}`);
      else if (needs.level > skill.levels.length) issues.push(`${a.id}: ${needs.skill} has no level ${needs.level}`);
    } else if ('collection' in needs) {
      if (!collections.has(needs.collection)) issues.push(`${a.id}: unknown page ${needs.collection}`);
    } else if ('letters' in needs) {
      if (needs.letters > data.quests.length) issues.push(`${a.id}: only ${data.quests.length} letters exist`);
    } else if (needs.found > findable) issues.push(`${a.id}: only ${findable} items can be found`);
  }

  // The wardrobe: every value the game draws, each once, and the first of each family worn from the start.
  const worn = new Set<string>();
  for (const c of data.cosmetics) {
    const values: readonly string[] = LOOK_VALUES[c.family];
    if (!values.includes(c.value)) issues.push(`${c.id}: the game draws no ${c.family} ${c.value}`);
    if (worn.has(`${c.family}.${c.value}`)) issues.push(`${c.id}: ${c.family} ${c.value} is already in the wardrobe`);
    worn.add(`${c.family}.${c.value}`);
    if (c.value === DEFAULT_LOOK[c.family] && c.needs) issues.push(`${c.id}: the first ${c.family} needs nothing`);
  }
  for (const family of LOOK_FAMILIES)
    for (const value of LOOK_VALUES[family])
      if (!worn.has(`${family}.${value}`)) issues.push(`the wardrobe lacks ${family} ${value}`);

  issues.push(...economyIssues(data, items));

  // The collection: each page holds items of the content, and an item lies on one page only.
  const onPage = new Map<string, string>();
  for (const page of data.collections)
    for (const itemId of page.items) {
      item(page.id, itemId);
      const other = onPage.get(itemId);
      if (other) issues.push(`${page.id}: ${itemId} is already on ${other}`);
      onPage.set(itemId, page.id);
    }

  // Every named thing (items, stations, extension modules, skills, collection pages) has a French name; no
  // translation points at nothing.
  const named = [
    ...items.keys(),
    ...stations.keys(),
    ...extensions.keys(),
    ...skills.keys(),
    ...collections.keys(),
    ...quests.keys(),
    ...achievements.keys(),
    ...cosmetics.keys(),
  ];
  for (const id of named) if (!locale[nameKey(id)]) issues.push(`${id}: missing translation ${nameKey(id)}`);
  // A letter also has its text, an achievement its title.
  const texts = [
    ...[...quests.keys()].map((id) => `${id}.text`),
    ...[...achievements.keys()].map((id) => `${id}.title`),
  ];
  for (const key of texts) if (!locale[key]) issues.push(`missing translation ${key}`);
  const known = new Set([...named.map(nameKey), ...texts]);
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
            extensions,
            extensionCost: data.extensionCost,
            starterKit: data.starterKit,
            farming: data.farming,
            skills,
            collections,
            quests,
            achievements,
            cosmetics,
            clock: data.clock,
            economy: data.economy,
            sellPrice: new Map(data.economy.prices.map((p) => [p.item, p.sell])),
            buyPrice: new Map(data.economy.counter.map((c) => [c.item, c.buy])),
          }
        : null,
    issues,
  };
}

/** Atlas references used by the content, for the cross-check against the asset manifest. */
/** A house's rules and look agree, and its door, windows and chimney are in its front wall (lot 4.6). */
function houseIssues(object: RawContent['objects'][number]): string[] {
  const { id, footprint, house, look } = object;
  if (!house) {
    const issues = look.kind === 'house' ? [`${id}: a house look needs house rules`] : [];
    if (footprint.width > 3 || footprint.height > 3) issues.push(`${id}: only a house is wider or deeper than 3`);
    return issues;
  }
  if (look.kind !== 'house') return [`${id}: a house needs a house look`];
  const issues: string[] = [];
  if (footprint.height < 3) issues.push(`${id}: a house has a back wall, an interior and a front wall`);
  if (!object.blocking || object.layer || object.storage !== undefined)
    issues.push(`${id}: a house blocks by its walls, stands, and stores nothing`);
  const columns = [house.door, ...look.windows, ...(look.chimney === undefined ? [] : [look.chimney])];
  if (columns.some((c) => c >= footprint.width)) issues.push(`${id}: door, windows and chimney stand within its width`);
  if (look.windows.includes(house.door)) issues.push(`${id}: a window where the door is`);
  return issues;
}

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
    if (r.harvest?.fall) plainAnimations.set(r.harvest.fall, r.id);
    if (r.harvest?.fruit) {
      plainAnimations.set(r.harvest.fruit.hanging, r.id);
      plainAnimations.set(r.harvest.fruit.grow, r.id);
      plainAnimations.set(r.harvest.fruit.crownGrow, r.id);
    }
  }
  for (const d of raw.decor) frames.set(d.sprite, d.id);
  for (const t of raw.tools) animations.set(t.animation, t.id);
  for (const o of raw.objects) {
    if (o.look.kind === 'sprite' || o.look.kind === 'flat') frames.set(o.look.sprite, o.id);
    if (o.look.kind === 'connected' || o.look.kind === 'blob') tilesets.set(o.look.tileset, o.id);
    if (o.look.kind === 'chest') plainAnimations.set(o.look.animation, o.id);
    if (o.look.kind === 'house') {
      for (const part of HOUSE_WALL_PARTS) frames.set(`${o.look.walls}/${part}`, o.id);
      for (const part of HOUSE_ROOF_PARTS) frames.set(`${o.look.roof}/${part}`, o.id);
      plainAnimations.set(o.look.door, o.id);
    }
  }
  return { frames, animations, plainAnimations, tilesets };
}

/**
 * The prices hold together (lot 6.2): every item has a price or is never taken, the counter sells for more
 * than the crate pays, a craft adds at most `maxCraftMarkup` to what its inputs sell for, and nothing bought
 * at the counter, crafted or not, sells for as much as it cost: no way to make Solins from nothing.
 * Growing a bought seed is not such a way: it takes the crop's time and the player's care.
 */
function economyIssues(data: RawContent, items: ReadonlyMap<string, unknown>): string[] {
  const issues: string[] = [];
  const { prices, unsellable, counter, maxCraftMarkup } = data.economy;
  const sell = new Map<string, number>();
  for (const p of prices) {
    if (sell.has(p.item)) issues.push(`economy: ${p.item} priced twice`);
    sell.set(p.item, p.sell);
  }
  for (const id of unsellable) if (sell.has(id)) issues.push(`economy: ${id} is priced and never taken`);
  for (const id of [...sell.keys(), ...unsellable, ...counter.map((c) => c.item)])
    if (!items.has(id)) issues.push(`economy: unknown item ${id}`);
  for (const id of items.keys())
    if (!sell.has(id) && !unsellable.includes(id)) issues.push(`economy: ${id} has no price`);
  const cost = new Map<string, number>();
  for (const c of counter) {
    const price = sell.get(c.item);
    if (price === undefined) issues.push(`economy: the counter sells ${c.item}, which the crate never takes`);
    else if (c.buy <= price) issues.push(`economy: ${c.item} costs ${c.buy} at the counter and sells for ${price}`);
    cost.set(c.item, c.buy);
  }
  const value = (stacks: readonly { item: string; qty: number }[], of: ReadonlyMap<string, number>) =>
    stacks.reduce<number | undefined>((sum, s) => {
      const each = of.get(s.item);
      return sum === undefined || each === undefined ? undefined : sum + each * s.qty;
    }, 0);
  for (const recipe of data.recipes) {
    const inputs = value(recipe.inputs, sell);
    const outputs = value(recipe.outputs, sell);
    if (inputs !== undefined && outputs !== undefined && outputs > inputs * maxCraftMarkup)
      issues.push(`economy: ${recipe.id} sells for ${outputs}, more than ${maxCraftMarkup} × its inputs (${inputs})`);
  }
  // What can be had from the counter, through crafts: its cheapest cost, then never sold for as much.
  for (let changed = true; changed;) {
    changed = false;
    for (const recipe of data.recipes) {
      const spent = value(recipe.inputs, cost);
      if (spent === undefined) continue;
      const made = recipe.outputs.reduce((n, s) => n + s.qty, 0);
      for (const out of recipe.outputs) {
        const each = spent / made;
        if (each < (cost.get(out.item) ?? Infinity)) {
          cost.set(out.item, each);
          changed = true;
        }
      }
    }
  }
  for (const [item, spent] of cost) {
    const price = sell.get(item);
    if (price !== undefined && price >= spent)
      issues.push(`economy: ${item} costs ${Math.round(spent * 100) / 100} from the counter and sells for ${price}`);
  }
  return issues;
}
