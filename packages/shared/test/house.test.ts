// A house (lot 4.6): walls round an interior, in place on the island. Characters walk in through the door
// and are stopped by the walls, the thin side walls included; furniture stands inside, never in the walls nor
// in the way of the door; the house moves with its furniture, is taken back only empty, and an island holds
// one.
import { describe, expect, it } from 'vitest';
import {
  build,
  type BuildContext,
  type BuildRequest,
  canPlace,
  type CharacterDocument,
  collides,
  collisionsOf,
  createIslandDocument,
  emptySlots,
  type GameCatalog,
  houseAround,
  type IslandDocument,
  type ModuleTemplate,
  type ObjectRule,
  objectAt,
  type PlacementRule,
  stepMovement,
  SUBPIXELS,
  tillable,
  useOnTile,
  validateIslandDocument,
} from '../src/index.ts';

const one = { width: 1, height: 1 };
// A house five tiles wide and five deep: back wall, three rows inside, front wall with the door in the middle.
const HOUSE: PlacementRule = {
  footprint: { width: 5, height: 5 },
  blocking: true,
  on: 'ground',
  house: { door: 2, sideWall: 5 },
};
const RULES: Record<string, PlacementRule> = {
  'object.house': HOUSE,
  'object.table': { footprint: one, blocking: true, on: 'ground' },
  'object.bed': { footprint: { width: 1, height: 2 }, blocking: true, on: 'ground' },
  'object.rug': { footprint: one, blocking: false, on: 'ground', layer: 'floor' },
  'object.chest': { footprint: one, blocking: true, on: 'ground', storage: 2 },
  tree: { footprint: one, blocking: true, on: 'ground' },
};
const OBJECTS: Record<string, ObjectRule> = {
  'object.house': { item: 'item.house', removedWith: [], limit: 1 },
  'object.table': { item: 'item.table', removedWith: ['chop'] },
  'object.bed': { item: 'item.bed', removedWith: ['chop'] },
  'object.rug': { item: 'item.rug', removedWith: ['chop'] },
  'object.chest': { item: 'item.chest', removedWith: ['chop'] },
};
const catalog: GameCatalog = {
  placement: (def) => RULES[def],
  stackSize: () => 99,
  harvest: () => undefined,
  tool: (item) =>
    item === 'item.axe'
      ? { action: 'chop', cooldownMs: 0 }
      : item === 'item.hoe'
        ? { action: 'till', cooldownMs: 0 }
        : undefined,
  crop: () => undefined,
  cropOfSeed: () => undefined,
  waterLastsMs: 60_000,
  recipe: () => undefined,
  placeable: (item) => (item.startsWith('item.') ? `object.${item.slice(5)}` : undefined),
  placeables: (item) => (item.startsWith('item.') ? [`object.${item.slice(5)}`] : []),
  object: (def) => OBJECTS[def],
};
// Twenty tiles of grass, a row of sand round them: room for the house and around it.
const TEMPLATE: ModuleTemplate = {
  id: 'module.test',
  terrain: Array.from({ length: 10 }, (_, y) => (y === 0 || y === 9 ? 'ssssssssss' : 'sggggggggs')),
  spawn: { x: 8, y: 8 },
  dock: { x: 9, y: 5, facing: 'east' },
  resources: [{ def: 'tree', x: 8, y: 2 }],
  decor: [],
  objects: [],
};
let n = 0;
const start = createIslandDocument(TEMPLATE, '0.10.0', () => `t${++n}`);
// The house's anchor (front wall, left): x 1 to 5, y 3 (back wall) to 7 (front wall), door at (3, 7).
const house = { id: 'house-1', def: 'object.house', x: 1, y: 7 };
const island: IslandDocument = { ...start, objects: [house] };
const with_ = (...objects: IslandDocument['objects']): IslandDocument => ({ ...island, objects: [house, ...objects] });

const character = (): CharacterDocument => {
  const slots = emptySlots();
  slots[0] = { item: 'item.house', qty: 1 };
  slots[1] = { item: 'item.table', qty: 2 };
  slots[2] = { item: 'item.axe', qty: 1 };
  slots[3] = { item: 'item.hoe', qty: 1 };
  return { v: 3, slots, recent: [], progress: { xp: {}, found: [] } };
};
/** Feet in the middle of a tile's bottom, in sixteenths. */
const feetOn = (x: number, y: number) =>
  ({ x: (x * 16 + 8) * SUBPIXELS, y: (y * 16 + 14) * SUBPIXELS, facing: 'up' }) as const;
let ids = 0;
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
const act = (request: WithoutId<BuildRequest>, overrides: Partial<BuildContext> = {}) =>
  build(
    { island, character: character(), body: feetOn(3, 8), catalog, newId: () => `o${++ids}`, ...overrides },
    { id: 'request-0001', ...request },
  );

