// Fruit trees and falling trees (lot 4.10): any hit of the axe shakes a fruit tree's fruit to the ground,
// each fruit falling from where it hangs to beside the trunk; the fruit grows back later, and a felling never
// brings it back sooner. Every tree falls: the oak and the fruit trees with the pack's fall, the young tree
// toppling onto its lying sprite, their wood along their trunk.
import { describe, expect, it } from 'vitest';
import {
  bearsFruit,
  type CharacterDocument,
  createIslandDocument,
  DROP_LANDING_MS,
  emptySlots,
  type GameCatalog,
  type GroundDrop,
  type HarvestRule,
  type IslandDocument,
  MAX_GROUND_DROPS,
  type ModuleTemplate,
  PICKUP_DELAY_MS,
  regrowResources,
  type ResourceThing,
  type Slot,
  SUBPIXELS,
  TREE_FALL_MS,
  type UseContext,
  useOnTile,
  validateIslandDocument,
} from '../src/index.ts';

const FRUIT_MS = 3_600_000;
const TREE_MS = 1_800_000;
const HANGING = [
  { x: 5, y: -22 },
  { x: -7, y: -19 },
  { x: 2, y: -12 },
];
const HARVEST: Record<string, HarvestRule> = {
  apple: {
    tool: 'axe',
    hits: 3,
    drops: [{ item: 'item.log', min: 2, max: 2 }],
    regrowMs: TREE_MS,
    remains: { sprite: 'stump', blocking: true },
    fall: 'tree-fall',
    fruit: { item: 'item.apple', at: HANGING, regrowMs: FRUIT_MS },
  },
  young: {
    tool: 'axe',
    hits: 1,
    drops: [{ item: 'item.log', min: 1, max: 1 }],
    regrowMs: TREE_MS,
    remains: { sprite: 'stump', blocking: true },
    topple: 'young-lying',
  },
};
const catalog: GameCatalog = {
  placement: () => ({ footprint: { width: 1, height: 1 }, blocking: true, on: 'grass' }),
  stackSize: (item) => ({ 'item.log': 99, 'item.apple': 99, 'item.axe': 1 })[item],
  harvest: (def) => HARVEST[def],
  tool: (item) => (item === 'item.axe' ? { action: 'chop', cooldownMs: 400 } : undefined),
  crop: () => undefined,
  cropOfSeed: () => undefined,
  waterLastsMs: 60_000,
  recipe: () => undefined,
  placeable: () => undefined,
  placeables: () => [],
  object: () => undefined,
};
// Sand all around, grass inside: an apple tree inland, one on the west shore (column 1), a young tree.
const TEMPLATE: ModuleTemplate = {
  id: 'module.test',
  terrain: Array.from({ length: 10 }, (_, y) => (y === 0 || y === 9 ? 'ssssssssss' : 'sggggggggs')),
  spawn: { x: 5, y: 7 },
  dock: { x: 9, y: 5, facing: 'east' },
  resources: [
    { def: 'apple', x: 5, y: 4 },
    { def: 'apple', x: 1, y: 4 },
    { def: 'young', x: 3, y: 2 },
  ],
  decor: [],
  objects: [],
};
let n = 0;
const island: IslandDocument = createIslandDocument(TEMPLATE, '0.13.0', () => `r${++n}`);
const NOW = 1_800_000_000_000;
const character = (): CharacterDocument => {
  const slots: Slot[] = emptySlots();
  slots[0] = { item: 'item.axe', qty: 1 };
  return { v: 2, slots, recent: [] };
};
const feet = (x: number, y: number) => ({ x: x * SUBPIXELS, y: y * SUBPIXELS, facing: 'down' as const });
const context = (overrides: Partial<UseContext> = {}): UseContext => ({
  island,
  character: character(),
  body: feet(5 * 16 + 8 + 12, 4 * 16 + 14),
  catalog,
  now: NOW,
  random: () => 0.5,
  newId: () => `d${++n}`,
  actor: 'zoe',
  ...overrides,
});
const hit = (x: number, y: number, overrides: Partial<UseContext> = {}) =>
  useOnTile(context(overrides), { id: 'request-0001', x, y, slot: 0 });
const base = (tx: number, ty: number) => ({ x: tx * 16 + 8, y: (ty + 1) * 16 - 3 });
const tree = (doc: IslandDocument, tx: number, ty: number): ResourceThing => {
  const found = doc.resources.find((r) => r.x === tx && r.y === ty);
  if (!found) throw new Error(`no resource at ${tx},${ty}`);
  return found;
};

