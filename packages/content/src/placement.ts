// Placement rules of content definitions (@cozy/shared): footprint, whether it blocks, where it stands.
// Used to validate island documents and to build the collision map, by the server and the client alike.
import type { PlacementCatalog } from '@cozy/shared';
import type { Content } from './validate.ts';

export function placementCatalog(content: Content): PlacementCatalog {
  return (def) => {
    const resource = content.resources.get(def);
    if (resource) return { footprint: resource.footprint, blocking: resource.blocking, on: resource.on };
    return content.decor.has(def) ? { footprint: { width: 1, height: 1 }, blocking: false, on: 'water' } : undefined;
  };
}
