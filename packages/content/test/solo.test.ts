// The synthetic solo player (lot 5.9) on the real content: everything can be reached alone, nothing can be
// lost for good, and how many actions each skill asks.
import { describe, expect, it } from 'vitest';
import { loadContent } from '../src/index.ts';
import { activities, needReached, skillPaces, soloReach } from '../src/solo.ts';

const content = loadContent();
const kit = content.starterKit.map((s) => s.item);
const TOOLS = ['item.hoe', 'item.watering-can', 'item.axe', 'item.pickaxe'];

describe('a solo player', () => {
  const reach = soloReach(content, kit, true);

  it('can hold every item, read every page, open every letter', () => {
    expect([...content.items.keys()].filter((id) => !reach.items.has(id))).toEqual([]);
    expect([...content.collections.keys()].filter((id) => !reach.pages.has(id))).toEqual([]);
    expect([...content.quests.keys()].filter((id) => !reach.letters.has(id))).toEqual([]);
  });

  it('reaches every level of every skill with a source; fishing waits for fishing (phase 7)', () => {
    const missing = [...content.skills.values()].filter((s) => (reach.levels.get(s.id) ?? 0) < s.levels.length);
    expect(missing.map((s) => s.id)).toEqual(['skill.fishing']);
  });

  it('can make every recipe, earn every achievement and every cosmetic', () => {
    const recipes = activities(content).filter((a) => a.name.startsWith('recipe.'));
    expect(recipes.filter((r) => !reach.events.some((e) => e.of === r.name)).map((r) => r.name)).toEqual([]);
    expect(
      [...content.achievements.values()].filter((a) => !needReached(content, reach, a.needs)).map((a) => a.id),
    ).toEqual([]);
    expect(
      [...content.cosmetics.values()].filter((c) => c.needs && !needReached(content, reach, c.needs)).map((c) => c.id),
    ).toEqual([]);
  });

  it('can never lose an item for good: with only its tools, every item comes back', () => {
    const again = soloReach(content, TOOLS, false);
    expect([...content.items.keys()].filter((id) => !again.items.has(id))).toEqual([]);
  });

  it('trains every skill but fishing in a bounded number of actions', () => {
    for (const pace of skillPaces(content, reach))
      if (pace.skill !== 'skill.fishing') expect(pace.actionsTo.last).toBeLessThan(5_000);
  });
});
