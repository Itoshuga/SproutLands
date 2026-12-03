// The look of a character (lot 5.8b): only values the game draws, earned like achievements, and a look worn
// back to the first of a family when a part of it can no longer be worn.
import { describe, expect, it } from 'vitest';
import {
  type CosmeticRule,
  decodeLook,
  DEFAULT_LOOK,
  encodeLook,
  mayWear,
  parseLookRequest,
  type SkillRule,
  validateProgress,
  wornLook,
} from '../src/index.ts';

const SKILLS: SkillRule[] = [{ id: 'skill.farming', levels: [10, 20], sources: [] }];
const CATALOGUE: CosmeticRule[] = [
  { id: 'cosmetic.fur.peach', family: 'fur', value: 'peach', needs: { skill: 'skill.farming', level: 2 } },
  { id: 'cosmetic.collar.red', family: 'collar', value: 'red' },
];

describe('looks', () => {
  it('wears the first of a family always, a free one at once, an earned one once earned, an unknown one never', () => {
    const none = { xp: {}, found: [] };
    expect(mayWear('hat', 'none', none, CATALOGUE, SKILLS, [])).toBe(true);
    expect(mayWear('collar', 'red', none, CATALOGUE, SKILLS, [])).toBe(true);
    expect(mayWear('fur', 'peach', none, CATALOGUE, SKILLS, [])).toBe(false);
    expect(mayWear('fur', 'peach', { xp: { 'skill.farming': 20 }, found: [] }, CATALOGUE, SKILLS, [])).toBe(true);
    expect(mayWear('hat', 'straw', none, CATALOGUE, SKILLS, [])).toBe(false);
  });

  it('shows a part no longer earned as the first of its family', () => {
    const look = { fur: 'peach', collar: 'red', hat: 'none' } as const;
    expect(wornLook({ xp: {}, found: [], look }, CATALOGUE, SKILLS, [])).toEqual({ ...look, fur: 'cream' });
    expect(wornLook({ xp: {}, found: [] }, CATALOGUE, SKILLS, [])).toEqual(DEFAULT_LOOK);
  });

  it('parses only looks the game draws, and travels as a short text', () => {
    expect(parseLookRequest({ fur: 'grey', collar: 'blue', hat: 'bow' })).toEqual({
      fur: 'grey',
      collar: 'blue',
      hat: 'bow',
    });
    expect(parseLookRequest({ fur: 'gold', collar: 'blue', hat: 'bow' })).toBeUndefined();
    expect(parseLookRequest({ fur: 'grey', collar: 'blue', hat: 'bow', speed: 2 })).toBeUndefined();
    expect(encodeLook(DEFAULT_LOOK)).toBe('');
    expect(decodeLook(encodeLook({ fur: 'grey', collar: 'blue', hat: 'bow' }))).toEqual({
      fur: 'grey',
      collar: 'blue',
      hat: 'bow',
    });
    expect(decodeLook('gold.x.y')).toEqual(DEFAULT_LOOK);
  });

  it('refuses a stored look the game cannot draw', () => {
    expect(validateProgress({ xp: {}, found: [], look: { fur: 'gold' } as never })).toEqual(['invalid look']);
  });
});
