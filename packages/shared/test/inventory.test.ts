// Inventory operations: exact behaviour, and conservation over thousands of random operations (property
// tests: no operation creates or destroys an item, except add and remove, by exactly what they report).
import { describe, expect, it } from 'vitest';
import {
  addItem,
  countItem,
  emptySlots,
  INVENTORY_SLOTS,
  migrateCharacterDocument,
  moveStack,
  remember,
  removeItem,
  RECENT_REQUESTS,
  roomFor,
  type Slot,
  totals,
  validateCharacterDocument,
} from '../src/index.ts';

const SIZES: Record<string, number> = { 'item.seed': 99, 'item.log': 20, 'item.hoe': 1 };
const size = (item: string): number | undefined => SIZES[item];

/** Small deterministic generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('inventory operations', () => {
  it('stacks onto existing stacks first, then fills empty slots from the toolbar', () => {
    let slots = emptySlots();
    slots[3] = { item: 'item.log', qty: 15 };
    const { slots: after, added } = addItem(slots, 'item.log', 30, 20);
    expect(added).toBe(30);
    expect(after[3]).toEqual({ item: 'item.log', qty: 20 });
    expect(after[0]).toEqual({ item: 'item.log', qty: 20 });
    expect(after[1]).toEqual({ item: 'item.log', qty: 5 });
    slots = after;
    expect(countItem(slots, 'item.log')).toBe(45);
  });

  it('adds what fits and says so when the inventory is full', () => {
    const full: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'item.hoe', qty: 1 }));
    full[5] = { item: 'item.log', qty: 18 };
    expect(roomFor(full, 'item.log', 20)).toBe(2);
    const { slots, added } = addItem(full, 'item.log', 7, 20);
    expect(added).toBe(2);
    expect(countItem(slots, 'item.log')).toBe(20);
  });

  it('removes exactly the quantity asked, or nothing at all when short', () => {
    const slots = addItem(emptySlots(), 'item.seed', 30, 99).slots;
    expect(removeItem(slots, 'item.seed', 31)).toBeNull();
    const after = removeItem(slots, 'item.seed', 12);
    expect(after && countItem(after, 'item.seed')).toBe(18);
  });

  it('moves, merges, splits and swaps stacks, and refuses moves that make no sense', () => {
    let slots = emptySlots();
    slots[0] = { item: 'item.log', qty: 12 };
    slots[1] = { item: 'item.log', qty: 15 };
    slots[2] = { item: 'item.hoe', qty: 1 };
    expect(moveStack(slots, 0, 1, undefined, size)?.slice(0, 2)).toEqual([
      { item: 'item.log', qty: 7 },
      { item: 'item.log', qty: 20 },
    ]); // merged up to the stack size
    expect(moveStack(slots, 0, 9, 5, size)?.[9]).toEqual({ item: 'item.log', qty: 5 }); // split
    expect(moveStack(slots, 0, 2, undefined, size)?.slice(0, 3)).toEqual([slots[2], slots[1], slots[0]]); // swap
    expect(moveStack(slots, 0, 2, 4, size)).toBeNull(); // part of a stack onto another item
    expect(moveStack(slots, 5, 6, undefined, size)).toBeNull(); // empty source
    expect(moveStack(slots, 0, INVENTORY_SLOTS, undefined, size)).toBeNull(); // out of range
    slots = moveStack(slots, 0, 1, undefined, size) ?? slots;
    expect(moveStack(slots, 0, 1, undefined, size)).toBeNull(); // the target stack is full
  });

  it('never creates nor destroys an item over 20,000 random operations', () => {
    const next = random(42);
    const items = Object.keys(SIZES);
    let slots = emptySlots();
    const expected = new Map<string, number>();
    for (let step = 0; step < 20_000; step++) {
      const item = items[Math.floor(next() * items.length)] ?? 'item.seed';
      const op = next();
      if (op < 0.3) {
        const asked = 1 + Math.floor(next() * 40);
        const result = addItem(slots, item, asked, SIZES[item] ?? 1);
        expect(result.added).toBeLessThanOrEqual(asked);
        slots = result.slots;
        expected.set(item, (expected.get(item) ?? 0) + result.added);
      } else if (op < 0.5) {
        const asked = 1 + Math.floor(next() * 30);
        const result = removeItem(slots, item, asked);
        if (result) {
          slots = result;
          expected.set(item, (expected.get(item) ?? 0) - asked);
        }
      } else {
        const from = Math.floor(next() * INVENTORY_SLOTS);
        const to = Math.floor(next() * INVENTORY_SLOTS);
        const qty = next() < 0.5 ? undefined : 1 + Math.floor(next() * 25);
        slots = moveStack(slots, from, to, qty, size) ?? slots;
      }
      expect(slots).toHaveLength(INVENTORY_SLOTS);
      for (const slot of slots) if (slot) expect(slot.qty).toBeLessThanOrEqual(SIZES[slot.item] ?? 0);
    }
    const actual = totals(slots);
    for (const item of items) expect(actual.get(item) ?? 0).toBe(expected.get(item) ?? 0);
  });

  it('remembers the latest requests only', () => {
    let recent = remember([], 'a', 'ok');
    for (let i = 0; i < RECENT_REQUESTS + 10; i++) recent = remember(recent, `r${i}`, 'ok');
    expect(recent).toHaveLength(RECENT_REQUESTS);
    expect(recent.some((r) => r.id === 'a')).toBe(false);
  });
});

describe('character document', () => {
  const kit = [
    { item: 'item.hoe', qty: 1 },
    { item: 'item.seed', qty: 5 },
  ];

  it('gives an empty version 1 document the starting kit, toolbar first', () => {
    const { document, from } = migrateCharacterDocument({}, kit, size);
    expect(from).toBe(1);
    expect(document.slots.slice(0, 3)).toEqual([kit[0], kit[1], null]);
    expect(validateCharacterDocument(document, size)).toEqual([]);
  });

  it('keeps the items of a filled version 1 document, without the kit', () => {
    const { document } = migrateCharacterDocument({ 'item.log': 25 }, kit, size);
    expect(totals(document.slots)).toEqual(new Map([['item.log', 25]]));
  });

  it('leaves a current document as it is, and refuses an unknown version', () => {
    const current = migrateCharacterDocument({}, kit, size).document;
    expect(migrateCharacterDocument(current, kit, size)).toEqual({ document: current, from: 3 });
    expect(() => migrateCharacterDocument({ v: 9 }, kit, size)).toThrow(/unknown character document version/);
  });

  it('reports slots that break the rules', () => {
    const slots = emptySlots();
    slots[0] = { item: 'item.hoe', qty: 2 };
    slots[1] = { item: 'item.unknown', qty: 1 };
    expect(validateCharacterDocument({ v: 3, slots, recent: [], progress: { xp: {}, found: [] } }, size)).toEqual([
      'slot 0: invalid quantity 2 of item.hoe',
      'slot 1: unknown item item.unknown',
    ]);
  });
});
