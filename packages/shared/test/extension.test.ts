import { describe, expect, it } from 'vitest';
import {
  createIslandDocument,
  decodeLayer,
  extendIsland,
  type ExtensionTemplate,
  extensionRefusal,
  extensionSlots,
  type IslandDocument,
  IslandTerrain,
  type ModuleTemplate,
  type PlacementRule,
  templateFor,
  validateIslandDocument,
} from '../src/index.ts';

const RULES: Record<string, PlacementRule> = {
  tree: { footprint: { width: 1, height: 1 }, blocking: true, on: 'grass' },
  rock: { footprint: { width: 1, height: 1 }, blocking: true, on: 'ground' },
  lily: { footprint: { width: 1, height: 1 }, blocking: false, on: 'water' },
};
const catalog = (def: string): PlacementRule | undefined => RULES[def];

// The start: a sand ring around grass, the dock on the east shore (its pier and boat to the east).
const START: ModuleTemplate = {
  id: 'module.start',
  terrain: [
    'ssssssssss',
    'sggggggggs',
    'sggggggggs',
    'sggdddgggs',
    'sggdddgggs',
    'sggdddgggs',
    'sggggggggs',
    'sggggggggs',
    'sggggggggs',
    'ssssssssss',
  ],
  spawn: { x: 5, y: 8 },
  dock: { x: 9, y: 5, facing: 'east' },
  resources: [{ def: 'tree', x: 2, y: 2 }],
  decor: [
    { def: 'lily', x: 4, y: -2 }, // north of the island: covered by a northern extension
    { def: 'lily', x: -3, y: 4 }, // west, three tiles out: covered by a western extension
    { def: 'lily', x: 13, y: 1 }, // east: never covered (the east is the dock's)
  ],
  objects: [],
};

const MEADOW: ExtensionTemplate = {
  id: 'module.meadow',
  terrain: [
    'ssssssssss',
    'sggggggggs',
    'sggggggggs',
    'sggggggggs',
    'sggggggggs',
    'sggggggggs',
    'sggggggggs',
    'sggggggggs',
    'sggggggggs',
    'ssssssssss',
  ],
  resources: [{ def: 'tree', x: 4, y: 4 }],
  decor: [],
};

const POND: ExtensionTemplate = {
  id: 'module.pond',
  terrain: [
    'ssssssssss',
    'sggggggggs',
    'sggssssggs',
    'sgss~~ssgs',
    'sgs~~~~sgs',
    'sgs~~~~sgs',
    'sgss~~ssgs',
    'sggssssggs',
    'sggggggggs',
    'ssssssssss',
  ],
  resources: [{ def: 'rock', x: 1, y: 8 }],
  decor: [{ def: 'lily', x: 4, y: 4 }],
};

let counter = 0;
const newId = (): string => `id-${++counter}`;
const start = (): IslandDocument => createIslandDocument(START, '0.8.0', newId);
const tileLayer = (island: IslandDocument, layer: 'ground' | 'grass', x: number, y: number): boolean => {
  const mx = Math.floor(x / 10);
  const my = Math.floor(y / 10);
  const module = island.modules[`${mx},${my}`];
  return module ? (decodeLayer(module.terrain[layer])[(y - my * 10) * 10 + (x - mx * 10)] ?? false) : false;
};

