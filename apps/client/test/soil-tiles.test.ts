import { describe, expect, it } from 'vitest';
import { BY_NEIGHBOURS, CENTRES, CLODS, NOTCHES, soilClods, soilFrame, tilledFrame } from '../src/world/soil-tiles.ts';

/** The frame of every tilled tile of a field drawn with '#'. */
function frames(field: readonly string[]): Map<string, string> {
  const tilled = (x: number, y: number): boolean => field[y]?.[x] === '#';
  const out = new Map<string, string>();
  field.forEach((row, y) => [...row].forEach((c, x) => c === '#' && out.set(`${x},${y}`, soilFrame(tilled, x, y))));
  return out;
}

describe('tilled soil tiles', () => {
  it('have a tile for every set of four neighbours', () => {
    expect(
      Object.keys(BY_NEIGHBOURS)
        .map(Number)
        .sort((a, b) => a - b),
    ).toEqual([...Array(16).keys()]);
  });

  it('draw a lone plot, strips and a block with its corners and edges', () => {
    expect(frames(['#'])).toEqual(new Map([['0,0', tilledFrame(36)]]));
    expect(frames(['###'])).toEqual(
      new Map([
        ['0,0', tilledFrame(33)],
        ['1,0', tilledFrame(34)],
        ['2,0', tilledFrame(35)],
      ]),
    );
    const block = frames(['###', '###', '###']);
    expect([block.get('0,0'), block.get('2,0'), block.get('0,2'), block.get('2,2')]).toEqual(
      [0, 2, 22, 24].map(tilledFrame),
    );
    expect([block.get('1,0'), block.get('0,1'), block.get('2,1'), block.get('1,2')]).toEqual(
      [1, 11, 13, 23].map(tilledFrame),
    );
    expect(CENTRES.map(tilledFrame)).toContain(block.get('1,1'));
  });

  it('round the inner corner of an L, and keep the same centre wherever it is drawn again', () => {
    // The centre of the L's corner is tilled on four sides; only its south-east diagonal is not.
    const l = frames(['###', '###', '##.']);
    expect(l.get('1,1')).toBe(tilledFrame(NOTCHES.se));
    const once = frames(['....', '.###', '.###', '.###']);
    const again = frames(['....', '.###', '.###', '.###']);
    expect(once.get('2,2')).toBe(again.get('2,2'));
  });

  it('lay clods on plain tiles only, never a second time on a centre that has its own', () => {
    expect(CLODS.map(tilledFrame)).toContain(soilClods(tilledFrame(36), 3, 4));
    expect(soilClods(tilledFrame(12), 0, 0)).toBeDefined();
    for (const centre of CENTRES.filter((c) => c !== 12)) expect(soilClods(tilledFrame(centre), 0, 0)).toBeUndefined();
  });
});
