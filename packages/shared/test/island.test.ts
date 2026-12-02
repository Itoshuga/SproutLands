import { describe, expect, it } from 'vitest';
import {
  createIslandDocument,
  decodeLayer,
  encodeLayer,
  encodeTemplateTerrain,
  type IslandDocument,
  IslandTerrain,
  type ModuleTemplate,
  NEIGHBOUR,
  parseModuleKey,
  planTerrain,
  type PlacementRule,
  TERRAIN_LAYERS,
  validateIslandDocument,
} from '../src/index.ts';

const RULES: Record<string, PlacementRule> = {
  tree: { footprint: { width: 1, height: 1 }, blocking: true, on: 'grass' },
  'big-rock': { footprint: { width: 2, height: 1 }, blocking: true, on: 'ground' },
  flower: { footprint: { width: 1, height: 1 }, blocking: false, on: 'grass' },
  lily: { footprint: { width: 1, height: 1 }, blocking: false, on: 'water' },
};
const catalog = (def: string): PlacementRule | undefined => RULES[def];

// Sand ring, grass inside with a one-tile margin, dark grass inside the grass with a margin.
const START: ModuleTemplate = {
  id: 'module.test',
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
  resources: [
    { def: 'tree', x: 2, y: 2 },
    { def: 'big-rock', x: 6, y: 7 },
    { def: 'flower', x: 7, y: 2 },
  ],
  decor: [{ def: 'lily', x: 11, y: 1 }],
  objects: [],
};

let counter = 0;
const island = (template: ModuleTemplate = START): IslandDocument =>
  createIslandDocument(template, '0.2.0', () => `id-${++counter}`);
const withTerrain = (rows: string[]): IslandDocument => island({ ...START, terrain: rows, resources: [], decor: [] });

