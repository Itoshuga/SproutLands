// Furniture (lot 4.5): what lies on the floor (a rug, a path) takes something standing over it, never another
// floor object; what stands comes first under the pointer; an object is placed, moved and turned facing one
// of the ways its item places it, and given back as that item whatever way it faces.
import { describe, expect, it } from 'vitest';
import {
  build,
  type BuildContext,
  type BuildRequest,
  canPlace,
  collisionsOf,
  type CharacterDocument,
  countItem,
  createIslandDocument,
  emptySlots,
  type GameCatalog,
  type IslandDocument,
  type ModuleTemplate,
  type ObjectRule,
  objectAt,
  parseBuildRequest,
  type PlacementRule,
  validateIslandDocument,
} from '../src/index.ts';

const one = { width: 1, height: 1 };
const RULES: Record<string, PlacementRule> = {
  flower: { footprint: one, blocking: false, on: 'grass' },
  'object.rug': { footprint: { width: 2, height: 1 }, blocking: false, on: 'ground', layer: 'floor' },
  'object.path': { footprint: one, blocking: false, on: 'ground', layer: 'floor' },
  'object.table': { footprint: one, blocking: true, on: 'ground' },
  'object.chair.right': { footprint: one, blocking: true, on: 'ground' },
  'object.chair.left': { footprint: one, blocking: true, on: 'ground' },
  'object.bed.north': { footprint: { width: 1, height: 2 }, blocking: true, on: 'ground' },
  'object.bed.south': { footprint: { width: 1, height: 2 }, blocking: true, on: 'ground' },
  'station.workbench': { footprint: { width: 2, height: 1 }, blocking: true, on: 'ground' },
};
const OBJECTS: Record<string, ObjectRule> = {
  'object.rug': { item: 'item.rug', removedWith: ['chop'] },
  'object.path': { item: 'item.path', removedWith: ['mine'] },
  'object.table': { item: 'item.table', removedWith: ['chop'] },
  'object.chair.right': { item: 'item.chair', removedWith: ['chop'] },
  'object.chair.left': { item: 'item.chair', removedWith: ['chop'] },
  'object.bed.north': { item: 'item.bed', removedWith: ['chop'] },
  'object.bed.south': { item: 'item.bed', removedWith: ['chop'] },
};
const PLACES: Record<string, readonly string[]> = {
  'item.rug': ['object.rug'],
  'item.path': ['object.path'],
  'item.table': ['object.table'],
  'item.chair': ['object.chair.right', 'object.chair.left'],
  'item.bed': ['object.bed.north', 'object.bed.south'],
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
  placeable: (item) => PLACES[item]?.[0],
  placeables: (item) => PLACES[item] ?? [],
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
const start = createIslandDocument(TEMPLATE, '0.9.0', () => `t${++n}`);
const bench = start.objects[0];
if (!bench) throw new Error('no workbench');
const rug = { id: 'rug-1', def: 'object.rug', x: 6, y: 7 }; // tiles (6, 7) and (7, 7)
const table = { id: 'table-1', def: 'object.table', x: 7, y: 7 }; // on the rug's east tile
const chair = { id: 'chair-1', def: 'object.chair.right', x: 3, y: 7 };
const island: IslandDocument = { ...start, objects: [...start.objects, rug, table, chair] };
const with_ = (...objects: IslandDocument['objects']): IslandDocument => ({ ...start, objects });

const character = (): CharacterDocument => {
  const slots = emptySlots();
  slots[0] = { item: 'item.chair', qty: 2 };
  slots[1] = { item: 'item.rug', qty: 1 };
  slots[2] = { item: 'item.table', qty: 1 };
  slots[3] = { item: 'item.bed', qty: 1 };
  return { v: 3, slots, recent: [], progress: { xp: {}, found: [] } };
};
const feetOn = (x: number, y: number) => ({ x: (x * 16 + 8) * 16, y: (y * 16 + 14) * 16, facing: 'down' }) as const;
let ids = 0;
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
const act = (request: WithoutId<BuildRequest>, overrides: Partial<BuildContext> = {}) =>
  build(
    { island, character: character(), body: feetOn(5, 6), catalog, newId: () => `o${++ids}`, ...overrides },
    { id: 'request-0001', ...request },
  );
const objectsOf = (result: { island?: IslandDocument }): IslandDocument['objects'] => (result.island ?? island).objects;

describe('furniture: the floor and what stands on it', () => {
  it('puts something standing on a rug, and a rug under it, but never two of a layer on a tile', () => {
    expect(validateIslandDocument(island, catalog.placement)).toEqual([]);
    expect(canPlace(with_(rug), catalog, 'object.table', 6, 7)).toBe(true);
    expect(canPlace(with_(table), catalog, 'object.rug', 6, 7)).toBe(true); // the rug slides under the table
    expect(canPlace(with_(table), catalog, 'object.path', 7, 7)).toBe(true);
    expect(canPlace(island, catalog, 'object.table', 7, 7)).toBe(false); // the table is there
    expect(canPlace(island, catalog, 'object.chair.left', 7, 7)).toBe(false);
    expect(canPlace(island, catalog, 'object.rug', 5, 7)).toBe(false); // its east tile is the rug's west one
    expect(canPlace(island, catalog, 'object.path', 6, 7)).toBe(false);
  });

  it('keeps the floor off what the island reserves: resources, the spawn and the dock', () => {
    expect(canPlace(island, catalog, 'object.path', 4, 5)).toBe(false); // the flower
    expect(canPlace(island, catalog, 'object.path', 5, 5)).toBe(false); // the spawn
    expect(canPlace(island, catalog, 'object.path', 9, 5)).toBe(false); // the dock
  });

  it('refuses an island where two things of a layer share a tile', () => {
    const rugs = with_(rug, { id: 'rug-2', def: 'object.rug', x: 7, y: 7 });
    expect(validateIslandDocument(rugs, catalog.placement)).toContainEqual(expect.stringContaining('overlaps rug-1'));
  });

  it('finds what stands before the floor under it, then the floor once it is gone', () => {
    expect(objectAt(island, catalog, 7, 7)?.id).toBe('table-1');
    expect(objectAt(island, catalog, 6, 7)?.id).toBe('rug-1');
    const taken = act({ kind: 'take', object: 'table-1' });
    expect(taken.outcome).toBe('removed');
    expect(objectAt(taken.island ?? island, catalog, 7, 7)?.id).toBe('rug-1');
  });

  it('lets characters walk on the floor', () => {
    const blocked = collisionsOf(with_(rug), catalog);
    const tables = collisionsOf(with_(table), catalog);
    expect(blocked.isBlocked(6, 7)).toBe(false);
    expect(tables.isBlocked(7, 7)).toBe(true);
  });
});

describe('furniture: turning', () => {
  it('places an item facing the first way it places, or the way the request names', () => {
    const plain = act({ kind: 'place', item: 'item.chair', x: 8, y: 4 });
    expect(objectsOf(plain).find((o) => o.id === plain.target)?.def).toBe('object.chair.right');
    const turned = act({ kind: 'place', item: 'item.chair', x: 8, y: 4, def: 'object.chair.left' });
    expect(turned).toMatchObject({ outcome: 'placed', spent: [{ item: 'item.chair', qty: 1 }] });
    expect(objectsOf(turned).find((o) => o.id === turned.target)?.def).toBe('object.chair.left');
    // A bed two tiles long, turned: the same room.
    const bed = act({ kind: 'place', item: 'item.bed', x: 8, y: 6, def: 'object.bed.south' });
    expect(bed.outcome).toBe('placed');
    expect(validateIslandDocument(bed.island ?? island, catalog.placement)).toEqual([]);
  });

  it('refuses a way the item does not place', () => {
    expect(act({ kind: 'place', item: 'item.chair', x: 8, y: 4, def: 'object.table' }).outcome).toBe('invalid');
    expect(act({ kind: 'place', item: 'item.chair', x: 8, y: 4, def: 'object.unknown' }).outcome).toBe('invalid');
  });

  it('turns an object where it stands, or on its way, keeping it whole', () => {
    const turned = act({ kind: 'move', object: 'chair-1', from: { x: 3, y: 7 }, x: 3, y: 7, def: 'object.chair.left' });
    expect(turned).toMatchObject({ outcome: 'moved', target: 'chair-1' });
    expect(objectsOf(turned).filter((o) => o.id === 'chair-1')).toEqual([{ ...chair, def: 'object.chair.left' }]);
    expect(turned.slots).toBeUndefined(); // the bag does not change
    const both = act({ kind: 'move', object: 'chair-1', from: { x: 3, y: 7 }, x: 6, y: 7, def: 'object.chair.left' });
    expect(objectsOf(both).find((o) => o.id === 'chair-1')).toMatchObject({ def: 'object.chair.left', x: 6, y: 7 });
  });

  it('refuses to turn an object into another item, and a station that no item places', () => {
    expect(
      act({ kind: 'move', object: 'chair-1', from: { x: 3, y: 7 }, x: 3, y: 7, def: 'object.table' }).outcome,
    ).toBe('invalid');
    expect(
      act({ kind: 'move', object: bench.id, from: { x: 2, y: 2 }, x: 2, y: 2, def: 'object.chair.left' }).outcome,
    ).toBe('invalid');
  });

  it('gives a turned object back as its item', () => {
    const turned = act({ kind: 'move', object: 'chair-1', from: { x: 3, y: 7 }, x: 3, y: 7, def: 'object.chair.left' });
    const taken = act({ kind: 'take', object: 'chair-1' }, { island: turned.island ?? island });
    expect(taken).toMatchObject({ outcome: 'removed', gained: [{ item: 'item.chair', qty: 1 }] });
    expect(countItem(taken.slots ?? [], 'item.chair')).toBe(3);
  });

  it('reads the way from the network only when well-formed', () => {
    const id = 'request-0001';
    expect(parseBuildRequest({ id, kind: 'place', item: 'item.chair', x: 1, y: 2, def: 'object.chair.left' })).toEqual({
      id,
      kind: 'place',
      item: 'item.chair',
      x: 1,
      y: 2,
      def: 'object.chair.left',
    });
    expect(
      parseBuildRequest({ id, kind: 'move', object: 'c', from: { x: 1, y: 2 }, x: 1, y: 2, def: 'object.chair.left' }),
    ).toEqual({ id, kind: 'move', object: 'c', from: { x: 1, y: 2 }, x: 1, y: 2, def: 'object.chair.left' });
    expect(parseBuildRequest({ id, kind: 'place', item: 'item.chair', x: 1, y: 2, def: 'a chair' })).toBeNull();
    expect(parseBuildRequest({ id, kind: 'place', item: 'item.chair', x: 1, y: 2, def: 7 })).toBeNull();
  });
});
