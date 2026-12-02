// Build mode (phase 4, lot 4.4): placing an object from anywhere in the bag, moving a placed object, and
// taking one back into the bag without a tool. A move is one gesture for the server: the object is lifted
// and set down by the same request, so it is never lost on the way nor found twice; it keeps its identity
// and what it holds (a chest moves with its contents). The request names where the object was when the
// player lifted it: if someone moved or took it meanwhile, the move is refused rather than applied to an
// object the player no longer sees there. An object that can be turned (a chair facing right or left, lot
// 4.5) is placed or moved facing the way the request names, one of the ways its item places it; turning it
// where it stands is a move to the same place. A house (lot 4.6) moves with its furniture, which keeps its
// place inside; it is taken back only empty, and an island holds one. Pure, like the other rules: the server
// applies it with its own position of the character.
import { feetTile, type Body } from '../movement.ts';
import type { IslandDocument, ObjectThing } from '../island/document.ts';
import { structureTiles } from '../island/footprint.ts';
import { type CharacterDocument, countItem, removeItem, type Slot, type Stack } from '../inventory.ts';
import { limitReached, objectsInside } from './house.ts';
import { canPlace, type GameCatalog, newObject, takeBack } from './use.ts';

/**
 * How far from their feet a player builds, in tiles on each axis (hypothesis H-18, to settle in playtests):
 * the pointer reaches that far in build mode; the keyboard acts on the faced tile, as everywhere else.
 */
export const BUILD_REACH = 6;

export type BuildRequest =
  | {
      readonly id: string;
      readonly kind: 'place';
      readonly item: string;
      readonly x: number;
      readonly y: number;
      /** Which way it faces: one of the objects the item places (its first when absent). */
      readonly def?: string;
    }
  | {
      readonly id: string;
      readonly kind: 'move';
      readonly object: string;
      /** Where the object stood when the player lifted it. */
      readonly from: { readonly x: number; readonly y: number };
      readonly x: number;
      readonly y: number;
      /** Turned on the way: another object its item places (unchanged when absent). */
      readonly def?: string;
    }
  | { readonly id: string; readonly kind: 'take'; readonly object: string };

export type BuildOutcome =
  | 'placed'
  | 'moved'
  | 'removed'
  | 'occupied' // no room for it there
  | 'limit' // the island holds as many as it may (one house)
  | 'gone' // the object is no longer where the player lifted it (moved or taken by someone else)
  | 'not-removable' // a station: it moves, it is not taken back
  | 'not-empty' // a chest is emptied, a house cleared of its furniture, before it is taken back
  | 'missing-item'
  | 'inventory-full'
  | 'out-of-reach'
  | 'invalid';

export interface BuildContext {
  readonly island: IslandDocument;
  readonly character: CharacterDocument;
  /** Where the server knows the character stands. */
  readonly body: Body;
  readonly catalog: GameCatalog;
  readonly newId: () => string;
  /** Whether a character stands on a tile (a blocking object is never set down on one). */
  readonly occupied?: (x: number, y: number) => boolean;
}

export interface BuildResult {
  readonly outcome: BuildOutcome;
  readonly island?: IslandDocument;
  readonly slots?: readonly Slot[];
  /** The object placed, moved or taken back. */
  readonly target?: string;
  readonly gained?: readonly Stack[];
  readonly spent?: readonly Stack[];
}

/** Whether a tile is within the build reach of a character. */
export function withinBuildReach(body: Pick<Body, 'x' | 'y'>, tile: { x: number; y: number }): boolean {
  const feet = feetTile(body);
  return Math.abs(tile.x - feet.x) <= BUILD_REACH && Math.abs(tile.y - feet.y) <= BUILD_REACH;
}

export function build(context: BuildContext, request: BuildRequest): BuildResult {
  switch (request.kind) {
    case 'place':
      return placeFromBag(context, request.item, request.x, request.y, request.def);
    case 'move':
      return move(context, request.object, request.from, request.x, request.y, request.def);
    case 'take':
      return take(context, request.object);
  }
}

function placeFromBag(context: BuildContext, item: string, x: number, y: number, facing?: string): BuildResult {
  const { island, character, catalog } = context;
  const def = facing ?? catalog.placeable(item);
  if (!def || !catalog.placeables(item).includes(def)) return { outcome: 'invalid' };
  if (countItem(character.slots, item) < 1) return { outcome: 'missing-item' };
  if (!withinBuildReach(context.body, { x, y })) return { outcome: 'out-of-reach' };
  if (limitReached(island, catalog, def)) return { outcome: 'limit' };
  if (!canPlace(island, catalog, def, x, y, context.occupied)) return { outcome: 'occupied' };
  const slots = removeItem(character.slots, item, 1);
  if (!slots) return { outcome: 'missing-item' };
  const placed = newObject(catalog, def, x, y, context.newId());
  return {
    outcome: 'placed',
    target: placed.id,
    slots,
    spent: [{ item, qty: 1 }],
    island: { ...island, objects: [...island.objects, placed] },
  };
}

function move(
  context: BuildContext,
  id: string,
  from: { x: number; y: number },
  x: number,
  y: number,
  facing?: string,
): BuildResult {
  const { island, catalog } = context;
  const thing = island.objects.find((o) => o.id === id);
  if (!thing || thing.x !== from.x || thing.y !== from.y) return { outcome: 'gone', target: id };
  // Turned: to another way its item places it (a station, placed by no item, does not turn).
  const item = catalog.object(thing.def)?.item;
  const def = facing ?? thing.def;
  if (def !== thing.def && (!item || !catalog.placeables(item).includes(def)))
    return { outcome: 'invalid', target: id };
  if (!withinBuildReach(context.body, { x, y })) return { outcome: 'out-of-reach', target: id };
  if (x === thing.x && y === thing.y && def === thing.def) return { outcome: 'moved', target: id }; // set down where it was
  // Its own tiles do not stand in its way (a workbench shifted by one tile, a chair turned where it stands),
  // nor, for a house, its furniture, which moves with it and keeps its place inside.
  const inside = new Set(objectsInside(island, catalog, thing).map((o) => o.id));
  const without = { ...island, objects: island.objects.filter((o) => o.id !== id && !inside.has(o.id)) };
  if (!canPlace(without, catalog, def, x, y, context.occupied)) return { outcome: 'occupied', target: id };
  const [dx, dy] = [x - thing.x, y - thing.y];
  const moved = (o: ObjectThing): ObjectThing =>
    o.id === id ? { ...thing, def, x, y } : inside.has(o.id) ? { ...o, x: o.x + dx, y: o.y + dy } : o;
  return { outcome: 'moved', target: id, island: { ...island, objects: island.objects.map(moved) } };
}

function take(context: BuildContext, id: string): BuildResult {
  const { island, character, catalog } = context;
  const thing = island.objects.find((o) => o.id === id);
  if (!thing) return { outcome: 'gone', target: id };
  const rule = catalog.object(thing.def);
  if (!rule) return { outcome: 'not-removable', target: id };
  const placement = catalog.placement(thing.def);
  if (!placement || !structureTiles(thing, placement).some((t) => withinBuildReach(context.body, t)))
    return { outcome: 'out-of-reach', target: id };
  // A house is cleared of its furniture first: nothing in it is ever lost with it.
  if (objectsInside(island, catalog, thing).length > 0) return { outcome: 'not-empty', target: id };
  return { ...takeBack(island, character.slots, catalog, thing, rule), target: id };
}
