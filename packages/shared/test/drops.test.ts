// Things on the ground (lot 4.9): what a tool knocks out falls around the resource (a felled tree's wood
// along its trunk, away from the player, never in the water), lies there whatever the bag holds, and goes
// to one character only: the nearest who may take it and has room, its knocker first for a moment.
import { describe, expect, it } from 'vitest';
import {
  addItem,
  type CharacterDocument,
  type Collector,
  collectDrops,
  countItem,
  createIslandDocument,
  DROP_LANDING_MS,
  emptySlots,
  type GameCatalog,
  type GroundDrop,
  type HarvestRule,
  INVENTORY_SLOTS,
  type IslandDocument,
  layDrops,
  MAX_GROUND_DROPS,
  migrateIslandDocument,
  type ModuleTemplate,
  PICKUP_DELAY_MS,
  PICKUP_PRIORITY_MS,
  PICKUP_RADIUS,
  type Slot,
  SUBPIXELS,
  TREE_FALL_MS,
  type UseContext,
  useOnTile,
  validateIslandDocument,
} from '../src/index.ts';

const HARVEST: Record<string, HarvestRule> = {
  oak: {
    tool: 'axe',
    hits: 1,
    drops: [
      { item: 'item.log', min: 3, max: 3 },
      { item: 'item.stick', min: 1, max: 1 },
    ],
    regrowMs: 1_800_000,
    remains: { sprite: 'stump', blocking: true },
    fall: 'tree-fall',
  },
  rock: { tool: 'pickaxe', hits: 1, drops: [{ item: 'item.stone', min: 2, max: 2 }], regrowMs: 1_200_000 },
};
const catalog: GameCatalog = {
  placement: (def) => ({ footprint: { width: 1, height: 1 }, blocking: true, on: def === 'oak' ? 'grass' : 'ground' }),
  stackSize: (item) => ({ 'item.log': 99, 'item.stick': 99, 'item.stone': 99, 'item.axe': 1, 'item.pickaxe': 1 })[item],
  harvest: (def) => HARVEST[def],
  tool: (item) =>
    (
      ({
        'item.axe': { action: 'chop', cooldownMs: 400 },
        'item.pickaxe': { action: 'mine', cooldownMs: 400 },
      }) as const
    )[item as 'item.axe'],
  crop: () => undefined,
  cropOfSeed: () => undefined,
  waterLastsMs: 60_000,
  recipe: () => undefined,
  placeable: () => undefined,
  placeables: () => [],
  object: () => undefined,
};
// Sand all around, grass inside; an oak by the west shore (column 1), one inland, a rock inland.
const TEMPLATE: ModuleTemplate = {
  id: 'module.test',
  terrain: Array.from({ length: 10 }, (_, y) => (y === 0 || y === 9 ? 'ssssssssss' : 'sggggggggs')),
  spawn: { x: 5, y: 5 },
  dock: { x: 9, y: 5, facing: 'east' },
  resources: [
    { def: 'oak', x: 5, y: 4 },
    { def: 'oak', x: 1, y: 4 },
    { def: 'rock', x: 6, y: 6 },
    { def: 'rock', x: 0, y: 6 },
  ],
  decor: [],
  objects: [],
};
let n = 0;
const island: IslandDocument = createIslandDocument(TEMPLATE, '0.12.0', () => `r${++n}`);
const NOW = 1_800_000_000_000;
const withTool = (item: string): Slot[] => {
  const slots = emptySlots();
  slots[0] = { item, qty: 1 };
  return slots;
};
const character = (slots: Slot[]): CharacterDocument => ({ v: 3, slots, recent: [], progress: { xp: {}, found: [] } });
/** Feet at a source pixel position. */
const feet = (x: number, y: number) => ({ x: x * SUBPIXELS, y: y * SUBPIXELS, facing: 'down' as const });
const context = (overrides: Partial<UseContext> = {}): UseContext => ({
  island,
  character: character(withTool('item.axe')),
  body: feet(5 * 16 + 8 + 12, 4 * 16 + 14),
  catalog,
  now: NOW,
  random: () => 0.5,
  newId: () => `d${++n}`,
  actor: 'zoe',
  ...overrides,
});
const use = (x: number, y: number, overrides: Partial<UseContext> = {}) =>
  useOnTile(context(overrides), { id: 'request-0001', x, y, slot: 0 });
