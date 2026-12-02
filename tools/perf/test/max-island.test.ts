import { loadContent, placementCatalog } from '@cozy/content';
import {
  INVENTORY_SLOTS,
  IslandTerrain,
  MAX_GROUND_DROPS,
  RECENT_REQUESTS,
  validateIslandDocument,
} from '@cozy/shared';
import { describe, expect, it } from 'vitest';
import { fullInventory, MAX_ISLAND, maxIslandDocument, maxIslandV1, PERF_PLACEABLES } from '../src/max-island.ts';

describe('maxIslandDocument', () => {
  it('matches the hypothesis it claims to model', () => {
    const doc = maxIslandDocument();
    const objects = doc['objects'] as { inventory?: unknown[] }[];
    expect(Object.keys(doc['modules'] as object)).toHaveLength(MAX_ISLAND.modules);
    expect(doc['crops']).toHaveLength(MAX_ISLAND.crops);
    expect(objects).toHaveLength(MAX_ISLAND.objects);
    expect(objects.filter((o) => o.inventory?.length === MAX_ISLAND.stacksPerChest)).toHaveLength(MAX_ISLAND.chests);
    expect(doc['resources']).toHaveLength(MAX_ISLAND.resources);
    expect(doc['drops']).toHaveLength(MAX_ISLAND.drops);
    expect(fullInventory(1)['slots']).toHaveLength(INVENTORY_SLOTS);
    expect(fullInventory(1)['recent']).toHaveLength(RECENT_REQUESTS);
  });

  it('is deterministic, and weighs about half a megabyte of JSON', () => {
    const json = JSON.stringify(maxIslandDocument(7));
    expect(JSON.stringify(maxIslandDocument(7))).toBe(json);
    expect(JSON.stringify(maxIslandDocument(8))).not.toBe(json);
    expect(json.length).toBeGreaterThan(300_000);
    expect(json.length).toBeLessThan(800_000);
  });
});

describe('maxIslandV1', () => {
  const content = loadContent();
  const catalog = placementCatalog(content);
  const defs = [...content.resources.keys()];
  const crops = [...content.crops.keys()];

  it('is a valid island of the largest planned size, in the format the game serves', () => {
    const doc = maxIslandV1(catalog, defs, 3, crops, PERF_PLACEABLES);
    expect(validateIslandDocument(doc, catalog)).toEqual([]);
    expect(Object.keys(doc.modules)).toHaveLength(MAX_ISLAND.modules);
    expect([...new IslandTerrain(doc.modules).landTiles()]).toHaveLength(MAX_ISLAND.modules * 100);
    expect(doc.resources).toHaveLength(MAX_ISLAND.resources);
    expect(doc.decor.length).toBeGreaterThan(30);
    expect(doc.crops).toHaveLength(MAX_ISLAND.crops);
    expect(doc.soil.length).toBeGreaterThan(MAX_ISLAND.crops);
    expect(doc.objects).toHaveLength(MAX_ISLAND.objects);
    // Furnished (lot 4.8): one house, eight pieces inside it, and furniture about the island.
    const furniture = new Set<string>(PERF_PLACEABLES.furniture);
    expect(doc.objects.filter((o) => o.def === 'object.house')).toHaveLength(1);
    expect(doc.objects.filter((o) => o.id.startsWith('perf-h') && o.def !== 'object.house')).toHaveLength(8);
    expect(doc.objects.filter((o) => !o.id.startsWith('perf-h') && furniture.has(o.def)).length).toBe(41);
    // What lies on the ground (lot 4.9): as many things as an island holds one by one, half about the arrival.
    expect(doc.drops).toHaveLength(MAX_ISLAND.drops);
    expect(MAX_ISLAND.drops).toBe(MAX_GROUND_DROPS);
    const near = doc.drops.filter(
      (d) => Math.abs(d.x / 16 - doc.spawn.x) <= 24 && Math.abs(d.y / 16 - doc.spawn.y) <= 12,
    );
    expect(near.length).toBeGreaterThanOrEqual(MAX_ISLAND.drops / 2);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(maxIslandV1(catalog, defs, 5, crops))).toBe(
      JSON.stringify(maxIslandV1(catalog, defs, 5, crops)),
    );
  });
});
