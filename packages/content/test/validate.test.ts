import { canPlace, createIslandDocument, extendIsland, extensionRefusal, MODULE_SIZE } from '@cozy/shared';
import { describe, expect, it } from 'vitest';
import { extensionCostOf, gameCatalog, LOCALES, loadContent, RAW_CONTENT, validateContent } from '../src/index.ts';

const fr = LOCALES['fr'] ?? {};
/** Deep copy of the real content, to break one rule at a time. */
const raw = (): Record<string, unknown[]> & { version: { contentVersion: string } } =>
  structuredClone(RAW_CONTENT) as Record<string, unknown[]> & { version: { contentVersion: string } };
const issuesOf = (content: unknown, locale = fr): readonly string[] => validateContent(content, locale).issues;

describe('shipped content', () => {
  it('is valid and indexed by id', () => {
    const content = loadContent();
    expect(content.contentVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(content.crops.get('crop.carrot')?.seedItem).toBe('item.carrot.seeds');
    expect(content.items.get('item.hoe')?.stackSize).toBe(1);
  });

  it('lets a player without a pickaxe make one, from what they gather without it and comes back', () => {
    const content = loadContent();
    // What the island gives again and again without a pickaxe (a source that never comes back could be used
    // up before the pickaxe is lost), then everything the workbench makes from it.
    const reachable = new Set<string>();
    for (const resource of content.resources.values())
      if (resource.harvest && resource.harvest.tool !== 'pickaxe' && resource.harvest.regrowMs !== undefined)
        for (const drop of resource.harvest.drops) reachable.add(drop.item);
    for (let grew = true; grew;) {
      grew = false;
      for (const recipe of content.recipes.values())
        if (recipe.inputs.every((input) => reachable.has(input.item)))
          for (const output of recipe.outputs)
            if (!reachable.has(output.item)) grew = reachable.add(output.item) !== null;
    }
    expect(reachable.has('item.pickaxe')).toBe(true);
    expect(content.recipes.get('recipe.pickaxe')?.category).toBe('tool');
  });
});

describe('validateContent', () => {
  it('rejects malformed shapes with the path of the problem', () => {
    const content = raw();
    (content['items'] as { stackSize: number }[])[0]!.stackSize = 0;
    expect(issuesOf(content)).toEqual([expect.stringMatching(/^items\.0\.stackSize: /)]);
  });

  it('rejects unknown fields instead of ignoring typos', () => {
    const content = raw();
    (content['tools'] as Record<string, unknown>[])[0]!['coolDown'] = 1;
    expect(issuesOf(content)[0]).toMatch(/^tools\.0/);
  });

  it('rejects duplicate ids and dangling references', () => {
    const content = raw();
    content['stations']!.push(structuredClone(content['stations']![0]));
    (content['recipes'] as { inputs: { item: string }[] }[])[0]!.inputs[0]!.item = 'item.missing';
    expect(issuesOf(content)).toEqual(
      expect.arrayContaining([
        'station.workbench: declared more than once',
        'recipe.planks: unknown item item.missing',
      ]),
    );
  });

  it('checks categories, crop stages and produce ranges', () => {
    const content = raw();
    const crop = (
      content['crops'] as { seedItem: string; stages: { fromProgress: number }[]; produce: { min: number } }[]
    )[0]!;
    crop.seedItem = 'item.log';
    crop.stages[1]!.fromProgress = 0;
    crop.produce.min = 5;
    expect(issuesOf(content)).toEqual(
      expect.arrayContaining([
        'crop.carrot: item.log must be a seed, not a material',
        'crop.carrot: stage progress must strictly increase',
        'crop.carrot: produce min is above max',
        'item.carrot.seeds: no crop grows from this seed',
      ]),
    );
  });

  it('requires a French name for every item and station, and no orphan translation', () => {
    const locale = { ...fr, 'item.ghost.name': 'Fantôme' };
    delete (locale as Record<string, string>)['item.axe.name'];
    expect(issuesOf(raw(), locale)).toEqual([
      'item.axe: missing translation item.axe.name',
      'translation item.ghost.name matches no content',
    ]);
  });

  it('validates module templates with the joining rules of the island', () => {
    const content = raw();
    type Template = {
      terrain: string[];
      resources: { def: string; x: number; y: number }[];
      spawn: { x: number; y: number };
    };
    const start = (content['modules'] as Template[])[0]!;
    start.terrain[1] = 'gssggggsss'; // grass on the shoreline, next to the water
    start.resources.push({ def: 'resource.tree.oak', x: 0, y: 0 }, { def: 'resource.mystery', x: 4, y: 4 });
    start.spawn = { x: 6, y: 2 }; // inside the apple tree
    const issues = issuesOf(content);
    expect(issues).toEqual(
      expect.arrayContaining([
        'module.start: tile 0,1: grass must have ground on all 8 sides (incoherent edge)',
        expect.stringMatching(/^module\.start: resource .* \(resource\.tree\.oak\): tile 0,0 is not grass$/),
        'module.start: spawn: occupied by a blocking resource or object',
      ]),
    );
    expect(issues.some((i) => /resource\.mystery\): unknown definition$/.test(i))).toBe(true);
  });

  it('joins every extension template to the island, and reports one that cannot face the sea', () => {
    const content = loadContent();
    expect([...content.extensions.keys()].sort()).toEqual([
      'module.beach',
      'module.grove',
      'module.meadow',
      'module.pond',
      'module.quarry',
    ]);
    const broken = raw();
    const extensions = broken['extensions'] as { id: string; terrain: string[] }[];
    const meadow = extensions.find((e) => e.id === 'module.meadow');
    if (!meadow) throw new Error('no meadow');
    meadow.terrain[4] = 'sggggggggg'; // grass on its east edge: it would touch the water
    const issues = issuesOf(broken);
    expect(issues.some((i) => i.startsWith('module.meadow at') && /grass/.test(i))).toBe(true);
  });

  it('prices the n-th extension higher than the one before, in items that exist', () => {
    const content = loadContent();
    const first = extensionCostOf(content, 1);
    const tenth = extensionCostOf(content, 10);
    expect(first.length).toBeGreaterThan(0);
    for (const stack of tenth) {
      expect(content.items.has(stack.item)).toBe(true);
      expect(stack.qty).toBeGreaterThanOrEqual(first.find((s) => s.item === stack.item)?.qty ?? 0);
    }
  });

  it('requires the starting module and well-formed terrain text', () => {
    const content = raw();
    (content['modules'] as { id: string; terrain: string[] }[])[0]!.terrain[0] = 'sss';
    expect(issuesOf(content)).toContain('module.start: terrain row 0 must have 10 characters');
    const none = raw();
    none['modules'] = [];
    expect(issuesOf(none)).toContain('module.start: the starting module template is missing');
  });

  it('keeps the ways an item turns alike but for their look (lot 4.5)', () => {
    const content = raw();
    type Obj = { id: string; footprint: { width: number }; blocking: boolean };
    const chair = (content['objects'] as Obj[]).find((o) => o.id === 'object.chair.left')!;
    chair.footprint.width = 2;
    expect(issuesOf(content)).toContain(
      'object.chair.left: a turn of object.chair.right must keep its footprint, blocking, ground, storage and layer',
    );
    expect(issuesOf(raw())).toEqual([]);
  });

  it('lays flat looks, and only them, on the floor, which never blocks (lot 4.5)', () => {
    type Obj = { id: string; look: { kind: string }; layer?: string; blocking: boolean };
    const objectOf = (content: ReturnType<typeof raw>, id: string): Obj =>
      (content['objects'] as Obj[]).find((o) => o.id === id)!;
    const standing = raw();
    delete objectOf(standing, 'object.rug.green').layer;
    expect(issuesOf(standing)).toContain('object.rug.green: a flat look lies on the floor, and only it');
    const sunk = raw();
    objectOf(sunk, 'object.table').layer = 'floor';
    expect(issuesOf(sunk)).toEqual(
      expect.arrayContaining([
        'object.table: a flat look lies on the floor, and only it',
        'object.table: what lies on the floor never blocks',
      ]),
    );
  });

  it('files every recipe under a known category', () => {
    const content = raw();
    (content['recipes'] as { category: string }[])[0]!.category = 'weapons';
    expect(issuesOf(content)[0]).toMatch(/^recipes\.0\.category: /);
  });

  it('keeps a house whole and its door, windows and chimney on its front (lot 4.6)', () => {
    type House = {
      id: string;
      footprint: { width: number; height: number };
      blocking: boolean;
      layer?: string;
      look: { kind: string; windows?: number[]; chimney?: number };
      house?: { door: number };
    };
    const houseOf = (content: ReturnType<typeof raw>): House =>
      (content['objects'] as House[]).find((o) => o.id === 'object.house')!;
    expect(issuesOf(raw())).toEqual([]);
    const flat = raw();
    houseOf(flat).footprint.height = 2;
    houseOf(flat).blocking = false;
    expect(issuesOf(flat)).toEqual(
      expect.arrayContaining([
        'object.house: a house has a back wall, an interior and a front wall',
        'object.house: a house blocks by its walls, stands, and stores nothing',
      ]),
    );
    const windowed = raw();
    houseOf(windowed).look.windows = [2, 7];
    expect(issuesOf(windowed)).toEqual(
      expect.arrayContaining([
        'object.house: door, windows and chimney stand within its width',
        'object.house: a window where the door is',
      ]),
    );
    const plain = raw();
    delete houseOf(plain).house;
    expect(issuesOf(plain)).toEqual(
      expect.arrayContaining([
        'object.house: a house look needs house rules',
        'object.house: only a house is wider or deeper than 3',
      ]),
    );
    const big = raw();
    (big['objects'] as House[]).find((o) => o.id === 'object.table')!.footprint.width = 4;
    expect(issuesOf(big)).toContain('object.table: only a house is wider or deeper than 3');
  });

  it('leaves room for the house on every extension, whichever side it joins (lot 4.6)', () => {
    const content = loadContent();
    const catalog = gameCatalog(content);
    const start = content.modules.get('module.start');
    if (!start) throw new Error('no start module');
    let n = 0;
    const island = createIslandDocument(start, content.contentVersion, () => `t${++n}`);
    for (const template of content.extensions.values()) {
      for (const [mx, my] of [
        [0, -1],
        [1, 0],
        [0, 1],
        [-1, 0],
      ] as const) {
        if (extensionRefusal(island, mx, my)) continue;
        const grown = extendIsland(island, mx, my, template, () => `t${++n}`);
        const anchors = Array.from({ length: MODULE_SIZE * MODULE_SIZE }, (_, i) => ({
          x: mx * MODULE_SIZE + (i % MODULE_SIZE),
          y: my * MODULE_SIZE + Math.floor(i / MODULE_SIZE),
        }));
        const fits = anchors.some(({ x, y }) => canPlace(grown, catalog, 'object.house', x, y));
        expect(fits, `${template.id} at ${mx},${my}`).toBe(true);
      }
    }
  });

  it('rejects recipes whose output is one of their inputs', () => {
    const content = raw();
    (content['recipes'] as { outputs: { item: string }[] }[])[0]!.outputs[0]!.item = 'item.log';
    expect(issuesOf(content)).toContain('recipe.planks: an output is also an input');
  });

  it('keeps every achievement within reach, each with its title (lot 5.6)', () => {
    const content = raw();
    const list = content['achievements'] as { id: string; needs: unknown }[];
    list[0]!.needs = { skill: 'skill.farming', level: 11 };
    list[1]!.needs = { letters: 99 };
    list[2]!.needs = { found: 9999 };
    list[3]!.needs = { collection: 'collection.moon' };
    expect(issuesOf(content).map((i) => i.replace(/only \d+/, 'only N'))).toEqual([
      'achievement.green-thumb: skill.farming has no level 11',
      'achievement.fields: only N letters exist',
      'achievement.woods: only N items can be found',
      'achievement.stone: unknown page collection.moon',
    ]);
  });

  it('chains letters back to a first one, counting and rewarding things of the content (lot 5.5)', () => {
    const content = raw();
    const quests = content['quests'] as { id: string; after?: string; goal: { of?: string }; reward: unknown[] }[];
    quests[0]!.after = 'quest.farm.harvest'; // till → harvest → plant → till: a loop
    quests[3]!.goal.of = 'resource.palm.*';
    quests[6]!.reward = [{ item: 'item.unicorn', qty: 1 }];
    quests[7]!.after = 'quest.nowhere';
    expect(issuesOf(content)).toEqual([
      'quest.farm.till: its chain loops',
      'quest.farm.plant: its chain loops',
      'quest.farm.harvest: its chain loops',
      'quest.wood.fell: "resource.palm.*" matches nothing of the content',
      'quest.stone.rocks: unknown item item.unicorn',
      'quest.home.place: comes after unknown quest.nowhere',
      'quest.home.flowers: comes after unknown quest.nowhere',
    ]);
  });

  it('unlocks a recipe by a level its skill has, or a page of the collection (lot 5.4)', () => {
    const content = raw();
    const recipes = content['recipes'] as { id: string; unlock?: unknown }[];
    recipes[0]!.unlock = { skill: 'skill.farming', level: 11 };
    recipes[1]!.unlock = { collection: 'collection.moon' };
    recipes[2]!.unlock = { skill: 'skill.dancing', level: 1 };
    expect(issuesOf(content)).toEqual([
      'recipe.planks: skill.farming has no level 11',
      'recipe.sticks: unknown page collection.moon',
      'recipe.seeds.wheat: unknown skill skill.dancing',
    ]);
  });

  it('reaches a bonus by a level of its skill, for what the skill rewards (lot 5.3)', () => {
    const content = raw();
    const skills = content['skills'] as { id: string; perks?: unknown[] }[];
    const mining = skills.find((s) => s.id === 'skill.mining')!;
    mining.perks = [
      { level: 11, on: 'gathered', of: 'resource.rock.*', chance: 0.1 },
      { level: 5, on: 'crafted', chance: 0.1 },
    ];
    expect(issuesOf(content)).toEqual([
      'skill.mining: no level 11 to reach its bonus',
      'skill.mining: its bonus on crafted rewards nothing it gives experience for',
    ]);
  });

  it('puts each item of the collection on one page, and only items of the content (lot 5.2)', () => {
    const content = raw();
    const pages = content['collections'] as { id: string; items: string[] }[];
    pages[1]!.items.push('item.log', 'item.unicorn');
    expect(issuesOf(content)).toEqual([
      'collection.nature: unknown item item.unicorn',
      'collection.materials: item.log is already on collection.nature',
    ]);
  });

  it('keeps skills rising, fed by things of the content, and named (lot 5.1)', () => {
    const content = raw();
    const skills = content['skills'] as { id: string; levels: number[]; sources: { of?: string }[] }[];
    skills[0]!.levels = [50, 40, 60, 70, 80, 90, 100, 110, 120, 130];
    skills[1]!.sources[0]!.of = 'resource.palm.*';
    skills[2]!.sources[0]!.of = 'resource.nothing';
    expect(issuesOf(content)).toEqual([
      'skill.farming: levels must need more experience each time',
      'skill.foraging: "resource.palm.*" matches nothing of the content',
      'skill.mining: "resource.nothing" matches nothing of the content',
    ]);
    const { ['skill.fishing.name']: _, ...unnamed } = fr;
    expect(issuesOf(raw(), unnamed)).toEqual(['skill.fishing: missing translation skill.fishing.name']);
  });
});