const treeBase = (tx: number, ty: number) => ({ x: tx * 16 + 8, y: (ty + 1) * 16 - 3 });

describe('a felled tree', () => {
  it('falls away from the player, its wood lying along its trunk, ready once the crown has landed', () => {
    const fromRight = use(5, 4);
    expect(fromRight.outcome).toBe('gathered');
    expect(fromRight.fell).toBe(-1);
    const base = treeBase(5, 4);
    const drops = fromRight.dropped ?? [];
    expect(drops.map((d) => d.item)).toEqual(['item.log', 'item.log', 'item.log', 'item.stick']);
    for (const d of drops) {
      expect(d.x).toBeLessThan(base.x - 2); // on its left
      expect(base.x - d.x).toBeLessThanOrEqual(30);
      expect(Math.abs(d.y - base.y)).toBeLessThanOrEqual(6);
      expect(d.readyAt).toBe(NOW + TREE_FALL_MS + DROP_LANDING_MS + PICKUP_DELAY_MS);
    }
    const fromLeft = use(5, 4, { body: feet(5 * 16 + 8 - 12, 4 * 16 + 14) });
    expect(fromLeft.fell).toBe(1);
    for (const d of fromLeft.dropped ?? []) expect(d.x).toBeGreaterThan(base.x + 2);
  });

  it('lies on land by the shore, as far as it may fall', () => {
    // The oak at column 1: west of it the sand (column 0), then the sea. A player on its east side.
    const shore = use(1, 4, { body: feet(1 * 16 + 8 + 12, 4 * 16 + 14), random: () => 0.99 });
    expect(shore.fell).toBe(-1);
    expect(validateIslandDocument(shore.island ?? island, catalog.placement)).toEqual([]);
    for (const d of shore.dropped ?? []) expect(d.x).toBeGreaterThanOrEqual(0);
  });

  it('is felled even with a full bag: everything lies on the ground, the bag unchanged', () => {
    const full: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'item.stone', qty: 99 }));
    full[0] = { item: 'item.axe', qty: 1 };
    const result = use(5, 4, { character: character(full) });
    expect(result.outcome).toBe('gathered');
    expect(result.slots).toBeUndefined();
    expect(result.island?.drops).toHaveLength(4);
  });
});

