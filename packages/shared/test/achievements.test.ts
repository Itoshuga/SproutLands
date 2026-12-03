// Achievements (lot 5.6): read from the progression the server keeps, nothing counted twice; a title request
// is read only when well formed.
import { describe, expect, it } from 'vitest';
import { type AchievementRule, achieved, emptyProgress, parseTitleRequest, type SkillRule } from '../src/index.ts';

const SKILLS: SkillRule[] = [{ id: 'skill.farming', levels: [10, 30], sources: [] }];
const PAGES = [{ id: 'collection.wood', items: ['item.log', 'item.stick'] }];
const RULES: AchievementRule[] = [
  { id: 'achievement.farmer', needs: { skill: 'skill.farming', level: 2 } },
  { id: 'achievement.curious', needs: { found: 2 } },
  { id: 'achievement.wood', needs: { collection: 'collection.wood' } },
  { id: 'achievement.letters', needs: { letters: 1 } },
];

describe('achievements', () => {
  it('reaches nothing at first, then each from its own part of the progression', () => {
    expect(achieved(emptyProgress(), RULES, SKILLS, PAGES)).toEqual([]);
    const progress = {
      xp: { 'skill.farming': 30 },
      found: ['item.log', 'item.stick'],
      quests: { done: ['quest.a'], counts: {} },
    };
    expect(achieved(progress, RULES, SKILLS, PAGES)).toEqual([
      'achievement.farmer',
      'achievement.curious',
      'achievement.wood',
      'achievement.letters',
    ]);
    expect(achieved({ xp: { 'skill.farming': 29 }, found: ['item.log'] }, RULES, SKILLS, PAGES)).toEqual([]);
  });

  it('reads a title request only when well formed', () => {
    expect(parseTitleRequest({ title: 'achievement.farmer' })).toEqual({ title: 'achievement.farmer' });
    expect(parseTitleRequest({ title: null })).toEqual({ title: null });
    expect(parseTitleRequest({ title: 'recipe.planks' })).toBeUndefined();
    expect(parseTitleRequest({})).toBeUndefined();
  });
});
