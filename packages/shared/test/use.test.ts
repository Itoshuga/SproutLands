// The "use" rules: picking, hits with the right tool, reach, a full inventory that loses nothing, and
// regrowth at server time.
import { describe, expect, it } from 'vitest';
import {
  addItem,
  type CharacterDocument,
  collisionsOf,
  countItem,
  createCollisionMap,
  createIslandDocument,
  emptySlots,
  type GameCatalog,
  type HarvestRule,
  INVENTORY_SLOTS,
  type IslandDocument,
  type ModuleTemplate,
  regrowResources,
  type Slot,
  SUBPIXELS,
  type UseContext,
  useOnTile,
} from '../src/index.ts';

const HARVEST: Record<string, HarvestRule> = {
  flower: { tool: 'hand', hits: 1, drops: [{ item: 'item.flower', min: 1, max: 1 }], regrowMs: 600_000 },
  pebble: { tool: 'hand', hits: 1, drops: [{ item: 'item.stone', min: 1, max: 1 }] },
  tree: {
    tool: 'axe',
    hits: 3,
    drops: [{ item: 'item.log', min: 2, max: 4 }],
    regrowMs: 1_800_000,
    remains: { sprite: 'stump', blocking: true },
  },
};
const catalog: GameCatalog = {
  placement: (def) => ({ footprint: { width: 1, height: 1 }, blocking: def === 'tree', on: 'grass' }),
  stackSize: (item) => ({ 'item.flower': 99, 'item.stone': 99, 'item.log': 99, 'item.axe': 1 })[item],
  harvest: (def) => HARVEST[def],
  tool: (item) => (item === 'item.axe' ? { action: 'chop', cooldownMs: 400 } : undefined),
};
const TEMPLATE: ModuleTemplate = {
  id: 'module.test',
  terrain: Array.from({ length: 10 }, (_, y) => (y === 0 || y === 9 ? 'ssssssssss' : 'sggggggggs')),
  spawn: { x: 5, y: 5 },
  dock: { x: 9, y: 5, facing: 'east' },
  resources: [
    { def: 'flower', x: 4, y: 5 },
    { def: 'pebble', x: 6, y: 5 },
    { def: 'tree', x: 5, y: 4 },
    { def: 'flower', x: 1, y: 1 },
  ],
  decor: [],
};
let n = 0;
const island: IslandDocument = createIslandDocument(TEMPLATE, '0.3.0', () => `r${++n}`);
const [flower, pebble, tree, farFlower] = island.resources;
const character = (slots: Slot[] = emptySlots()): CharacterDocument => ({ v: 2, slots, recent: [] });
const withAxe = (): Slot[] => {
  const slots = emptySlots();
  slots[2] = { item: 'item.axe', qty: 1 };
  return slots;
};
const NOW = 1_800_000_000_000;
const context = (overrides: Partial<UseContext> = {}): UseContext => ({
  island,
  character: character(),
  body: { x: (5 * 16 + 8) * SUBPIXELS, y: (5 * 16 + 14) * SUBPIXELS, facing: 'down' },
  catalog,
  now: NOW,
  random: () => 0.5,
  ...overrides,
});
const use = (x: number, y: number, slot = 0, overrides: Partial<UseContext> = {}) =>
  useOnTile(context(overrides), { id: 'request-0001', x, y, slot });

describe('use: picking by hand', () => {
  it('picks a flower whatever is held, which then grows back at server time', () => {
    const result = use(4, 5, 2, { character: character(withAxe()) });
    expect(result.outcome).toBe('gathered');
    expect(result.gained).toEqual([{ item: 'item.flower', qty: 1 }]);
    expect(countItem(result.slots ?? [], 'item.flower')).toBe(1);
    const picked = result.island?.resources.find((r) => r.id === flower?.id);
    expect(picked?.regrowAt).toBe(NOW + 600_000);
    // Gone: using the same tile again does nothing.
    expect(use(4, 5, 0, { island: result.island ?? island }).outcome).toBe('nothing');
    // Back at the time set, not a millisecond before.
    expect(regrowResources(result.island ?? island, NOW + 599_999).regrown).toEqual([]);
    const back = regrowResources(result.island ?? island, NOW + 600_000);
    expect(back.regrown).toEqual([flower?.id]);
    expect(back.island.resources.find((r) => r.id === flower?.id)).toEqual(flower);
  });

  it('removes for good what does not grow back', () => {
    const result = use(6, 5);
    expect(result.outcome).toBe('gathered');
    expect(result.island?.resources.some((r) => r.id === pebble?.id)).toBe(false);
  });

  it('refuses what is out of reach, and an empty tile', () => {
    expect(use(1, 1).outcome).toBe('out-of-reach');
    expect(farFlower).toBeDefined();
    expect(use(5, 6).outcome).toBe('nothing');
    expect(use(4, 5, 8).outcome).toBe('invalid');
  });
});

describe('use: hits with a tool', () => {
  it('takes the right tool, counts the hits, and gives the drops on the last one', () => {
    expect(use(5, 4, 0).outcome).toBe('wrong-tool'); // bare hands
    let current = island;
    const slots = withAxe();
    for (let hit = 1; hit < 3; hit++) {
      const result = use(5, 4, 2, { island: current, character: character(slots) });
      expect(result.outcome).toBe('hit');
      current = result.island ?? current;
      expect(current.resources.find((r) => r.id === tree?.id)?.hits).toBe(hit);
    }
    const last = use(5, 4, 2, { island: current, character: character(slots), random: () => 0.99 });
    expect(last.outcome).toBe('gathered');
    expect(last.gained).toEqual([{ item: 'item.log', qty: 4 }]);
    const felled = last.island?.resources.find((r) => r.id === tree?.id);
    expect(felled).toEqual({ id: tree?.id, def: 'tree', x: 5, y: 4, regrowAt: NOW + 1_800_000 }); // hits reset
    expect(last.action).toBe('chop');
    // Its stump still blocks the way while it grows back; a picked flower does not.
    expect(collisionsOf(last.island ?? island, catalog).isBlocked(5, 4)).toBe(true);
    expect(createCollisionMap(last.island ?? island, catalog.placement).isBlocked(5, 4)).toBe(false);
  });
});

describe('use: a full inventory', () => {
  it('loses nothing: the resource stays and the inventory is unchanged', () => {
    let full: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'item.stone', qty: 99 }));
    full = addItem(full, 'item.flower', 0, 99).slots;
    const result = use(4, 5, 0, { character: character(full) });
    expect(result.outcome).toBe('inventory-full');
    expect(result.island).toBeUndefined();
    expect(result.slots).toBeUndefined();
  });
});
