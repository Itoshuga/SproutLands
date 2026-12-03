import { describe, expect, it } from 'vitest';
import {
  canPlace,
  chestOf,
  moveWithChest,
  parseChestMove,
  type CharacterDocument,
  collisionsOf,
  countItem,
  createIslandDocument,
  emptySlots,
  type GameCatalog,
  INVENTORY_SLOTS,
  type IslandDocument,
  type ModuleTemplate,
  type ObjectRule,
  type PlacementRule,
  type Slot,
  type UseContext,
  useOnTile,
  validateIslandDocument,
} from '../src/index.ts';

const one = { width: 1, height: 1 };
const RULES: Record<string, PlacementRule> = {
  flower: { footprint: one, blocking: false, on: 'grass' },
  'object.fence': { footprint: one, blocking: true, on: 'ground' },
  'object.path': { footprint: one, blocking: false, on: 'ground' },
  'object.chest': { footprint: one, blocking: true, on: 'ground', storage: 4 },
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
  stackSize: (item) => (item === 'item.axe' || item === 'item.pickaxe' ? 1 : 99),
  harvest: () => undefined,
  tool: (item) =>
    item === 'item.axe'
      ? { action: 'chop', cooldownMs: 400 }
      : item === 'item.pickaxe'
        ? { action: 'mine', cooldownMs: 400 }
        : undefined,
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
  objects: [],
};
let n = 0;
const island = createIslandDocument(TEMPLATE, '0.7.0', () => `t${++n}`);
const character = (...stacks: [number, Slot][]): CharacterDocument => {
  const slots = emptySlots();
  for (const [i, stack] of stacks) slots[i] = stack;
  return { v: 3, slots, recent: [], progress: { xp: {}, found: [] } };
};
// Feet on (5, 6): every tile around is within reach.
const body = { x: (5 * 16 + 8) * 16, y: (6 * 16 + 14) * 16, facing: 'down' } as const;
let ids = 0;
const use = (who: CharacterDocument, x: number, y: number, slot: number, overrides: Partial<UseContext> = {}) =>
  useOnTile(
    { island, character: who, body, catalog, now: 1, random: () => 0, newId: () => `o${++ids}`, ...overrides },
    { id: 'request-0001', x, y, slot },
  );
const builder = character(
  [0, { item: 'item.fence', qty: 3 }],
  [1, { item: 'item.path', qty: 2 }],
  [2, { item: 'item.chest', qty: 1 }],
  [3, { item: 'item.axe', qty: 1 }],
  [4, { item: 'item.pickaxe', qty: 1 }],
);
const after = (result: { island?: IslandDocument }): IslandDocument => result.island ?? island;

describe('placing objects', () => {
  it('places one from the held item on a free tile, and it then blocks the way', () => {
    const placed = use(builder, 6, 6, 0);
    expect(placed).toMatchObject({ outcome: 'placed', action: 'pick' });
    expect(placed.slots?.[0]).toEqual({ item: 'item.fence', qty: 2 });
    expect(after(placed).objects).toEqual([{ id: placed.target, def: 'object.fence', x: 6, y: 6 }]);
    expect(collisionsOf(after(placed), catalog).isBlocked(6, 6)).toBe(true);
    expect(validateIslandDocument(after(placed), catalog.placement)).toEqual([]);
  });

  it('refuses a tile that is taken: a resource, an object, tilled soil, the spawn, a character', () => {
    expect(use(builder, 4, 5, 0)).toEqual({ outcome: 'nothing' }); // the flower's tile: never built over
    expect(canPlace(island, catalog, 'object.fence', 4, 5)).toBe(false);
    const fenced = after(use(builder, 6, 6, 0));
    expect(use(builder, 6, 6, 0, { island: fenced }).outcome).toBe('occupied'); // a fence is there already
    const tilled = { ...island, soil: [{ x: 6, y: 7 }] };
    expect(use(builder, 6, 7, 0, { island: tilled }).outcome).toBe('occupied');
    expect(use(builder, 5, 5, 0).outcome).toBe('occupied'); // the spawn stays free
    const someone = (x: number, y: number) => x === 4 && y === 6;
    expect(use(builder, 4, 6, 0, { occupied: someone }).outcome).toBe('occupied'); // it would trap them
    expect(use(builder, 4, 6, 1, { occupied: someone }).outcome).toBe('placed'); // a path does not block
  });

  it('gives a chest its empty slots, and lets it be opened whatever is held', () => {
    const chest = use(builder, 4, 7, 2);
    expect(use(builder, 4, 7, 0, { island: after(chest) }).outcome).toBe('nothing'); // fences held: it opens
    expect(after(chest).objects[0]).toMatchObject({ def: 'object.chest', slots: [null, null, null, null] });
    expect(validateIslandDocument(after(chest), catalog.placement)).toEqual([]);
    const broken = { ...after(chest), objects: [{ id: 'c', def: 'object.chest', x: 4, y: 7, slots: [null] }] };
    expect(validateIslandDocument(broken, catalog.placement)).toContain('object c (object.chest): holds 4 slots');
  });
});