describe('extension rules', () => {
  it('allow a module next to the island, within the radius, away from the dock', () => {
    const island = start();
    expect(extensionRefusal(island, 0, -1)).toBeUndefined();
    expect(extensionRefusal(island, -1, 0)).toBeUndefined();
    expect(extensionRefusal(island, 0, 1)).toBeUndefined();
    expect(extensionRefusal(island, 0, 0)).toBe('exists');
    expect(extensionRefusal(island, 1, 0)).toBe('covers-dock'); // the pier and the boat's water
    expect(extensionRefusal(island, 2, 2)).toBe('not-adjacent');
    expect(extensionRefusal(island, -1, -1)).toBe('not-adjacent'); // a corner is not a side
    expect(extensionSlots(island)).toEqual([
      { mx: 0, my: -1 },
      { mx: 0, my: 1 },
      { mx: -1, my: 0 },
    ]);
  });

  it('stop at the extension radius', () => {
    let island = start();
    for (let my = -1; my >= -3; my--) island = extendIsland(island, 0, my, MEADOW, newId);
    expect(extensionRefusal(island, 0, -4)).toBe('too-far');
    expect(() => extendIsland(island, 0, -4, MEADOW, newId)).toThrow(/too-far/);
  });

  it('choose the same template for the same island and place, and different ones elsewhere', () => {
    const templates = [POND, MEADOW];
    expect(templateFor(templates, 'island-a', 0, -1)).toBe(templateFor([MEADOW, POND], 'island-a', 0, -1));
    const chosen = new Set(Array.from({ length: 40 }, (_, i) => templateFor(templates, `island-${i}`, 0, -1).id));
    expect(chosen).toEqual(new Set(['module.meadow', 'module.pond']));
  });
});

describe('extendIsland', () => {
  it('adds the module and its things, takes the covered sea decor, and touches nothing else', () => {
    const island = start();
    const north = extendIsland(island, 0, -1, POND, newId);
    expect(Object.keys(north.modules).sort()).toEqual(['0,-1', '0,0']);
    expect(north.modules['0,-1']?.templateId).toBe('module.pond');
    // The template's rock and lily, placed in global tiles.
    expect(north.resources.slice(island.resources.length).map(({ def, x, y }) => ({ def, x, y }))).toEqual([
      { def: 'rock', x: 1, y: -2 },
    ]);
    expect(north.resources.slice(0, island.resources.length)).toEqual(island.resources);
    // The lily north of the island stood where the pond's sand now is: it went; the pond's own lily came.
    expect(north.decor.map(({ x, y }) => `${x},${y}`)).toEqual(['-3,4', '13,1', '4,-6']);
    expect(north.spawn).toEqual(island.spawn);
    expect(north.dock).toEqual(island.dock);
    expect(validateIslandDocument(north, catalog)).toEqual([]);
  });

  it('turns the sand strip of the old shore into grass between two meadows, never by the water', () => {
    const north = extendIsland(start(), 0, -1, MEADOW, newId);
    // The seam: row -1 (the meadow's south edge) and row 0 (the start's north edge).
    expect(tileLayer(north, 'grass', 4, -1)).toBe(true);
    expect(tileLayer(north, 'grass', 4, 0)).toBe(true);
    // Up to the last tile that has land all around it; the corners, by the water, stay sand.
    expect(tileLayer(north, 'grass', 1, 0)).toBe(true);
    expect(tileLayer(north, 'grass', 0, 0)).toBe(false);
    expect(tileLayer(north, 'grass', 0, -1)).toBe(false);
    expect(tileLayer(north, 'grass', 9, -1)).toBe(false);
    expect(validateIslandDocument(north, catalog)).toEqual([]);
    // The land of the start module is unchanged: only its grass layer grew.
    const before = new IslandTerrain(start().modules);
    const after = new IslandTerrain(north.modules);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) expect(after.isLand(x, y)).toBe(before.isLand(x, y));
  });

  it('joins a module to two neighbours at once, and keeps the island valid at every step', () => {
    let island = start();
    for (const [mx, my, template] of [
      [0, -1, MEADOW],
      [-1, 0, POND],
      [-1, -1, MEADOW],
      [0, 1, POND],
      [-1, 1, MEADOW],
    ] as const) {
      island = extendIsland(island, mx, my, template, newId);
      expect(validateIslandDocument(island, catalog)).toEqual([]);
    }
    expect(Object.keys(island.modules)).toHaveLength(6);
  });
});
