import { describe, expect, it } from 'vitest';
import { nearestSlot, slotCentre, slotTowards } from '../src/world/extension-slots.ts';

// The places around a start island grown once to the north: north of it, west and south of the start,
// and the two sides of the northern module.
const SLOTS = [
  { mx: 0, my: -2 },
  { mx: -1, my: -1 },
  { mx: 0, my: 1 },
  { mx: -1, my: 0 },
];

describe('choosing where the island grows', () => {
  it('centres a place in the middle of its 10 × 10 tiles', () => {
    expect(slotCentre({ mx: 0, my: 0 })).toEqual({ x: 80, y: 80 });
    expect(slotCentre({ mx: -1, my: 2 })).toEqual({ x: -80, y: 400 });
  });

  it('opens on the place nearest the player, and on none when there is none', () => {
    expect(nearestSlot(SLOTS, { x: 80, y: 150 })).toBe(2); // the player at the south of the start
    expect(nearestSlot(SLOTS, { x: 10, y: 60 })).toBe(3); // by the west shore
    expect(nearestSlot([], { x: 0, y: 0 })).toBe(-1);
  });

  it('follows the arrows to the nearest place that way, straight ahead first', () => {
    const south = { mx: 0, my: 1 };
    // Straight above (three modules up) and up-and-aside (one up, one aside) score alike: the aligned one wins.
    expect(slotTowards(SLOTS, south, 'up')).toBe(0);
    expect(slotTowards([...SLOTS].reverse(), south, 'up')).toBe(3); // whatever the order of the places
    expect(slotTowards(SLOTS, south, 'left')).toBe(3);
    expect(slotTowards(SLOTS, south, 'down')).toBe(-1); // nothing further south
    expect(slotTowards(SLOTS, { mx: -1, my: 0 }, 'up')).toBe(1);
    expect(slotTowards(SLOTS, { mx: -1, my: 0 }, 'right')).toBe(2); // one right and one down, nearer than the north
  });
});