describe('taking objects back', () => {
  it('takes one back with its tool only, and gives its item back', () => {
    const fenced = after(use(builder, 6, 6, 0));
    expect(use(builder, 6, 6, 4, { island: fenced }).outcome).toBe('nothing'); // the pickaxe does not take wood
    const taken = use(builder, 6, 6, 3, { island: fenced });
    expect(taken).toMatchObject({ outcome: 'removed', action: 'chop', gained: [{ item: 'item.fence', qty: 1 }] });
    expect(after(taken).objects).toEqual([]);
    expect(countItem(taken.slots ?? [], 'item.fence')).toBe(4);
    const paved = after(use(builder, 6, 7, 1));
    expect(use(builder, 6, 7, 4, { island: paved })).toMatchObject({ outcome: 'removed', action: 'mine' });
  });

  it('keeps a chest that holds something, and refuses when the bag is full', () => {
    const withChest = after(use(builder, 4, 7, 2));
    const chest = withChest.objects[0];
    if (!chest) throw new Error('no chest');
    const filled = { ...withChest, objects: [{ ...chest, slots: [{ item: 'item.fence', qty: 1 }, null, null, null] }] };
    expect(use(builder, 4, 7, 3, { island: filled }).outcome).toBe('not-empty');
    const full: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'item.stone', qty: 99 }));
    full[3] = { item: 'item.axe', qty: 1 };
    expect(
      use({ v: 3, slots: full, recent: [], progress: { xp: {}, found: [] } }, 4, 7, 3, { island: withChest }).outcome,
    ).toBe('inventory-full');
  });
});

describe('chests', () => {
  // A chest placed at (4, 7), then given a stack; the builder stands within reach.
  const withChest = after(use(builder, 4, 7, 2));
  const chestId = withChest.objects[0]?.id ?? '';
  const stocked: IslandDocument = {
    ...withChest,
    objects: withChest.objects.map((o) => ({ ...o, slots: [{ item: 'item.fence', qty: 5 }, null, null, null] })),
  };
  const move = (
    who: CharacterDocument,
    from: number,
    to: number,
    qty: number,
    island: IslandDocument = stocked,
    at = body,
  ) =>
    moveWithChest({ island, character: who, body: at, catalog }, { id: 'request-0003', chest: chestId, from, to, qty });
  const empty = character();

  it('takes from the chest into the bag, puts back, and reports what went in and out', () => {
    const taken = move(empty, INVENTORY_SLOTS, 0, 3); // chest slot 0 → bag slot 0
    expect(taken).toMatchObject({ outcome: 'moved', transfers: [{ item: 'item.fence', qty: -3 }] });
    expect(taken.slots?.[0]).toEqual({ item: 'item.fence', qty: 3 });
    expect(chestOf(after(taken), chestId)?.slots[0]).toEqual({ item: 'item.fence', qty: 2 });
    const back = move(
      { v: 3, slots: taken.slots ?? [], recent: [], progress: { xp: {}, found: [] } },
      0,
      INVENTORY_SLOTS + 1,
      3,
      after(taken),
    );
    expect(back).toMatchObject({ outcome: 'moved', transfers: [{ item: 'item.fence', qty: 3 }] });
    expect(chestOf(after(back), chestId)?.slots.slice(0, 2)).toEqual([
      { item: 'item.fence', qty: 2 },
      { item: 'item.fence', qty: 3 },
    ]);
  });

  it('gives a stack once when two take it at the same moment', () => {
    const first = move(empty, INVENTORY_SLOTS, 0, 5);
    expect(first.outcome).toBe('moved');
    // The second request is applied to the chest as the first left it: nothing there to take.
    expect(move(empty, INVENTORY_SLOTS, 0, 5, after(first)).outcome).toBe('invalid');
  });

  it('refuses a chest out of reach, a chest that is not one, and an impossible move', () => {
    const far = { x: (1 * 16 + 8) * 16, y: (1 * 16 + 14) * 16, facing: 'down' } as const;
    expect(move(empty, INVENTORY_SLOTS, 0, 1, stocked, far).outcome).toBe('out-of-reach');
    expect(
      moveWithChest(
        { island: stocked, character: empty, body, catalog },
        { id: 'r', chest: 'nope', from: 32, to: 0, qty: 1 },
      ).outcome,
    ).toBe('invalid');
    expect(move(empty, INVENTORY_SLOTS, 0, 6).outcome).toBe('invalid'); // more than the stack holds
  });

  it('reads moves from the network only when well-formed', () => {
    const good = { id: 'request-0004', chest: chestId, from: 32, to: 0, qty: 2 };
    expect(parseChestMove(good)).toEqual(good);
    for (const bad of [
      { ...good, from: 32, to: 32 },
      { ...good, qty: 0 },
      { ...good, to: 96 },
      { ...good, chest: '' },
    ]) {
      expect(parseChestMove(bad)).toBeNull();
    }
  });
});
