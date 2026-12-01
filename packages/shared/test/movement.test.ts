import { describe, expect, it } from 'vitest';
import {
  type Body,
  collides,
  createCollisionMap,
  createIslandDocument,
  facingTile,
  feetTile,
  type IslandDocument,
  type ModuleTemplate,
  MOVEMENT,
  type MoveInput,
  type PlacementRule,
  stepMovement,
  SUBPIXELS,
  withinReach,
} from '../src/index.ts';

const RULES: Record<string, PlacementRule> = {
  tree: { footprint: { width: 1, height: 1 }, blocking: true, on: 'grass' },
  flower: { footprint: { width: 1, height: 1 }, blocking: false, on: 'grass' },
};
const TEMPLATE: ModuleTemplate = {
  id: 'module.test',
  terrain: Array.from({ length: 10 }, (_, y) => (y === 0 || y === 9 ? 'ssssssssss' : 'sggggggggs')),
  spawn: { x: 5, y: 5 },
  dock: { x: 9, y: 5, facing: 'east' },
  resources: [
    { def: 'tree', x: 5, y: 3 },
    { def: 'flower', x: 3, y: 5 },
  ],
  decor: [],
  objects: [],
};
let n = 0;
const island: IslandDocument = createIslandDocument(TEMPLATE, '0.2.0', () => `id-${++n}`);
const map = createCollisionMap(island, (def) => RULES[def]);
const px = (value: number): number => value * SUBPIXELS;
const input = (dx: -1 | 0 | 1, dy: -1 | 0 | 1, run = false): MoveInput => ({ dx, dy, run });
const at = (x: number, y: number): Body => ({ x: px(x), y: px(y), facing: 'down' });
const walk = (from: Body, step: MoveInput, count: number): Body => {
  let body = from;
  for (let i = 0; i < count; i++) body = stepMovement(body, step, map);
  return body;
};

describe('collision map', () => {
  it('blocks water and blocking resources, not flowers, the shore or the pier', () => {
    expect(map.isBlocked(-1, 4)).toBe(true); // sea
    expect(map.isBlocked(5, 3)).toBe(true); // tree
    expect(map.isBlocked(3, 5)).toBe(false); // flower
    expect(map.isBlocked(0, 0)).toBe(false); // sandy shore
    expect([map.isBlocked(10, 5), map.isBlocked(11, 5), map.isBlocked(12, 5)]).toEqual([false, false, true]); // pier, then the boat
  });

  it('tests the feet box, not a single point', () => {
    expect(collides(map, px(5 * 16 + 8), px(4 * 16 + 1))).toBe(true); // feet just below the tree still touch it
    expect(collides(map, px(5 * 16 + 8), px(4 * 16 + 3))).toBe(false); // in contact, not inside
    expect(collides(map, px(5 * 16 - 4), px(4 * 16 + 1))).toBe(false); // beside it, edge to edge
  });
});

describe('stepMovement', () => {
  const start = at(5 * 16 + 8, 6 * 16 + 8);
  const second = 1000 / MOVEMENT.stepMs;

  it('walks and runs at exactly the configured speeds, facing the way it goes', () => {
    expect(walk(start, input(1, 0), second)).toEqual({
      x: start.x + px(MOVEMENT.walkSpeed),
      y: start.y,
      facing: 'right',
    });
    expect(walk(start, input(0, 1, true), second / 2).y).toBe(start.y + px(MOVEMENT.runSpeed / 2));
    expect(stepMovement({ ...start, facing: 'left' }, input(0, 0), map)).toEqual({ ...start, facing: 'left' }); // idle keeps facing
  });

  it('moves no faster on diagonals, and faces horizontally', () => {
    const body = walk(start, input(-1, 1), second / 2);
    const distance = Math.sqrt((body.x - start.x) ** 2 + (body.y - start.y) ** 2) / SUBPIXELS;
    expect(Math.abs(distance - MOVEMENT.walkSpeed / 2)).toBeLessThan(0.5);
    expect(body.facing).toBe('left');
  });

  it('stops in contact with the water, never inside it', () => {
    const shore = walk(start, input(0, 1), 200);
    expect(shore.y).toBe(px(10 * 16)); // feet on the last row of land, exactly at its edge
    expect(collides(map, shore.x, shore.y)).toBe(false);
    const west = walk(start, input(-1, 0, true), 200);
    expect(west.x).toBe(px(MOVEMENT.feet.halfWidth)); // the feet box touches the west edge of the land
  });

  it('slides along an obstacle instead of sticking to it', () => {
    const below = at(5 * 16 + 8, 4 * 16 + 3); // in contact with the tree from below
    const slid = walk(below, input(1, -1), 4);
    expect(slid.y).toBe(below.y);
    expect(slid.x).toBeGreaterThan(below.x);
    // Once past the tree's edge, the same input carries the character up again.
    const past = walk(below, input(1, -1), 12);
    expect(past.y).toBeLessThan(below.y);
  });

  it('is deterministic: a replay from the same body gives the same result', () => {
    const path = [input(1, 0), input(1, -1, true), input(0, -1), input(-1, 1), input(0, 0)];
    const run = () => path.reduce((b, step) => stepMovement(b, step, map), start);
    expect(run()).toEqual(run());
    expect(Number.isInteger(run().x) && Number.isInteger(run().y)).toBe(true);
  });
});

describe('targets', () => {
  it('finds the tile under the feet, the faced tile and the tiles within reach', () => {
    const body: Body = { ...at(5 * 16 + 8, 6 * 16 + 16), facing: 'up' }; // feet on the bottom edge of tile (5, 6)
    expect(feetTile(body)).toEqual({ x: 5, y: 6 });
    expect(facingTile(body)).toEqual({ x: 5, y: 5 });
    expect(facingTile({ ...body, facing: 'left' })).toEqual({ x: 4, y: 6 });
    expect(withinReach(body, { x: 6, y: 7 })).toBe(true);
    expect(withinReach(body, { x: 7, y: 6 })).toBe(false);
  });
});
