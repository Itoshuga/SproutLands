// Placement rules of content definitions (@cozy/shared): footprint, whether it blocks, where it stands.
// Used to validate island documents and to build the collision map, by the server and the client alike.
import type { GameCatalog, PlacementCatalog, Stack } from '@cozy/shared';
import type { Content } from './validate.ts';

export function placementCatalog(content: Content): PlacementCatalog {
  return (def) => {
    const resource = content.resources.get(def);
    if (resource) return { footprint: resource.footprint, blocking: resource.blocking, on: resource.on };
    if (content.decor.has(def)) return { footprint: { width: 1, height: 1 }, blocking: false, on: 'water' };
    const station = content.stations.get(def);
    if (station) return { footprint: station.footprint, blocking: station.blocking, on: station.on };
    const object = content.objects.get(def);
    if (object) {
      const { footprint, blocking, on, storage, layer, house } = object;
      return {
        footprint,
        blocking,
        on,
        ...(storage === undefined ? {} : { storage }),
        ...(layer === 'floor' ? { layer } : {}),
        ...(house === undefined ? {} : { house }),
      };
    }
    // Crops stand on tilled grass and block nothing.
    return content.crops.has(def) ? { footprint: { width: 1, height: 1 }, blocking: false, on: 'grass' } : undefined;
  };
}

/** What the n-th extension of an island costs (n from 1): of each item, base + step × (n − 1), H-15. */
export function extensionCostOf(content: Content, nth: number): Stack[] {
  return content.extensionCost.items
    .map(({ item, base, step }) => ({ item, qty: base + step * Math.max(0, nth - 1) }))
    .filter((stack) => stack.qty > 0);
}

/** The Solins the n-th extension costs (n from 1), lot 6.5; 0 when the content asks none. */
export function extensionSolinsOf(content: Content, nth: number): number {
  const solins = content.extensionCost.solins;
  return solins ? solins.base + solins.step * Math.max(0, nth - 1) : 0;
}

/** What the game rules (@cozy/shared, rules/use.ts) need to know about the content. */
export function gameCatalog(content: Content): GameCatalog {
  const toolsByItem = new Map(
    [...content.tools.values()].map((t) => [t.item, { action: t.action, cooldownMs: t.cooldownMs }]),
  );
  const cropsBySeed = new Map([...content.crops.values()].map((c) => [c.seedItem, c.id]));
  // An item places its objects in the order of the content: the first is how it is placed unless turned.
  const objectsByItem = new Map<string, string[]>();
  for (const object of content.objects.values())
    objectsByItem.set(object.item, [...(objectsByItem.get(object.item) ?? []), object.id]);
  return {
    placement: placementCatalog(content),
    stackSize: (item) => content.items.get(item)?.stackSize,
    harvest: (def) => content.resources.get(def)?.harvest,
    tool: (item) => toolsByItem.get(item),
    crop: (def) => {
      const crop = content.crops.get(def);
      return (
        crop && {
          seedItem: crop.seedItem,
          produce: crop.produce,
          growthMs: crop.growthMs,
          stages: crop.stages.map((s) => s.fromProgress),
          needsWater: crop.needsWater,
        }
      );
    },
    cropOfSeed: (item) => cropsBySeed.get(item),
    waterLastsMs: content.farming.waterLastsMs,
    recipe: (id) => content.recipes.get(id),
    placeable: (item) => objectsByItem.get(item)?.[0],
    placeables: (item) => objectsByItem.get(item) ?? [],
    object: (def) => {
      const object = content.objects.get(def);
      return (
        object && {
          item: object.item,
          removedWith: object.removedWith,
          ...(object.storage === undefined ? {} : { storage: object.storage }),
          ...(object.limit === undefined ? {} : { limit: object.limit }),
        }
      );
    },
  };
}