describe('a broken rock', () => {
  it('bursts its stones around it, on land, without a fall', () => {
    const result = use(6, 6, { character: character(withTool('item.pickaxe')), body: feet(6 * 16 + 8, 5 * 16 + 14) });
    expect(result.outcome).toBe('gathered');
    expect(result.fell).toBeUndefined();
    const base = treeBase(6, 6);
    expect(result.dropped).toHaveLength(2);
    for (const d of result.dropped ?? []) {
      expect(Math.hypot(d.x - base.x, d.y - base.y)).toBeLessThanOrEqual(13);
      expect(d.readyAt).toBe(NOW + DROP_LANDING_MS + PICKUP_DELAY_MS);
    }
  });

  it('never bursts into the sea: what would land in the water comes back towards the rock', () => {
    // The rock on the sand of column 0, the sea just west of it; stones thrown all around.
    for (const r of [0, 0.25, 0.5, 0.75, 0.99]) {
      const result = use(0, 6, {
        character: character(withTool('item.pickaxe')),
        body: feet(1 * 16 + 8, 6 * 16 + 14),
        random: () => r,
      });
      expect(result.outcome).toBe('gathered');
      expect(validateIslandDocument(result.island ?? island, catalog.placement)).toEqual([]);
    }
  });

  it('lies in stacks once the island holds many things on its ground', () => {
    const crowded: IslandDocument = {
      ...island,
      drops: Array.from({ length: MAX_GROUND_DROPS - 1 }, (_, i) => drop(`old${i}`, 'item.log', 1, 40, 40)),
    };
    const result = use(6, 6, {
      island: crowded,
      character: character(withTool('item.pickaxe')),
      body: feet(6 * 16 + 8, 5 * 16 + 14),
    });
    expect(result.dropped?.map((d) => [d.item, d.qty])).toEqual([['item.stone', 2]]);
  });

  it('grows the nearest stack of the same item once the ground is full, and lays apart a new kind (H-24)', () => {
    const full = Array.from({ length: MAX_GROUND_DROPS }, (_, i) =>
      drop(`old${i}`, 'item.log', 1, i % 2 === 0 ? 40 : 120, 40, { readyAt: NOW - 1 }),
    );
    const laid = layDrops(full, [
      drop('new-log', 'item.log', 3, 118, 44, { readyAt: NOW + 900 }),
      drop('new-stone', 'item.stone', 2, 60, 60),
    ]);
    expect(laid.drops).toHaveLength(MAX_GROUND_DROPS + 1);
    expect(laid.changed).toEqual([
      { ...full[1], qty: 4, readyAt: NOW + 900 }, // the nearest log: grown, not ready before the newcomer
      drop('new-stone', 'item.stone', 2, 60, 60),
    ]);
    expect(laid.drops.reduce((n, d) => n + d.qty, 0)).toBe(MAX_GROUND_DROPS + 5);
  });

  it('never holds more than its ceiling however long players fell, and never loses nor doubles a thing', () => {
    let doc: IslandDocument = {
      ...island,
      drops: Array.from({ length: MAX_GROUND_DROPS - 2 }, (_, i) => drop(`old${i}`, 'item.log', 1, 40 + (i % 50), 40)),
    };
    const total = (d: IslandDocument, item: string) =>
      d.drops.filter((g) => g.item === item).reduce((sum, g) => sum + g.qty, 0);
    for (let felled = 1; felled <= 60; felled++) {
      // The same oak felled again and again (grown back at once): 3 logs and a stick each time.
      const result = use(5, 4, { island: { ...doc, resources: island.resources }, now: NOW + felled });
      expect(result.outcome).toBe('gathered');
      const changed = result.dropped ?? [];
      doc = result.island ?? doc;
      expect(doc.drops.length).toBeLessThanOrEqual(MAX_GROUND_DROPS + 2); // one stack per kind beyond
      expect(new Set(doc.drops.map((d) => d.id)).size).toBe(doc.drops.length);
      expect(total(doc, 'item.log')).toBe(MAX_GROUND_DROPS - 2 + 3 * felled);
      expect(total(doc, 'item.stick')).toBe(felled);
      // What changed on the ground is told as it now lies; a grown stack does not spring again.
      for (const d of changed) expect(doc.drops).toContainEqual(d);
      for (const id of Object.keys(result.springs ?? {})) expect(id.startsWith('old')).toBe(false);
    }
    expect(validateIslandDocument(doc, catalog.placement)).toEqual([]);
  });
});

function drop(
  id: string,
  item: string,
  qty: number,
  x: number,
  y: number,
  extra: Partial<GroundDrop> = {},
): GroundDrop {
  return { id, item, qty, x, y, readyAt: NOW, ...extra };
}
const collector = (id: string, x: number, y: number, slots: Slot[] = emptySlots(), allowed = true): Collector => ({
  id,
  x: x * SUBPIXELS,
  y: y * SUBPIXELS,
  slots,
  allowed,
});
const stackSize = catalog.stackSize;

