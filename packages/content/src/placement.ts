// Placement rules of content definitions (@cozy/shared): footprint, whether it blocks, where it stands.
// Used to validate island documents and to build the collision map, by the server and the client alike.
import type { GameCatalog, PlacementCatalog } from '@cozy/shared';
import type { Content } from './validate.ts';

export function placementCatalog(content: Content): PlacementCatalog {
  return (def) => {
    const resource = content.resources.get(def);
    if (resource) return { footprint: resource.footprint, blocking: resource.blocking, on: resource.on };
    return content.decor.has(def) ? { footprint: { width: 1, height: 1 }, blocking: false, on: 'water' } : undefined;
  };
}

/** What the game rules (@cozy/shared, rules/use.ts) need to know about the content. */
export function gameCatalog(content: Content): GameCatalog {
  const toolsByItem = new Map(
    [...content.tools.values()].map((t) => [t.item, { action: t.action, cooldownMs: t.cooldownMs }]),
  );
  return {
    placement: placementCatalog(content),
    stackSize: (item) => content.items.get(item)?.stackSize,
    harvest: (def) => content.resources.get(def)?.harvest,
    tool: (item) => toolsByItem.get(item),
  };
}
