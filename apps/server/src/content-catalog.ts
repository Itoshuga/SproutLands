// Placement rules of content definitions, for validating island documents (@cozy/shared).
import type { Content } from '@cozy/content';
import type { PlacementCatalog } from '@cozy/shared';

export function catalogOf(content: Content): PlacementCatalog {
  return (def) => {
    const resource = content.resources.get(def);
    if (resource) return { footprint: resource.footprint, blocking: resource.blocking, on: resource.on };
    return content.decor.has(def) ? { footprint: { width: 1, height: 1 }, blocking: false, on: 'water' } : undefined;
  };
}