describe('picking things up', () => {
  const lying = (...drops: GroundDrop[]): IslandDocument => ({ ...island, drops });

  it('gives each thing to the nearest who may take it, once: never to two characters', () => {
    const ground = lying(drop('a', 'item.log', 1, 50, 50));
    const result = collectDrops(ground, [collector('lou', 50, 60), collector('zoe', 50, 55)], stackSize, NOW);
    expect(result.pickups).toEqual([{ drop: 'a', by: 'zoe', item: 'item.log', qty: 1, left: 0 }]);
    expect(result.island.drops).toEqual([]);
    expect(countItem(result.slots.get('zoe') ?? [], 'item.log')).toBe(1);
    expect(result.slots.has('lou')).toBe(false);
    // Equally near: the first by id, still only one of them.
    const tie = collectDrops(ground, [collector('zoe', 50, 55), collector('lou', 50, 45)], stackSize, NOW);
    expect(tie.pickups.map((p) => p.by)).toEqual(['lou']);
  });

  it('waits until it has landed, and leaves what lies beyond reach', () => {
    const ground = lying(drop('a', 'item.log', 1, 50, 50, { readyAt: NOW + 1 }), drop('b', 'item.log', 1, 50, 50));
    const near = collector('zoe', 50, 50 + PICKUP_RADIUS);
    expect(collectDrops(ground, [near], stackSize, NOW).pickups.map((p) => p.drop)).toEqual(['b']);
    expect(collectDrops(ground, [near], stackSize, NOW + 1).pickups.map((p) => p.drop)).toEqual(['a', 'b']);
    const far = collector('zoe', 50, 50 + PICKUP_RADIUS + 1);
    expect(collectDrops(ground, [far], stackSize, NOW + 1).pickups).toEqual([]);
  });

  it('keeps it for whoever knocked it out for a moment, then lets anyone allowed take it', () => {
    const ground = lying(drop('a', 'item.log', 1, 50, 50, { by: 'zoe' }));
    const lou = collector('lou', 50, 52);
    expect(collectDrops(ground, [lou], stackSize, NOW + PICKUP_PRIORITY_MS - 1).pickups).toEqual([]);
    expect(collectDrops(ground, [lou], stackSize, NOW + PICKUP_PRIORITY_MS).pickups.map((p) => p.by)).toEqual(['lou']);
    // Zoé herself, at once, even with Lou nearer.
    const both = collectDrops(ground, [lou, collector('zoe', 50, 60)], stackSize, NOW);
    expect(both.pickups.map((p) => p.by)).toEqual(['zoe']);
  });

  it('never gives to one who may not pick things up here', () => {
    const ground = lying(drop('a', 'item.log', 1, 50, 50));
    expect(collectDrops(ground, [collector('guest', 50, 50, emptySlots(), false)], stackSize, NOW).pickups).toEqual([]);
  });

  it('takes what fits and leaves the rest; a full bag leaves it all on the ground; nothing is created or lost', () => {
    let nearlyFull: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'item.stone', qty: 99 }));
    nearlyFull[5] = { item: 'item.log', qty: 97 };
    const ground = lying(drop('a', 'item.log', 5, 50, 50));
    const partial = collectDrops(ground, [collector('zoe', 50, 50, nearlyFull)], stackSize, NOW);
    expect(partial.pickups).toEqual([{ drop: 'a', by: 'zoe', item: 'item.log', qty: 2, left: 3 }]);
    expect(partial.island.drops).toEqual([{ ...ground.drops[0], qty: 3 }]);
    const before = countItem(nearlyFull, 'item.log') + 5;
    const after = countItem(partial.slots.get('zoe') ?? [], 'item.log') + (partial.island.drops[0]?.qty ?? 0);
    expect(after).toBe(before);
    nearlyFull = addItem(partial.slots.get('zoe') ?? [], 'item.log', 0, 99).slots;
    const full = collectDrops(partial.island, [collector('zoe', 50, 50, nearlyFull)], stackSize, NOW);
    expect(full.pickups).toEqual([]);
    expect(full.island).toBe(partial.island);
    // Someone else with room nearby gets it instead.
    const helped = collectDrops(
      partial.island,
      [collector('zoe', 50, 50, nearlyFull), collector('lou', 50, 70)],
      stackSize,
      NOW,
    );
    expect(helped.pickups.map((p) => [p.by, p.qty])).toEqual([['lou', 3]]);
  });
});

describe('the island document with things on its ground', () => {
  it('refuses a thing in the water, of no quantity, or twice the same', () => {
    const bad: IslandDocument = {
      ...island,
      drops: [drop('a', 'item.log', 1, -20, 50), drop('b', 'item.log', 0, 50, 50), drop('b', 'item.log', 1, 50, 50)],
    };
    const problems = validateIslandDocument(bad, catalog.placement);
    expect(problems).toContain('drop a (item.log): not on land');
    expect(problems).toContain('drop b (item.log): invalid quantity');
    expect(problems).toContain('drop b (item.log): duplicate id');
  });

  it('migrates an island of version 4 to one with nothing on its ground', () => {
    const v4: Record<string, unknown> = { ...island, schemaVersion: 4 };
    delete v4['drops'];
    const { document, from } = migrateIslandDocument(v4);
    expect(from).toBe(4);
    expect(document.drops).toEqual([]);
  });
});
