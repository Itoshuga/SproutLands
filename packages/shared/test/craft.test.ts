import { describe, expect, it } from 'vitest';
import {
  type CharacterDocument,
  collisionsOf,
  countItem,
  craft,
  type CraftRequest,
  createIslandDocument,
  emptySlots,
  type GameCatalog,
  INVENTORY_SLOTS,
  type IslandDocument,
  type ModuleTemplate,
  objectAt,
  parseCraftRequest,
  type PlacementRule,
  provideObjects,
  type RecipeRule,
  type Slot,
  useOnTile,
  validateIslandDocument,
} from '../src/index.ts';

const RULES: Record<string, PlacementRule> = {
  tree: { footprint: { width: 1, height: 1 }, blocking: true, on: 'grass' },
  flower: { footprint: { width: 1, height: 1 }, blocking: false, on: 'grass' },
  'station.workbench': { footprint: { width: 2, height: 1 }, blocking: true, on: 'ground' },
};
const RECIPES: Record<string, RecipeRule> = {
  'recipe.planks': {
    station: 'station.workbench',
    inputs: [{ item: 'item.log', qty: 1 }],
    outputs: [{ item: 'item.plank', qty: 2 }],
  },
  'recipe.chest': {
    station: 'station.workbench',
    inputs: [
      { item: 'item.plank', qty: 8 },
      { item: 'item.stone', qty: 1 },
    ],
    outputs: [{ item: 'item.chest', qty: 1 }],
  },
  'recipe.elsewhere': {
    station: 'station.anvil',
    inputs: [{ item: 'item.stone', qty: 1 }],
    outputs: [{ item: 'item.plank', qty: 1 }],
  },
  'recipe.learnt': {
    station: 'station.workbench',
    inputs: [{ item: 'item.log', qty: 1 }],
    outputs: [{ item: 'item.plank', qty: 4 }],
    unlock: { skill: 'skill.crafting', level: 3 },
  },
};
const catalog: GameCatalog = {
  placement: (def) => RULES[def],
  stackSize: (item) => ({ 'item.log': 99, 'item.plank': 99, 'item.stone': 99, 'item.chest': 10, 'item.hoe': 1 })[item],
  harvest: () => undefined,
  tool: (item) => (item === 'item.hoe' ? { action: 'till', cooldownMs: 400 } : undefined),
  crop: () => undefined,
  cropOfSeed: () => undefined,
  waterLastsMs: 60_000,
  recipe: (id) => RECIPES[id],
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
    { def: 'tree', x: 2, y: 2 },
    { def: 'flower', x: 6, y: 3 },
  ],
  decor: [],
  objects: [{ def: 'station.workbench', x: 3, y: 6 }],
};
let n = 0;
const island = createIslandDocument(TEMPLATE, '0.6.0', () => `t${++n}`);
const bench = island.objects[0];
const character = (...stacks: [number, Slot][]): CharacterDocument => {
  const slots = emptySlots();
  for (const [i, stack] of stacks) slots[i] = stack;
  return { v: 3, slots, recent: [], progress: { xp: {}, found: [] } };
};
// Standing on (4, 5), just above the workbench's right tile (4, 6).
const near = { x: (4 * 16 + 8) * 16, y: (5 * 16 + 14) * 16, facing: 'down' } as const;
const far = { x: (8 * 16 + 8) * 16, y: (2 * 16 + 14) * 16, facing: 'down' } as const;
const request = (recipe: string, station = bench?.id ?? ''): CraftRequest => ({ id: 'request-0001', station, recipe });
const make = (who: CharacterDocument, recipe: string, body = near, doc: IslandDocument = island) =>
  craft({ island: doc, character: who, body, catalog }, request(recipe));

