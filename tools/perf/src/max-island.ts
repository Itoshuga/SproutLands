// Island of the largest planned size, used as the load of the server budgets (checkpoint, wake).
// Hypothesis H-09 (decision log): extension radius R = 3, i.e. 7 × 7 = 49 modules of 10 × 10 tiles, and a
// heavily built island. The figures are deliberately pessimistic; revisit them when phase 4 sets R.
// The document follows the shape of data-model §3. Deterministic: the same seed gives the same document.

export const MAX_ISLAND = {
  radius: 3,
  modules: 49,
  terrainLayers: ['ground', 'grass', 'darkGrass', 'tilled', 'path'],
  crops: 1_500, // about 30 % of the 4,900 tiles
  objects: 600,
  chests: 40,
  stacksPerChest: 30,
  resources: 300,
  characters: 8,
  inventorySlots: 36,
} as const;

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

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const id = (next: () => number): string =>
  Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(next() * 16)]).join('');

export function maxIslandDocument(seed = 1): Record<string, unknown> {
  const next = random(seed);
  const pick = <T>(values: readonly T[]): T => values[Math.floor(next() * values.length)] as T;
  const tile = (): { x: number; y: number } => ({ x: Math.floor(next() * 70) - 30, y: Math.floor(next() * 70) - 30 });
  const modules: Record<string, unknown> = {};
  for (let my = -MAX_ISLAND.radius; my <= MAX_ISLAND.radius; my++) {
    for (let mx = -MAX_ISLAND.radius; mx <= MAX_ISLAND.radius; mx++) {
      // 100 cells of one byte each, base64-encoded: the worst case of the planned RLE encoding (no run).
      const layer = (): string => Array.from({ length: 136 }, () => pick([...BASE64])).join('');
      modules[`${mx},${my}`] = {
        templateId: `module.template.${Math.floor(next() * 12)}`,
        terrain: Object.fromEntries(MAX_ISLAND.terrainLayers.map((name) => [name, layer()])),
      };
    }
  }
  const items = ['item.wood', 'item.stone', 'item.carrot', 'item.wheat', 'item.pumpkin', 'item.fiber', 'item.coal'];
  const objects = Array.from({ length: MAX_ISLAND.objects }, (_, i) => {
    const isChest = i < MAX_ISLAND.chests;
    return {
      id: id(next),
      def: isChest
        ? 'storage.chest.oak'
        : pick(['deco.fence', 'deco.lamp', 'deco.bench', 'station.workbench', 'deco.flowerpot']),
      ...tile(),
      placedBy: id(next),
      ownership: { kind: isChest ? 'shared' : 'island' },
      ...(isChest
        ? {
            inventory: Array.from({ length: MAX_ISLAND.stacksPerChest }, () => ({
              item: pick(items),
              qty: 1 + Math.floor(next() * 99),
            })),
          }
        : {}),
    };
  });
  const crops = Array.from({ length: MAX_ISLAND.crops }, () => ({
    ...tile(),
    def: pick(['crop.carrot', 'crop.cauliflower', 'crop.wheat', 'crop.pumpkin']),
    plantedBy: id(next),
    progressMs: Math.floor(next() * 3_600_000),
    progressUpdatedAt: '2026-11-30T10:00:00.000Z',
    wateredUntil: '2026-11-30T14:00:00.000Z',
  }));
  const resources = Array.from({ length: MAX_ISLAND.resources }, () => ({
    ...tile(),
    def: pick(['resource.tree.oak', 'resource.rock', 'resource.bush']),
    hp: 1 + Math.floor(next() * 3),
    respawnAt: null,
  }));
  return {
    schemaVersion: 1,
    contentVersion: '0.1.0',
    spawn: { x: 4, y: 6 },
    dock: { x: 9, y: 5, facing: 'east' },
    modules,
    objects,
    crops,
    resources,
  };
}

/** A full inventory: every slot holds a stack. */
export function fullInventory(seed: number): Record<string, number> {
  const next = random(seed);
  return Object.fromEntries(
    Array.from({ length: MAX_ISLAND.inventorySlots }, (_, i) => [`item.slot${i}`, 1 + Math.floor(next() * 99)]),
  );
}
