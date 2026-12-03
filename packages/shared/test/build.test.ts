// Build mode (lot 4.4): placing from anywhere in the bag, moving in one gesture (never lost, never two of
// it, contents kept), taking back without a tool, the build reach, and what the network may send.
import { describe, expect, it } from 'vitest';
import {
  build,
  BUILD_REACH,
  type BuildContext,
  type BuildRequest,
  canPlace,
  type CharacterDocument,
  countItem,
  createIslandDocument,
  emptySlots,
  type GameCatalog,
  INVENTORY_SLOTS,
  type IslandDocument,
  type ModuleTemplate,
  type ObjectRule,
  parseBuildRequest,
  permissionFor,
  type PlacementRule,
  type Slot,
  validateIslandDocument,
} from '../src/index.ts';

const one = { width: 1, height: 1 };
const RULES: Record<string, PlacementRule> = {
  flower: { footprint: one, blocking: false, on: 'grass' },
  'object.fence': { footprint: one, blocking: true, on: 'ground' },
  'object.path': { footprint: one, blocking: false, on: 'ground' },
  'object.chest': { footprint: one, blocking: true, on: 'ground', storage: 4 },
  'station.workbench': { footprint: { width: 2, height: 1 }, blocking: true, on: 'ground' },
};
const OBJECTS: Record<string, ObjectRule> = {
  'object.fence': { item: 'item.fence', removedWith: ['chop'] },
  'object.path': { item: 'item.path', removedWith: ['mine'] },
  'object.chest': { item: 'item.chest', removedWith: ['chop'], storage: 4 },
};
const PLACES: Record<string, string> = {
  'item.fence': 'object.fence',
  'item.path': 'object.path',
  'item.chest': 'object.chest',
};
const catalog: GameCatalog = {
  placement: (def) => RULES[def],
  stackSize: () => 99,
  harvest: () => undefined,
  tool: () => undefined,
  crop: () => undefined,
  cropOfSeed: () => undefined,
  waterLastsMs: 60_000,
  recipe: () => undefined,
  placeable: (item) => PLACES[item],
  placeables: (item) => (PLACES[item] ? [PLACES[item]] : []),
  object: (def) => OBJECTS[def],
};
const TEMPLATE: ModuleTemplate = {
  id: 'module.test',
  terrain: Array.from({ length: 10 }, (_, y) => (y === 0 || y === 9 ? 'ssssssssss' : 'sggggggggs')),
  spawn: { x: 5, y: 5 },
  dock: { x: 9, y: 5, facing: 'east' },
  resources: [{ def: 'flower', x: 4, y: 5 }],
  decor: [],
  objects: [{ def: 'station.workbench', x: 2, y: 2 }],
};
let n = 0;
const start = createIslandDocument(TEMPLATE, '0.8.1', () => `t${++n}`);
const bench = start.objects[0];
if (!bench) throw new Error('no workbench');
const chest = {
  id: 'chest-1',
  def: 'object.chest',
  x: 4,
  y: 7,
  slots: [{ item: 'item.fence', qty: 5 }, null, null, null],
};
const fence = { id: 'fence-1', def: 'object.fence', x: 7, y: 3 };
const island: IslandDocument = { ...start, objects: [...start.objects, chest, fence] };

const character = (...stacks: [number, Slot][]): CharacterDocument => {
  const slots = emptySlots();
  for (const [i, stack] of stacks) slots[i] = stack;
  return { v: 3, slots, recent: [], progress: { xp: {}, found: [] } };
};
const feetOn = (x: number, y: number) => ({ x: (x * 16 + 8) * 16, y: (y * 16 + 14) * 16, facing: 'down' }) as const;
const builder = character([20, { item: 'item.fence', qty: 3 }], [3, { item: 'item.chest', qty: 1 }]);
let ids = 0;
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
const act = (request: WithoutId<BuildRequest>, overrides: Partial<BuildContext> = {}) =>
  build(
    { island, character: builder, body: feetOn(5, 6), catalog, newId: () => `o${++ids}`, ...overrides },
    {
      id: 'request-0001',
      ...request,
    },
  );
const objectsOf = (result: { island?: IslandDocument }): IslandDocument['objects'] => (result.island ?? island).objects;