describe('terrain encoding', () => {
  it('round-trips any 100-cell layer in 18 base64url characters', () => {
    for (let seed = 1; seed < 20; seed++) {
      const cells = Array.from({ length: 100 }, (_, i) => (i * seed * 7919) % 13 < 5);
      const text = encodeLayer(cells);
      expect(text).toMatch(/^[A-Za-z0-9_-]{18}$/);
      expect(decodeLayer(text)).toEqual(cells);
    }
  });

  it('rejects wrong lengths, foreign characters and non-canonical padding', () => {
    const full = encodeLayer(Array.from({ length: 100 }, () => true));
    expect(() => decodeLayer(full.slice(1))).toThrow(/invalid/);
    expect(() => decodeLayer(`${full.slice(0, 17)}=`)).toThrow(/invalid/);
    expect(() => decodeLayer(`${full.slice(0, 17)}_`)).toThrow(/non-canonical/); // bits beyond cell 99
    expect(() => encodeLayer([true])).toThrow(/100 cells/);
  });

  it('reads module keys and looks tiles up across modules, negative ones included', () => {
    expect(parseModuleKey('-1,2')).toEqual({ mx: -1, my: 2 });
    expect(parseModuleKey('1;2')).toBeNull();
    const terrain = encodeTemplateTerrain(START);
    const map = new IslandTerrain({ '0,0': { terrain }, '-1,0': { terrain } });
    expect([map.isLand(-10, 0), map.isLand(-1, 9), map.isLand(-11, 0)]).toEqual([true, true, false]);
    expect([map.has('darkGrass', 4, 4), map.has('darkGrass', -6, 4), map.has('grass', 0, 0)]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('agrees with the layers tile by tile, in every quarter, and lists each tile once', () => {
    const terrain = encodeTemplateTerrain(START);
    const keys = ['0,0', '-1,0', '0,-1', '-1,-1', '3,-3', '-3,3'];
    const map = new IslandTerrain(Object.fromEntries(keys.map((key) => [key, { terrain }])));
    const ground = decodeLayer(terrain.ground);
    const grass = decodeLayer(terrain.grass);
    for (const key of keys) {
      const { mx, my } = parseModuleKey(key) ?? { mx: 0, my: 0 };
      for (let i = 0; i < 100; i++) {
        const [x, y] = [mx * 10 + (i % 10), my * 10 + Math.floor(i / 10)];
        expect([map.isLand(x, y), map.has('grass', x, y)]).toEqual([ground[i], grass[i]]);
      }
    }
    expect(map.isLand(2 * 10, 0)).toBe(false); // no module there
    const land = [...map.landTiles()].map((t) => `${t.x},${t.y}`);
    expect(new Set(land).size).toBe(land.length);
    expect(land).toHaveLength(keys.length * ground.filter(Boolean).length);
  });

  it('reuses the modules of a previous terrain that did not change, and reads the ones that did', () => {
    const terrain = encodeTemplateTerrain(START);
    const before = new IslandTerrain({ '0,0': { terrain } });
    const bare = { ...terrain, grass: encodeLayer(Array.from({ length: 100 }, () => false)) };
    const after = new IslandTerrain({ '0,0': { terrain: bare }, '0,1': { terrain } }, before);
    expect([before.has('grass', 4, 4), after.has('grass', 4, 4), after.has('grass', 4, 14)]).toEqual([
      true,
      false,
      true,
    ]);
    const again = new IslandTerrain({ '0,0': { terrain }, '0,1': { terrain } }, after);
    expect(again.has('grass', 4, 4)).toBe(true);
  });
});

describe('validateIslandDocument', () => {
  it('accepts a coherent island', () => {
    expect(validateIslandDocument(island(), catalog)).toEqual([]);
  });

  it('refuses grass on the shoreline and dark grass touching sand', () => {
    const rows = [...START.terrain];
    rows[0] = 'sgssssssss'; // grass on the shore row: its northern neighbours are water
    rows[1] = 'sggggggggs';
    const problems = validateIslandDocument(withTerrain(rows), catalog);
    expect(problems.some((p) => p.startsWith('tile 1,0: grass must have ground on all 8 sides'))).toBe(true);
    const dark = [...START.terrain];
    dark[1] = 'sdggggggggs'.slice(0, 10);
    expect(
      validateIslandDocument(withTerrain(dark), catalog).some((p) => p.includes('darkGrass must have grass')),
    ).toBe(true);
  });

  it('refuses a layer outside its parent, split land and stray modules', () => {
    const doc = island();
    const lonely = Array.from({ length: 100 }, (_, i) => i === 11); // grass on one inner tile
    const stray = Array.from({ length: 100 }, (_, i) => i === 12); // dark grass next to it, not on it
    const broken: IslandDocument = {
      ...doc,
      modules: {
        '0,0': {
          templateId: 't',
          terrain: { ...doc.modules['0,0']!.terrain, grass: encodeLayer(lonely), darkGrass: encodeLayer(stray) },
        },
      },
    };
    expect(validateIslandDocument({ ...broken, resources: [], decor: [] }, catalog)).toContain(
      'tile 2,1: darkGrass outside grass',
    );

    const split = withTerrain([
      's~ssssssss',
      '~~~~~~~~~~',
      ...START.terrain.slice(2).map((r) => r.replace(/[gd]/g, 's')),
    ]);
    expect(validateIslandDocument({ ...split, dock: { x: 9, y: 5, facing: 'east' } }, catalog)).toContain(
      'the land is split into 3 pieces',
    );
    const far = { ...doc, modules: { ...doc.modules, '2,0': doc.modules['0,0']!, '0,4': doc.modules['0,0']! } };
    const problems = validateIslandDocument(far, catalog);
    expect(problems).toContain('module 2,0: not connected to the island');
    expect(problems).toContain('module 0,4: beyond the extension radius 3');
  });

  it('checks the dock, the spawn, footprints and decor', () => {
    const doc = island();
    const bad: IslandDocument = {
      ...doc,
      dock: { x: 5, y: 5, facing: 'west' },
      spawn: { x: 2, y: 2 },
      resources: [
        ...doc.resources,
        { id: 'x1', def: 'big-rock', x: 5, y: 7 },
        { id: 'x2', def: 'tree', x: 0, y: 0 },
        { id: 'x3', def: 'mystery', x: 4, y: 4 },
      ],
      decor: [
        { id: 'd1', def: 'lily', x: 3, y: 3 },
        { id: 'd2', def: 'lily', x: 20, y: 20 },
        { id: 'd2', def: 'flower', x: -1, y: -1 },
      ],
    };
    const problems = validateIslandDocument(bad, catalog).join('\n');
    expect(problems).toContain('dock: tile 1 towards west must be water');
    expect(problems).toContain('spawn: occupied by a blocking resource or object');
    expect(problems).toMatch(/resource x1 \(big-rock\): overlaps id-\d+ at 6,7/);
    expect(problems).toContain('resource x2 (tree): tile 0,0 is not grass');
    expect(problems).toContain('resource x3 (mystery): unknown definition');
    expect(problems).toContain('decor d1 (lily): tile 3,3 is land');
    expect(problems).toContain('decor d2 (lily): tile 20,20 is farther than 4 tiles from the land');
    expect(problems).toContain('decor d2 (flower): duplicate id');
  });
});

describe('planTerrain', () => {
  // A fake tileset: frame name = layer + mask; the full tile (255) has two variants.
  const table = (layer: string) =>
    new Proxy<Record<string, string[]>>(
      {},
      {
        get: (_, mask: string) =>
          mask === '255' ? [`${layer}:255`, `${layer}:255a`, `${layer}:255b`] : [`${layer}:${mask}`],
      },
    );
  const tables = Object.fromEntries(TERRAIN_LAYERS.map((l) => [l, table(l)])) as never;

  it('joins shores across modules and draws every layer bottom to top', () => {
    const terrain = encodeTemplateTerrain(START);
    const plan = planTerrain(new IslandTerrain({ '0,0': { terrain }, '1,0': { terrain } }), tables);
    const at = (layer: string, x: number, y: number) =>
      plan.find((t) => t.layer === layer && t.x === x && t.y === y)?.frame;
    const edge = Number.parseInt(at('ground', 9, 5)?.split(':')[1] ?? '', 10); // '255a' is a variant of 255
    expect(edge & NEIGHBOUR.east).toBe(NEIGHBOUR.east); // the neighbouring module continues the land
    expect(at('ground', 0, 0)).toBe(`ground:${NEIGHBOUR.east | NEIGHBOUR.southEast | NEIGHBOUR.south}`);
    expect(plan.map((t) => t.layer).indexOf('grass')).toBeGreaterThan(plan.map((t) => t.layer).lastIndexOf('ground'));
  });

  it('chooses decorative variants deterministically, for a minority of full tiles', () => {
    const terrain = new IslandTerrain({
      '0,0': { terrain: encodeTemplateTerrain({ ...START, terrain: Array(10).fill('ssssssssss') }) },
    });
    const first = planTerrain(terrain, tables);
    expect(planTerrain(terrain, tables)).toEqual(first);
    const full = first.filter((t) => t.frame.startsWith('ground:255'));
    const variants = full.filter((t) => t.frame !== 'ground:255').length;
    expect(variants).toBeGreaterThan(0);
    expect(variants / full.length).toBeLessThan(0.4);
  });
});
