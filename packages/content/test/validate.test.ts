import { describe, expect, it } from 'vitest';
import { extensionCostOf, LOCALES, loadContent, RAW_CONTENT, validateContent } from '../src/index.ts';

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
    (content['recipes'] as { category: string }[])[0]!.category = 'tools';
    expect(issuesOf(content)[0]).toMatch(/^recipes\.0\.category: /);
  });

  it('rejects recipes whose output is one of their inputs', () => {
    const content = raw();
    (content['recipes'] as { outputs: { item: string }[] }[])[0]!.outputs[0]!.item = 'item.log';
    expect(issuesOf(content)).toContain('recipe.planks: an output is also an input');
  });
});