describe('build mode: placing from the bag', () => {
  it('places from any slot of the bag, not only the toolbar, within the build reach', () => {
    const placed = act({ kind: 'place', item: 'item.fence', x: 8, y: 8 });
    expect(placed).toMatchObject({ outcome: 'placed', spent: [{ item: 'item.fence', qty: 1 }] });
    expect(placed.slots?.[20]).toEqual({ item: 'item.fence', qty: 2 });
    expect(objectsOf(placed)).toContainEqual({ id: placed.target, def: 'object.fence', x: 8, y: 8 });
    expect(validateIslandDocument(placed.island ?? island, catalog.placement)).toEqual([]);
    const boxed = act({ kind: 'place', item: 'item.chest', x: 6, y: 8 });
    expect(objectsOf(boxed).find((o) => o.id === boxed.target)).toMatchObject({ slots: [null, null, null, null] });
  });

  it('refuses what the bag lacks, what places nothing, a taken tile, and beyond the reach', () => {
    expect(act({ kind: 'place', item: 'item.path', x: 8, y: 8 }).outcome).toBe('missing-item');
    expect(act({ kind: 'place', item: 'item.stone', x: 8, y: 8 }).outcome).toBe('invalid');
    expect(act({ kind: 'place', item: 'item.fence', x: 4, y: 5 }).outcome).toBe('occupied'); // the flower
    expect(act({ kind: 'place', item: 'item.fence', x: 5, y: 5 }).outcome).toBe('occupied'); // the spawn
    const someone = (x: number, y: number) => x === 8 && y === 8;
    expect(act({ kind: 'place', item: 'item.fence', x: 8, y: 8 }, { occupied: someone }).outcome).toBe('occupied');
    // Feet on (1, 1): (8, 8) is seven tiles away on each axis, one more than the reach.
    expect(BUILD_REACH).toBe(6);
    expect(act({ kind: 'place', item: 'item.fence', x: 8, y: 8 }, { body: feetOn(1, 1) }).outcome).toBe('out-of-reach');
    expect(act({ kind: 'place', item: 'item.fence', x: 7, y: 7 }, { body: feetOn(1, 1) }).outcome).toBe('placed');
  });
});

describe('build mode: moving in one gesture', () => {
  it('moves an object whole: the same object, with what it holds, never two of it', () => {
    const moved = act({ kind: 'move', object: 'chest-1', from: { x: 4, y: 7 }, x: 7, y: 7 });
    expect(moved).toMatchObject({ outcome: 'moved', target: 'chest-1' });
    expect(moved.slots).toBeUndefined(); // the bag does not change
    expect(objectsOf(moved)).toHaveLength(island.objects.length);
    expect(objectsOf(moved).filter((o) => o.id === 'chest-1')).toEqual([{ ...chest, x: 7, y: 7 }]);
    expect(canPlace(moved.island ?? island, catalog, 'object.fence', 4, 7)).toBe(true); // its old tile is free
    expect(validateIslandDocument(moved.island ?? island, catalog.placement)).toEqual([]);
  });

  it('shifts an object over its own tiles, and accepts it set down where it was', () => {
    const shifted = act({ kind: 'move', object: bench.id, from: { x: 2, y: 2 }, x: 3, y: 2 });
    expect(shifted.outcome).toBe('moved');
    expect(objectsOf(shifted).find((o) => o.id === bench.id)).toMatchObject({ x: 3, y: 2 });
    expect(act({ kind: 'move', object: 'fence-1', from: { x: 7, y: 3 }, x: 7, y: 3 })).toEqual({
      outcome: 'moved',
      target: 'fence-1',
    });
  });

  it('refuses an object that is no longer where it was lifted, a taken tile, and beyond the reach', () => {
    expect(act({ kind: 'move', object: 'fence-1', from: { x: 6, y: 3 }, x: 7, y: 4 }).outcome).toBe('gone');
    expect(act({ kind: 'move', object: 'nothing', from: { x: 7, y: 3 }, x: 7, y: 4 }).outcome).toBe('gone');
    expect(act({ kind: 'move', object: 'fence-1', from: { x: 7, y: 3 }, x: 4, y: 7 }).outcome).toBe('occupied');
    expect(act({ kind: 'move', object: 'fence-1', from: { x: 7, y: 3 }, x: 3, y: 2 }).outcome).toBe('occupied');
    const someone = (x: number, y: number) => x === 7 && y === 4;
    expect(
      act({ kind: 'move', object: 'fence-1', from: { x: 7, y: 3 }, x: 7, y: 4 }, { occupied: someone }).outcome,
    ).toBe('occupied');
    expect(
      act({ kind: 'move', object: 'fence-1', from: { x: 7, y: 3 }, x: 8, y: 8 }, { body: feetOn(1, 1) }).outcome,
    ).toBe('out-of-reach');
  });

  it('gives the object to the first of two players who move it at once; the second finds it gone', () => {
    const first = act({ kind: 'move', object: 'fence-1', from: { x: 7, y: 3 }, x: 7, y: 5 });
    const second = act(
      { kind: 'move', object: 'fence-1', from: { x: 7, y: 3 }, x: 8, y: 2 },
      { island: first.island ?? island },
    );
    expect([first.outcome, second.outcome]).toEqual(['moved', 'gone']);
    expect(objectsOf(first).filter((o) => o.def === 'object.fence')).toEqual([{ ...fence, y: 5 }]);
    // One moves it while the other takes it back: whichever comes second finds it gone.
    const taken = act({ kind: 'take', object: 'fence-1' }, { island: first.island ?? island });
    expect(taken.outcome).toBe('removed');
    expect(
      act({ kind: 'move', object: 'fence-1', from: { x: 7, y: 5 }, x: 7, y: 6 }, { island: taken.island ?? island })
        .outcome,
    ).toBe('gone');
  });
});