describe('house: walls, door and interior', () => {
  it('is a valid island, the house blocking by its walls only', () => {
    expect(validateIslandDocument(island, catalog.placement)).toEqual([]);
    const map = collisionsOf(island, catalog);
    expect(map.isBlocked(1, 3)).toBe(true); // back wall
    expect(map.isBlocked(5, 7)).toBe(true); // front wall
    expect(map.isBlocked(3, 7)).toBe(false); // the door
    expect(map.isBlocked(2, 5)).toBe(false); // inside
  });

  it('lets a character walk in through the door, and stops it at the walls', () => {
    const map = collisionsOf(island, catalog);
    let body: { x: number; y: number; facing: 'up' | 'down' | 'left' | 'right' } = feetOn(3, 8);
    for (let i = 0; i < 40; i++) body = stepMovement(body, { dx: 0, dy: -1, run: false }, map);
    // Up through the doorway, then on until the back wall: feet at the top of the first row inside.
    expect(Math.floor((body.y - 1) / (16 * SUBPIXELS))).toBe(4);
    expect(houseAround(island, catalog, 3, 4)?.id).toBe('house-1');
    // Left inside: stopped by the side wall at the interior's edge, not a tile before.
    for (let i = 0; i < 60; i++) body = stepMovement(body, { dx: -1, dy: 0, run: false }, map);
    expect(body.x).toBe((1 * 16 + 4) * SUBPIXELS); // feet half-width 4 px from the wall at x = 16
  });

  it('stops a character outside by the thin side wall, over the edge of the tile beside it', () => {
    const map = collisionsOf(island, catalog);
    // Beside the house on the right, walking left towards its right side wall (x = 6 tiles = 96 px).
    let body: { x: number; y: number; facing: 'up' | 'down' | 'left' | 'right' } = feetOn(7, 5);
    for (let i = 0; i < 40; i++) body = stepMovement(body, { dx: -1, dy: 0, run: false }, map);
    expect(body.x).toBe((6 * 16 + 5 + 4) * SUBPIXELS); // 5 px of wall, then the feet half-width
    expect(collides(map, (6 * 16 + 2) * SUBPIXELS, (5 * 16 + 14) * SUBPIXELS)).toBe(true);
    expect(houseAround(island, catalog, 6, 5)).toBeUndefined();
  });

  it('finds the house by its walls and door, the furniture inside by its own tiles', () => {
    const inside = with_({ id: 'table-1', def: 'object.table', x: 2, y: 5 });
    expect(objectAt(inside, catalog, 1, 3)?.id).toBe('house-1');
    expect(objectAt(inside, catalog, 3, 7)?.id).toBe('house-1');
    expect(objectAt(inside, catalog, 2, 5)?.id).toBe('table-1');
    expect(objectAt(inside, catalog, 4, 5)).toBeUndefined();
  });
});

describe('house: what goes inside and around', () => {
  it('takes furniture inside, never in its walls nor before its door', () => {
    expect(canPlace(island, catalog, 'object.table', 2, 5)).toBe(true);
    expect(canPlace(island, catalog, 'object.bed', 5, 6)).toBe(true); // along the right wall, two rows
    expect(canPlace(island, catalog, 'object.bed', 5, 4)).toBe(false); // its head in the back wall
    expect(canPlace(island, catalog, 'object.table', 4, 7)).toBe(false); // the front wall
    expect(canPlace(island, catalog, 'object.table', 3, 7)).toBe(false); // the door
    expect(canPlace(island, catalog, 'object.table', 3, 6)).toBe(false); // in the way of the door
    expect(canPlace(island, catalog, 'object.rug', 3, 6)).toBe(true); // a rug lets one in
    expect(canPlace(island, catalog, 'object.rug', 2, 3)).toBe(false); // nor a rug in the wall
    expect(
      validateIslandDocument(with_({ id: 't', def: 'object.table', x: 3, y: 6 }), catalog.placement),
    ).toContainEqual(expect.stringContaining('overlaps house-1'));
  });

  it('needs its whole footprint free, interior included, and traps no one in its walls', () => {
    expect(canPlace(start, catalog, 'object.house', 1, 7)).toBe(true);
    expect(canPlace(start, catalog, 'object.house', 4, 6)).toBe(false); // the tree at (8, 2), in its back wall
    expect(canPlace(start, catalog, 'object.house', 5, 7)).toBe(false); // the dock at (9, 5)
    expect(canPlace(start, catalog, 'object.house', 6, 7)).toBe(false); // its right wall in the sea
    const table = { ...start, objects: [{ id: 't', def: 'object.table', x: 3, y: 5 }] };
    expect(canPlace(table, catalog, 'object.house', 1, 7)).toBe(false); // a table where its interior would be
    const at = (tx: number, ty: number) => (x: number, y: number) => x === tx && y === ty;
    expect(canPlace(start, catalog, 'object.house', 1, 7, at(1, 3))).toBe(false); // someone where a wall rises
    expect(canPlace(start, catalog, 'object.house', 1, 7, at(0, 5))).toBe(false); // beside a side wall
    expect(canPlace(start, catalog, 'object.house', 1, 7, at(3, 5))).toBe(true); // inside: walled in, not trapped
    expect(canPlace(start, catalog, 'object.house', 1, 7, at(3, 7))).toBe(true); // in the doorway
  });

  it('opens its door onto ground one can stand on, kept clear of what stands', () => {
    expect(canPlace(start, catalog, 'object.house', 1, 8)).toBe(true); // the door onto the sand of row 9
    expect(canPlace(start, catalog, 'object.house', 1, 9)).toBe(false); // the door onto the sea
    // A tree before the door, even one cut down and growing back: no house there.
    const tree = (regrowAt?: number) => ({
      ...start,
      resources: [...start.resources, { id: 'r', def: 'tree', x: 3, y: 8, ...(regrowAt ? { regrowAt } : {}) }],
    });
    expect(canPlace(tree(), catalog, 'object.house', 1, 7)).toBe(false);
    expect(canPlace(tree(1_000), catalog, 'object.house', 1, 7)).toBe(false);
    expect(
      canPlace({ ...start, objects: [{ id: 't', def: 'object.table', x: 3, y: 8 }] }, catalog, 'object.house', 1, 7),
    ).toBe(false);
    expect(
      canPlace({ ...start, objects: [{ id: 'r', def: 'object.rug', x: 3, y: 8 }] }, catalog, 'object.house', 1, 7),
    ).toBe(true);
    // Once it stands, nothing standing goes before its door (no one is shut in), a rug does.
    expect(canPlace(island, catalog, 'object.table', 3, 8)).toBe(false);
    expect(canPlace(island, catalog, 'object.table', 2, 8)).toBe(true);
    expect(canPlace(island, catalog, 'object.rug', 3, 8)).toBe(true);
    expect(
      validateIslandDocument(with_({ id: 't', def: 'object.table', x: 3, y: 8 }), catalog.placement),
    ).toContainEqual(expect.stringContaining('overlaps house-1'));
  });

  it('keeps tilling out of a house', () => {
    expect(tillable(island, catalog, 2, 5)).toBe(false);
    expect(tillable(island, catalog, 7, 5)).toBe(true);
  });
});

