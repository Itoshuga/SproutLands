// Houses on the island (lot 4.6): which house a tile is in, what stands inside one, and how many of a kind
// an island may hold (one house). A house stands in place: walking through its door is walking inside, the
// same island, the same room; "inside" is where a character stands, not a separate place.
import type { IslandDocument, ObjectThing } from '../island/document.ts';
import { footprintRect, footprintTiles, houseDoor, houseInterior, inRect } from '../island/footprint.ts';
import type { GameCatalog } from './use.ts';

/** The house whose interior, or doorway, holds a tile: a character standing there is inside it. */
export function houseAround(
  island: IslandDocument,
  catalog: GameCatalog,
  x: number,
  y: number,
): ObjectThing | undefined {
  return island.objects.find((thing) => {
    const rule = catalog.placement(thing.def);
    const interior = rule && houseInterior(thing, rule);
    if (!rule || !interior) return false;
    const door = houseDoor(thing, rule);
    return inRect(interior, x, y) || (door?.x === x && door.y === y);
  });
}

/** The house whose footprint, walls or interior, covers a tile (nothing is tilled or grown there). */
export function houseCovering(
  island: IslandDocument,
  catalog: GameCatalog,
  x: number,
  y: number,
): ObjectThing | undefined {
  return island.objects.find((thing) => {
    const rule = catalog.placement(thing.def);
    return rule?.house !== undefined && inRect(footprintRect(thing, rule), x, y);
  });
}

/** The objects standing or lying in a house's interior (its furniture): wholly inside it. */
export function objectsInside(island: IslandDocument, catalog: GameCatalog, house: ObjectThing): ObjectThing[] {
  const rule = catalog.placement(house.def);
  const interior = rule && houseInterior(house, rule);
  if (!interior) return [];
  return island.objects.filter((thing) => {
    const other = thing.id === house.id ? undefined : catalog.placement(thing.def);
    return other !== undefined && footprintTiles(thing, other).every((t) => inRect(interior, t.x, t.y));
  });
}

/** Whether an island already holds as many objects of an item as it may (one house). */
export function limitReached(island: IslandDocument, catalog: GameCatalog, def: string): boolean {
  const rule = catalog.object(def);
  if (rule?.limit === undefined) return false;
  const count = island.objects.filter((o) => catalog.object(o.def)?.item === rule.item).length;
  return count >= rule.limit;
}
