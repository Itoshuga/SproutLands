// The common clock (lot 5.7): the same hour for everyone at a server time, gentle dusk and dawn.
import { describe, expect, it } from 'vitest';
import { gameTime, nightAt } from '../src/index.ts';

const RULE = { dayMs: 36 * 60_000 };

describe('the common clock', () => {
  it('turns a server time into a day, an hour and a minute', () => {
    expect(gameTime(0, RULE)).toMatchObject({ day: 0, hour: 0, minute: 0 });
    expect(gameTime(RULE.dayMs / 2, RULE)).toMatchObject({ day: 0, hour: 12, minute: 0 });
    expect(gameTime(RULE.dayMs * 3 + RULE.dayMs / 4 + RULE.dayMs / 96, RULE)).toMatchObject({
      day: 3,
      hour: 6,
      minute: 15,
    });
  });

  it('is day from 6 to 20, night from 22 to 4, and moves gently between', () => {
    expect([7, 12, 19.9].map(nightAt)).toEqual([0, 0, 0]);
    expect([22, 23.5, 0, 3.9].map(nightAt)).toEqual([1, 1, 1, 1]);
    expect(nightAt(21)).toBeCloseTo(0.5);
    expect(nightAt(5)).toBeCloseTo(0.5);
    expect(nightAt(20.5)).toBeLessThan(nightAt(21.5));
    expect(nightAt(4.5)).toBeGreaterThan(nightAt(5.5));
  });
});