describe('house: build mode', () => {
  it('places one house per island', () => {
    const placed = act({ kind: 'place', item: 'item.house', x: 2, y: 7 }, { island: start, body: feetOn(3, 8) });
    expect(placed.outcome).toBe('placed');
    expect(act({ kind: 'place', item: 'item.house', x: 2, y: 7 }).outcome).toBe('limit');
    const held = useOnTile(
      {
        island,
        character: character(),
        body: feetOn(7, 8),
        catalog,
        now: 0,
        random: () => 0,
        newId: () => 'x',
      },
      { id: 'request-0002', x: 7, y: 7, slot: 0 },
    );
    expect(held.outcome).toBe('limit');
  });

  it('moves with its furniture, which keeps its place inside', () => {
    const furnished = with_(
      { id: 'table-1', def: 'object.table', x: 2, y: 5 },
      { id: 'rug-1', def: 'object.rug', x: 3, y: 6 },
      { id: 'chest-1', def: 'object.chest', x: 5, y: 4, slots: [{ item: 'item.log', qty: 3 }, null] },
      { id: 'outside', def: 'object.table', x: 7, y: 7 },
    );
    // One tile up: its old interior and its furniture do not stand in its way.
    const moved = act({ kind: 'move', object: 'house-1', from: { x: 1, y: 7 }, x: 1, y: 6 }, { island: furnished });
    expect(moved.outcome).toBe('moved');
    const objects = moved.island?.objects ?? [];
    expect(objects.find((o) => o.id === 'house-1')).toMatchObject({ x: 1, y: 6 });
    expect(objects.find((o) => o.id === 'table-1')).toMatchObject({ x: 2, y: 4 });
    expect(objects.find((o) => o.id === 'rug-1')).toMatchObject({ x: 3, y: 5 });
    expect(objects.find((o) => o.id === 'chest-1')).toMatchObject({
      x: 5,
      y: 3,
      slots: [{ item: 'item.log', qty: 3 }, null],
    });
    expect(objects.find((o) => o.id === 'outside')).toMatchObject({ x: 7, y: 7 }); // outside: stays
    expect(validateIslandDocument(moved.island ?? furnished, catalog.placement)).toEqual([]);
    // Onto what stands outside: refused whole.
    const blocked = act({ kind: 'move', object: 'house-1', from: { x: 1, y: 7 }, x: 3, y: 7 }, { island: furnished });
    expect(blocked.outcome).toBe('occupied');
  });

  it('is taken back only empty, with no tool outside build mode', () => {
    const furnished = with_({ id: 'table-1', def: 'object.table', x: 2, y: 5 });
    expect(act({ kind: 'take', object: 'house-1' }, { island: furnished }).outcome).toBe('not-empty');
    const taken = act({ kind: 'take', object: 'house-1' });
    expect(taken).toMatchObject({ outcome: 'removed', gained: [{ item: 'item.house', qty: 1 }] });
    // The axe does nothing to it.
    const chopped = useOnTile(
      { island, character: character(), body: feetOn(3, 8), catalog, now: 0, random: () => 0, newId: () => 'x' },
      { id: 'request-0003', x: 3, y: 7, slot: 2 },
    );
    expect(chopped.island).toBeUndefined();
  });
});