describe('a fruit tree hit with the axe', () => {
  it('shakes its fruit to the ground at the first hit, each fruit from where it hangs to beside the trunk', () => {
    expect(bearsFruit(tree(island, 5, 4), HARVEST['apple'], NOW)).toBe(true);
    const result = hit(5, 4);
    expect(result.outcome).toBe('hit');
    const fruit = result.dropped ?? [];
    expect(fruit.map((d) => d.item)).toEqual(['item.apple', 'item.apple', 'item.apple']);
    const at = base(5, 4);
    fruit.forEach((d, i) => {
      const hanging = HANGING[i] ?? { x: 0, y: 0 };
      // On the side it hung, 16 to 20 pixels from the trunk, about the base's depth.
      const side = hanging.x >= 0 ? 1 : -1;
      expect(side * (d.x - at.x)).toBeGreaterThanOrEqual(16);
      expect(side * (d.x - at.x)).toBeLessThanOrEqual(20);
      expect(d.y - at.y).toBeGreaterThanOrEqual(-8);
      expect(d.y - at.y).toBeLessThanOrEqual(1);
      expect(d).toMatchObject({ qty: 1, by: 'zoe', readyAt: NOW + DROP_LANDING_MS + PICKUP_DELAY_MS });
      // It springs from the crown at once, not after a fall.
      expect(result.springs?.[d.id]).toEqual({ x: at.x + hanging.x, y: at.y + hanging.y, afterMs: 0 });
    });
    // The two on the right lie one behind the other, not on top of each other.
    const [first, , third] = fruit;
    expect(Math.abs((first?.y ?? 0) - (third?.y ?? 0))).toBeGreaterThanOrEqual(5);
    const after = result.island ?? island;
    expect(after.drops).toEqual(fruit);
    expect(tree(after, 5, 4)).toMatchObject({ hits: 1, fruitAt: NOW + FRUIT_MS });
    expect(bearsFruit(tree(after, 5, 4), HARVEST['apple'], NOW)).toBe(false);
    expect(validateIslandDocument(after, catalog.placement)).toEqual([]);
  });

  it('has nothing left to shake at the next hit, until its fruit has grown back', () => {
    const shaken = hit(5, 4).island ?? island;
    const again = hit(5, 4, { island: shaken, now: NOW + 1_000 });
    expect(again.outcome).toBe('hit');
    expect(again.dropped).toBeUndefined();
    expect(tree(again.island ?? shaken, 5, 4)).toMatchObject({ hits: 2, fruitAt: NOW + FRUIT_MS });
    // The fruit grows back at its time, on the standing tree, and is shaken off again.
    expect(regrowResources(shaken, NOW + FRUIT_MS - 1).fruited).toEqual([]);
    const grown = regrowResources(shaken, NOW + FRUIT_MS);
    const id = tree(shaken, 5, 4).id;
    expect(grown.fruited).toEqual([id]);
    expect(tree(grown.island, 5, 4).fruitAt).toBeUndefined();
    expect(tree(grown.island, 5, 4).hits).toBe(1);
    const later = hit(5, 4, { island: grown.island, now: NOW + FRUIT_MS });
    expect(later.dropped?.map((d) => d.item)).toEqual(['item.apple', 'item.apple', 'item.apple']);
  });

  it('drops its fruit at once and its wood once the crown has landed, when one hit fells it bearing fruit', () => {
    const worn: IslandDocument = {
      ...island,
      resources: island.resources.map((r) => (r.x === 5 && r.y === 4 ? { ...r, hits: 2 } : r)),
    };
    const result = hit(5, 4, { island: worn });
    expect(result.outcome).toBe('gathered');
    expect(result.fell).toBe(-1);
    const items = (result.dropped ?? []).map((d) => d.item);
    expect(items).toEqual(['item.apple', 'item.apple', 'item.apple', 'item.log', 'item.log']);
    for (const d of result.dropped ?? []) {
      expect(result.springs?.[d.id]?.afterMs).toBe(d.item === 'item.apple' ? 0 : TREE_FALL_MS);
    }
    // Felled, it still owes its fruit: grown back, it bears none until the fruit's own time.
    const stump = tree(result.island ?? worn, 5, 4);
    expect(stump).toMatchObject({ regrowAt: NOW + TREE_MS, fruitAt: NOW + FRUIT_MS });
    const back = regrowResources(result.island ?? worn, NOW + TREE_MS);
    expect(back.regrown).toEqual([stump.id]);
    expect(tree(back.island, 5, 4)).toEqual({ id: stump.id, def: 'apple', x: 5, y: 4, fruitAt: NOW + FRUIT_MS });
    expect(bearsFruit(tree(back.island, 5, 4), HARVEST['apple'], NOW + TREE_MS)).toBe(false);
    expect(regrowResources(back.island, NOW + FRUIT_MS).fruited).toEqual([stump.id]);
  });

  it('never shakes fruit into the sea: by the shore it lies on land', () => {
    // The tree at column 1: the sand of column 0 west of it, then the sea; fruit thrown as far as it goes.
    for (const r of [0, 0.5, 0.99]) {
      const result = hit(1, 4, { body: feet(1 * 16 + 8 + 12, 4 * 16 + 14), random: () => r });
      expect(result.dropped).toHaveLength(3);
      expect(validateIslandDocument(result.island ?? island, catalog.placement)).toEqual([]);
    }
  });

  it('shakes its fruit off in one stack once the island holds many things on its ground', () => {
    const lying: GroundDrop[] = Array.from({ length: MAX_GROUND_DROPS - 1 }, (_, i) => ({
      id: `g${i}`,
      item: 'item.log',
      qty: 1,
      x: 5 * 16 + 4,
      y: 6 * 16 + 4,
      readyAt: NOW,
    }));
    const result = hit(5, 4, { island: { ...island, drops: lying } });
    expect(result.dropped).toEqual([expect.objectContaining({ item: 'item.apple', qty: 3 })]);
  });

  it('refuses a fruit time that is no time', () => {
    for (const fruitAt of [-1, 1.5, Number.NaN]) {
      const bad: IslandDocument = {
        ...island,
        resources: island.resources.map((r) => (r.x === 5 && r.y === 4 ? { ...r, fruitAt } : r)),
      };
      expect(validateIslandDocument(bad, catalog.placement).join()).toContain('invalid fruit time');
    }
  });
});

describe('a young tree felled', () => {
  it('topples away from the player, its wood lying along its trunk once it has landed', () => {
    const result = hit(3, 2, { body: feet(3 * 16 + 8 - 12, 2 * 16 + 14) });
    expect(result.outcome).toBe('gathered');
    expect(result.fell).toBe(1);
    const at = base(3, 2);
    for (const d of result.dropped ?? []) {
      expect(d.x).toBeGreaterThan(at.x + 2);
      expect(result.springs?.[d.id]?.afterMs).toBe(TREE_FALL_MS);
    }
  });
});
