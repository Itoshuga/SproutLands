// A character's progression (lot 5.1): experience from the actions the server applied, levels read from it,
// things found once; and the character document brought to version 3 without losing anything.
import { describe, expect, it } from 'vitest';
import {
  awardProgress,
  bonusChance,
  covers,
  discover,
  emptyProgress,
  emptySlots,
  isUnlocked,
  levelOf,
  MAX_FOUND,
  migrateCharacterDocument,
  type SkillRule,
  validateCharacterDocument,
  validateProgress,
} from '../src/index.ts';

const SKILLS: SkillRule[] = [
  {
    id: 'skill.foraging',
    levels: [10, 30, 60],
    sources: [
      { on: 'gathered', of: 'resource.tree.*', xp: 8 },
      { on: 'gathered', of: 'resource.flower.*', xp: 2 },
      { on: 'hit', of: 'resource.tree.*', xp: 1 },
    ],
  },
  {
    id: 'skill.crafting',
    levels: [10, 30],
    sources: [{ on: 'crafted', xp: 3 }],
    perks: [
      { level: 1, on: 'crafted', chance: 0.1 },
      { level: 2, on: 'crafted', chance: 0.25 },
    ],
  },
  { id: 'skill.fishing', levels: [10], sources: [] },
];

describe('progression', () => {
  it('reads a level from experience: how many thresholds it has reached', () => {
    expect([0, 9, 10, 29, 30, 60, 999].map((xp) => levelOf(xp, [10, 30, 60]))).toEqual([0, 0, 1, 1, 2, 3, 3]);
  });

  it('matches a source by id or by a prefix ending in *', () => {
    expect(covers('resource.tree.*', 'resource.tree.oak')).toBe(true);
    expect(covers('resource.tree.*', 'resource.rock.small')).toBe(false);
    expect(covers('crop.wheat', 'crop.wheat')).toBe(true);
    expect(covers('crop.wheat', 'crop.carrot')).toBe(false);
    expect(covers(undefined, 'anything')).toBe(true);
    expect(covers('crop.*', undefined)).toBe(false);
  });

  it('gives each matching skill its experience, and says when a level is reached', () => {
    const first = awardProgress(
      emptyProgress(),
      [
        { on: 'hit', of: 'resource.tree.oak' },
        { on: 'gathered', of: 'resource.tree.oak' },
        { on: 'crafted', of: 'recipe.planks', times: 4 },
      ],
      SKILLS,
    );
    expect(first.progress.xp).toEqual({ 'skill.foraging': 9, 'skill.crafting': 12 });
    expect(first.changes).toEqual([
      { skill: 'skill.foraging', xp: 9, level: 0, levelled: false },
      { skill: 'skill.crafting', xp: 12, level: 1, levelled: true },
    ]);
    const second = awardProgress(first.progress, [{ on: 'gathered', of: 'resource.flower.pink' }], SKILLS);
    expect(second.changes).toEqual([{ skill: 'skill.foraging', xp: 2, level: 1, levelled: true }]);
  });

  it('changes nothing for what no skill rewards (a skill without sources yet, like fishing)', () => {
    const progress = emptyProgress();
    const result = awardProgress(progress, [{ on: 'tilled' }, { on: 'gathered', of: 'resource.rock.small' }], SKILLS);
    expect(result).toEqual({ progress, changes: [] });
  });

  it('gives the chance of one more from the best bonus reached, and none before its level (lot 5.3)', () => {
    const craft = { on: 'crafted', of: 'recipe.planks' } as const;
    expect(bonusChance(emptyProgress(), SKILLS, craft)).toBe(0);
    expect(bonusChance({ xp: { 'skill.crafting': 10 }, found: [] }, SKILLS, craft)).toBe(0.1);
    expect(bonusChance({ xp: { 'skill.crafting': 30 }, found: [] }, SKILLS, craft)).toBe(0.25);
    expect(bonusChance({ xp: { 'skill.crafting': 30 }, found: [] }, SKILLS, { on: 'gathered', of: 'crop.wheat' })).toBe(
      0,
    );
  });

  it('unlocks by a skill level reached, or by a page whose every item is found (lot 5.4)', () => {
    const pages = [{ id: 'collection.wood', items: ['item.log', 'item.stick'] }];
    const level2 = { skill: 'skill.crafting', level: 2 };
    expect(isUnlocked(level2, { xp: { 'skill.crafting': 29 }, found: [] }, SKILLS, pages)).toBe(false);
    expect(isUnlocked(level2, { xp: { 'skill.crafting': 30 }, found: [] }, SKILLS, pages)).toBe(true);
    expect(isUnlocked({ skill: 'skill.unknown', level: 1 }, emptyProgress(), SKILLS, pages)).toBe(false);
    const page = { collection: 'collection.wood' };
    expect(isUnlocked(page, { xp: {}, found: ['item.log'] }, SKILLS, pages)).toBe(false);
    expect(isUnlocked(page, { xp: {}, found: ['item.stick', 'item.log'] }, SKILLS, pages)).toBe(true);
  });

  it('finds each item once, and never more than its ceiling', () => {
    const first = discover(emptyProgress(), ['item.log', 'item.stick', 'item.log']);
    expect(first.found).toEqual(['item.log', 'item.stick']);
    expect(discover(first.progress, ['item.stick']).found).toEqual([]);
    const full = { xp: {}, found: Array.from({ length: MAX_FOUND }, (_, i) => `item.x${i}`) };
    expect(discover(full, ['item.new']).found).toEqual([]);
  });

  it('refuses a stored progression that could not come from the game', () => {
    expect(validateProgress(emptyProgress())).toEqual([]);
    expect(validateProgress({ xp: { 'skill.a': -1 }, found: [] })).toEqual(['invalid experience in skill.a']);
    expect(validateProgress({ xp: { 'skill.a': 1.5 }, found: [] })).toEqual(['invalid experience in skill.a']);
    expect(validateProgress({ xp: {}, found: ['item.a', 'item.a'] })).toEqual(['things found twice or not named']);
  });
});

describe('the character document, version 3', () => {
  const size = () => 99;

  it('brings version 2 up with no experience, having found what it holds, its bag and requests kept', () => {
    const slots = emptySlots();
    slots[0] = { item: 'item.axe', qty: 1 };
    slots[9] = { item: 'item.log', qty: 12 };
    const stored = { v: 2, slots, recent: [{ id: 'request-0001', outcome: 'gathered' }] };
    const { document, from } = migrateCharacterDocument(stored, [], size);
    expect(from).toBe(2);
    expect(document).toEqual({
      v: 3,
      slots,
      recent: stored.recent,
      progress: { xp: {}, found: ['item.axe', 'item.log'] },
    });
    expect(validateCharacterDocument(document, size)).toEqual([]);
    expect(migrateCharacterDocument(document, [], size)).toEqual({ document, from: 3 });
  });

  it('gives a new character its starting kit, found', () => {
    const { document } = migrateCharacterDocument({}, [{ item: 'item.hoe', qty: 1 }], size);
    expect(document.progress).toEqual({ xp: {}, found: ['item.hoe'] });
  });
});
