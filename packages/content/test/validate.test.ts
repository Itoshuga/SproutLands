import { describe, expect, it } from 'vitest';
import { LOCALES, loadContent, RAW_CONTENT, validateContent } from '../src/index.ts';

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

  it('rejects recipes whose output is one of their inputs', () => {
    const content = raw();
    (content['recipes'] as { outputs: { item: string }[] }[])[0]!.outputs[0]!.item = 'item.log';
    expect(issuesOf(content)).toContain('recipe.planks: an output is also an input');
  });
});