describe('build mode: taking back without a tool', () => {
  it('takes an object back into the bag, whatever is held', () => {
    const taken = act({ kind: 'take', object: 'fence-1' });
    expect(taken).toMatchObject({ outcome: 'removed', target: 'fence-1', gained: [{ item: 'item.fence', qty: 1 }] });
    expect(countItem(taken.slots ?? [], 'item.fence')).toBe(4);
    expect(objectsOf(taken).some((o) => o.id === 'fence-1')).toBe(false);
  });

  it('keeps a station, a chest that holds something, what the bag cannot take, and beyond the reach', () => {
    expect(act({ kind: 'take', object: bench.id }).outcome).toBe('not-removable');
    expect(act({ kind: 'take', object: 'chest-1' }).outcome).toBe('not-empty');
    const full: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'item.stone', qty: 99 }));
    expect(
      act(
        { kind: 'take', object: 'fence-1' },
        { character: { v: 3, slots: full, recent: [], progress: { xp: {}, found: [] } } },
      ).outcome,
    ).toBe('inventory-full');
    expect(act({ kind: 'take', object: 'fence-1' }, { body: feetOn(0, 9) }).outcome).toBe('out-of-reach'); // seven tiles across
    expect(act({ kind: 'take', object: 'nothing' }).outcome).toBe('gone');
  });
});

describe('build requests', () => {
  it('need the build permission for what they change', () => {
    expect([permissionFor('placed'), permissionFor('moved'), permissionFor('removed')]).toEqual([
      'build',
      'build',
      'build',
    ]);
    expect(permissionFor('gone')).toBeUndefined();
  });

  it('are read from the network only when well-formed', () => {
    const id = 'request-0001';
    expect(parseBuildRequest({ id, kind: 'place', item: 'item.fence', x: 1, y: -2 })).toEqual({
      id,
      kind: 'place',
      item: 'item.fence',
      x: 1,
      y: -2,
    });
    expect(parseBuildRequest({ id, kind: 'move', object: 'fence-1', from: { x: 7, y: 3 }, x: 7, y: 4 })).toEqual({
      id,
      kind: 'move',
      object: 'fence-1',
      from: { x: 7, y: 3 },
      x: 7,
      y: 4,
    });
    expect(parseBuildRequest({ id, kind: 'take', object: 'fence-1', extra: 1 })).toEqual({
      id,
      kind: 'take',
      object: 'fence-1',
    });
    for (const wrong of [
      null,
      { id: 'short', kind: 'take', object: 'fence-1' },
      { id, kind: 'burn', object: 'fence-1' },
      { id, kind: 'place', item: 'item fence', x: 1, y: 1 },
      { id, kind: 'place', item: 'item.fence', x: 1.5, y: 1 },
      { id, kind: 'move', object: 'fence-1', x: 7, y: 4 },
      { id, kind: 'move', object: 'fence-1', from: { x: '7', y: 3 }, x: 7, y: 4 },
      { id, kind: 'move', object: 'fence-1', from: { x: 7, y: 3 }, x: 7, y: 1e9 },
    ])
      expect(parseBuildRequest(wrong)).toBeNull();
  });
});
