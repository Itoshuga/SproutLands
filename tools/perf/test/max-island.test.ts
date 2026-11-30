import { describe, expect, it } from 'vitest';
import { fullInventory, MAX_ISLAND, maxIslandDocument } from '../src/max-island.ts';

describe('maxIslandDocument', () => {
  it('matches the hypothesis it claims to model', () => {
    const doc = maxIslandDocument();
    const objects = doc['objects'] as { inventory?: unknown[] }[];
    expect(Object.keys(doc['modules'] as object)).toHaveLength(MAX_ISLAND.modules);
    expect(doc['crops']).toHaveLength(MAX_ISLAND.crops);
    expect(objects).toHaveLength(MAX_ISLAND.objects);
    expect(objects.filter((o) => o.inventory?.length === MAX_ISLAND.stacksPerChest)).toHaveLength(MAX_ISLAND.chests);
    expect(doc['resources']).toHaveLength(MAX_ISLAND.resources);
    expect(Object.keys(fullInventory(1))).toHaveLength(MAX_ISLAND.inventorySlots);
  });

  it('is deterministic, and weighs about half a megabyte of JSON', () => {
    const json = JSON.stringify(maxIslandDocument(7));
    expect(JSON.stringify(maxIslandDocument(7))).toBe(json);
    expect(JSON.stringify(maxIslandDocument(8))).not.toBe(json);
    expect(json.length).toBeGreaterThan(300_000);
    expect(json.length).toBeLessThan(800_000);
  });
});