describe('craft', () => {
  it('takes the inputs and gives the outputs at once', () => {
    const result = make(character([0, { item: 'item.log', qty: 3 }]), 'recipe.planks');
    expect(result).toMatchObject({
      outcome: 'crafted',
      gained: [{ item: 'item.plank', qty: 2 }],
      spent: [{ item: 'item.log', qty: 1 }],
    });
    expect(countItem(result.slots ?? [], 'item.log')).toBe(2);
    expect(countItem(result.slots ?? [], 'item.plank')).toBe(2);
  });

  it('refuses a recipe not unlocked yet, taking nothing, and makes it once unlocked (lot 5.4)', () => {
    const who = character([0, { item: 'item.log', qty: 1 }]);
    const base = { island, character: who, body: near, catalog };
    expect(craft(base, request('recipe.learnt'))).toEqual({ outcome: 'locked' });
    expect(craft({ ...base, unlocked: () => false }, request('recipe.learnt'))).toEqual({ outcome: 'locked' });
    expect(craft({ ...base, unlocked: () => true }, request('recipe.learnt'))).toMatchObject({ outcome: 'crafted' });
    // A recipe without a condition needs none.
    expect(craft(base, request('recipe.planks')).outcome).toBe('crafted');
  });

  it('makes one more of the first output with a skill bonus, only if it fits, never refusing for it (lot 5.3)', () => {
    const lucky = {
      island,
      character: character([0, { item: 'item.log', qty: 3 }]),
      body: near,
      catalog,
      bonus: () => 1,
    };
    const result = craft(lucky, request('recipe.planks'));
    expect(result).toMatchObject({ outcome: 'crafted', bonus: 1, gained: [{ item: 'item.plank', qty: 3 }] });
    expect(countItem(result.slots ?? [], 'item.plank')).toBe(3);
    // A bag with room for the two planks only: made, without the bonus.
    const tight = character(
      ...Array.from({ length: INVENTORY_SLOTS }, (_, i): [number, Slot] => [
        i,
        i === 0
          ? { item: 'item.log', qty: 2 }
          : i === 1
            ? { item: 'item.plank', qty: 97 }
            : { item: 'item.hoe', qty: 1 },
      ]),
    );
    const full = craft({ ...lucky, character: tight }, request('recipe.planks'));
    expect(full).toMatchObject({ outcome: 'crafted', gained: [{ item: 'item.plank', qty: 2 }] });
    expect(full.bonus).toBeUndefined();
  });

  it('changes nothing when an input is missing, the station is far, or the recipe is not made there', () => {
    const poor = character([0, { item: 'item.plank', qty: 7 }], [1, { item: 'item.stone', qty: 1 }]);
    expect(make(poor, 'recipe.chest')).toEqual({ outcome: 'missing-inputs' });
    const rich = character([0, { item: 'item.log', qty: 1 }]);
    expect(make(rich, 'recipe.planks', far)).toEqual({ outcome: 'out-of-reach' });
    expect(make(rich, 'recipe.unknown')).toEqual({ outcome: 'invalid' });
    expect(make(character([0, { item: 'item.stone', qty: 1 }]), 'recipe.elsewhere')).toEqual({ outcome: 'invalid' });
    expect(craft({ island, character: rich, body: near, catalog }, request('recipe.planks', 'nowhere'))).toEqual({
      outcome: 'invalid',
    });
  });

  it('counts the room the inputs free, and never crafts in part when the outputs do not fit', () => {
    // A full bag: the chest takes the 8 planks' slot, freed by the craft itself.
    const full: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'item.log', qty: 99 }));
    full[0] = { item: 'item.plank', qty: 8 };
    full[1] = { item: 'item.stone', qty: 1 };
    const fits = make({ v: 3, slots: full, recent: [], progress: { xp: {}, found: [] } }, 'recipe.chest');
    expect(fits.outcome).toBe('crafted');
    expect(countItem(fits.slots ?? [], 'item.chest')).toBe(1);
    // A log taken from a full stack frees no slot: two planks have nowhere to go, nothing changes.
    const tight: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'item.log', qty: 99 }));
    expect(make({ v: 3, slots: tight, recent: [], progress: { xp: {}, found: [] } }, 'recipe.planks')).toEqual({
      outcome: 'inventory-full',
    });
  });
});

describe('placed objects', () => {
  it('stand in the way, cannot be tilled, and are found by their tiles', () => {
    const map = collisionsOf(island, catalog);
    expect([map.isBlocked(3, 6), map.isBlocked(4, 6), map.isBlocked(5, 6)]).toEqual([true, true, false]);
    expect(objectAt(island, catalog, 4, 6)?.def).toBe('station.workbench');
    const farmer = character([0, { item: 'item.hoe', qty: 1 }]);
    const use = (x: number, y: number) =>
      useOnTile(
        { island, character: farmer, body: near, catalog, now: 1, random: () => 0, newId: () => 'c1' },
        { id: 'request-0002', x, y, slot: 0 },
      ).outcome;
    expect([use(4, 6), use(5, 6)]).toEqual(['nothing', 'tilled']);
  });

  it('are refused over a resource, even one that blocks nothing, and over the spawn', () => {
    const onFlower = { ...island, objects: [{ id: 'o1', def: 'station.workbench', x: 5, y: 3 }] };
    expect(validateIslandDocument(onFlower, catalog.placement)).toContain(
      'object o1 (station.workbench): over a resource at 6,3',
    );
    const onSpawn = { ...island, objects: [{ id: 'o1', def: 'station.workbench', x: 4, y: 5 }] };
    expect(validateIslandDocument(onSpawn, catalog.placement)).toContain(
      'spawn: occupied by a blocking resource or object',
    );
  });
});

describe('provideObjects', () => {
  const templates = new Map([[TEMPLATE.id, TEMPLATE]]);
  const ids = () => (def: string) => `${def}@island`;

  it("gives an island without its workbench the template's place, once", () => {
    const bare = { ...island, objects: [] };
    const { document, placed } = provideObjects(bare, templates, catalog.placement, ids());
    expect(placed).toEqual([{ id: 'station.workbench@island', def: 'station.workbench', x: 3, y: 6 }]);
    expect(validateIslandDocument(document, catalog.placement)).toEqual([]);
    expect(provideObjects(document, templates, catalog.placement, ids()).placed).toEqual([]); // already there
    expect(provideObjects(island, templates, catalog.placement, ids()).document).toBe(island);
  });

  it('takes the nearest free place, always the same, when its own is tilled', () => {
    const farmed = { ...island, objects: [], soil: [{ x: 4, y: 6 }] };
    const first = provideObjects(farmed, templates, catalog.placement, ids());
    expect(first.placed).toEqual([{ id: 'station.workbench@island', def: 'station.workbench', x: 2, y: 5 }]);
    expect(provideObjects(farmed, templates, catalog.placement, ids()).placed).toEqual(first.placed);
    expect(validateIslandDocument(first.document, catalog.placement)).toEqual([]);
  });
});

describe('parseCraftRequest', () => {
  it('accepts a well-formed request and nothing else', () => {
    const good = { id: 'request-0001', station: 'b0c95257-7e1d-4cea-b6ae-47150f9795d7', recipe: 'recipe.planks' };
    expect(parseCraftRequest(good)).toEqual(good);
    for (const bad of [
      null,
      'craft',
      { ...good, id: 'x' },
      { ...good, station: 'a'.repeat(65) },
      { ...good, recipe: 'recipe planks' },
      { id: good.id, station: good.station },
    ]) {
      expect(parseCraftRequest(bad)).toBeNull();
    }
  });
});
