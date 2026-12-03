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
  cropProgress,
  cropStage,
  regrowResources,
  type Slot,
  SUBPIXELS,
  type UseContext,
  useOnTile,
  DROP_LANDING_MS,
  PICKUP_DELAY_MS,
  validateIslandDocument,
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
  stackSize: (item) =>
    ({
      'item.flower': 99,
      'item.stone': 99,
      'item.log': 99,
      'item.axe': 1,
      'item.hoe': 1,
      'item.can': 1,
      'item.seed': 99,
      'item.veg': 99,
    })[item],
  harvest: (def) => HARVEST[def],
  tool: (item) =>
    (
      ({
        'item.axe': { action: 'chop', cooldownMs: 400 },
        'item.hoe': { action: 'till', cooldownMs: 400 },
        'item.can': { action: 'water', cooldownMs: 400 },
      }) as const
    )[item as 'item.axe'],
  crop: (def) =>
    def === 'crop.test'
      ? {
          seedItem: 'item.seed',
          produce: { item: 'item.veg', min: 1, max: 2 },
          growthMs: 100_000,
          stages: [0, 0.5, 1],
          needsWater: true,
        }
      : undefined,
  cropOfSeed: (item) => (item === 'item.seed' ? 'crop.test' : undefined),
  waterLastsMs: 60_000,
  recipe: () => undefined,
  placeable: () => undefined,
  placeables: () => [],
  object: () => undefined,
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
  objects: [],
};
let n = 0;
const island: IslandDocument = createIslandDocument(TEMPLATE, '0.3.0', () => `r${++n}`);
const [flower, pebble, tree, farFlower] = island.resources;
const character = (slots: Slot[] = emptySlots()): CharacterDocument => ({
  v: 3,
  slots,
  recent: [],
  progress: { xp: {}, found: [] },
});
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
  newId: () => 'crop-1',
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
  it('takes the right tool, counts the hits, and knocks the drops to the ground on the last one', () => {
    expect(use(5, 4, 0).outcome).toBe('wrong-tool'); // bare hands
    let current = island;
    const slots = withAxe();
    for (let hit = 1; hit < 3; hit++) {
      const result = use(5, 4, 2, { island: current, character: character(slots) });
      expect(result.outcome).toBe('hit');
      current = result.island ?? current;
      expect(current.resources.find((r) => r.id === tree?.id)?.hits).toBe(hit);
    }
    const last = use(5, 4, 2, {
      island: current,
      character: character(slots),
      random: () => 0.99,
      actor: 'zoe',
      newId: () => `drop-${++n}`,
    });
    expect(last.outcome).toBe('gathered');
    // Nothing straight to the bag (lot 4.9): four logs on the ground, one by one, around the tree, on land,
    // ready once they have landed, Zoé's to pick up first.
    expect(last.gained).toBeUndefined();
    expect(last.slots).toBeUndefined();
    expect(last.dropped?.map((d) => [d.item, d.qty])).toEqual([1, 2, 3, 4].map(() => ['item.log', 1]));
    expect(last.island?.drops).toEqual(last.dropped);
    for (const drop of last.dropped ?? []) {
      expect(Math.hypot(drop.x - (5 * 16 + 8), drop.y - (5 * 16 - 3))).toBeLessThanOrEqual(14);
      expect(drop.readyAt).toBe(NOW + DROP_LANDING_MS + PICKUP_DELAY_MS);
      expect(drop.by).toBe('zoe');
    }
    expect(validateIslandDocument(last.island ?? island, catalog.placement)).toEqual([]);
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

describe('use: farming', () => {
  const hands = (...stacks: [number, Slot][]): CharacterDocument => {
    const slots = emptySlots();
    for (const [i, stack] of stacks) slots[i] = stack;
    return character(slots);
  };
  const farmer = hands(
    [0, { item: 'item.hoe', qty: 1 }],
    [1, { item: 'item.seed', qty: 3 }],
    [2, { item: 'item.can', qty: 1 }],
  );
  const at = (doc: IslandDocument | undefined) => doc ?? island;

  it('tills grass with the hoe, once, and never sand, a resource, or without the hoe', () => {
    const tilled = use(6, 6, 0, { character: farmer });
    expect(tilled).toMatchObject({ outcome: 'tilled', action: 'till' });
    expect(tilled.island?.soil).toEqual([{ x: 6, y: 6 }]);
    expect(use(6, 6, 0, { character: farmer, island: at(tilled.island) }).outcome).toBe('nothing'); // already tilled
    expect(use(4, 5, 0, { character: farmer }).outcome).toBe('gathered'); // a flower is picked, not tilled
    expect(use(6, 6, 2, { character: farmer }).outcome).toBe('nothing'); // the can on grass
    const sand = useOnTile(
      context({ character: farmer, body: { x: (5 * 16 + 8) * 16, y: (9 * 16 + 14) * 16, facing: 'down' } }),
      {
        id: 'request-0002',
        x: 5,
        y: 9,
        slot: 0,
      },
    );
    expect(sand.outcome).toBe('nothing'); // the sandy shore
  });

  it('sows one seed on tilled soil, and grows it only while the soil is watered', () => {
    const soil = at(use(6, 6, 0, { character: farmer }).island);
    const sown = use(6, 6, 1, { character: farmer, island: soil });
    expect(sown).toMatchObject({ outcome: 'planted', target: 'crop-1' });
    expect(sown.slots?.[1]).toEqual({ item: 'item.seed', qty: 2 });
    const crop = sown.island?.crops[0];
    expect(crop).toEqual({ id: 'crop-1', def: 'crop.test', x: 6, y: 6, progressMs: 0, progressAt: NOW });
    const rule = catalog.crop('crop.test');
    if (!crop || !rule) throw new Error('no crop');
    // Dry: an hour later, not a millisecond of growth (and nothing dies).
    expect(cropProgress(crop, sown.island?.soil[0], rule, NOW + 3_600_000)).toBe(0);
    // Watered at NOW + 10 s for 60 s: grows 60 s, then pauses.
    const watered = use(6, 6, 2, { character: farmer, island: at(sown.island), now: NOW + 10_000 });
    expect(watered).toMatchObject({ outcome: 'watered', action: 'water' });
    const wet = watered.island?.soil[0];
    const settled = watered.island?.crops[0];
    expect(wet?.wateredUntil).toBe(NOW + 70_000);
    if (!settled) throw new Error('no crop');
    expect(cropProgress(settled, wet, rule, NOW + 40_000)).toBe(30_000);
    expect(cropProgress(settled, wet, rule, NOW + 3_600_000)).toBe(60_000); // paused when dry, not lost
    expect(cropStage(rule, 60_000)).toBe(1);
    // Not ripe: nothing to harvest.
    expect(use(6, 6, 0, { character: farmer, island: at(watered.island), now: NOW + 3_600_000 }).outcome).toBe(
      'nothing',
    );
  });

  it('harvests a ripe crop by hand, whatever is held, and loses nothing to a full bag', () => {
    const soil = at(use(6, 6, 0, { character: farmer }).island);
    const sown = at(use(6, 6, 1, { character: farmer, island: soil }).island);
    const ripe: IslandDocument = { ...sown, crops: sown.crops.map((c) => ({ ...c, progressMs: 100_000 })) };
    const harvest = use(6, 6, 2, { character: farmer, island: ripe, random: () => 0.99 });
    expect(harvest).toMatchObject({ outcome: 'gathered', action: 'pick', gained: [{ item: 'item.veg', qty: 2 }] });
    expect(harvest.island?.crops).toEqual([]);
    expect(harvest.island?.soil).toEqual([{ x: 6, y: 6 }]); // the soil stays tilled
    const full: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'item.stone', qty: 99 }));
    expect(use(6, 6, 0, { character: character(full), island: ripe }).outcome).toBe('inventory-full');
  });
});
