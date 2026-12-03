// "Use" (lot 3.1): the one action of the hands and tools. The player uses the selected toolbar slot on a
// tile; what happens depends on what lies there and on what is held. Pure: the server applies it with its
// own position of the character, its clock and its random source (authority); the client can ask the same
// questions to show what an action would do. On a resource: picking by hand, hitting with the right tool.
// On the ground (lot 3.4): tilling grass with the hoe, sowing on tilled soil, watering it, harvesting.
// What the hand picks goes straight to the bag; what a tool knocks out falls to the ground (lot 4.9,
// rules/drops.ts), even when the bag is full. A fruit tree's fruit falls at any hit of its tool (lot 4.10).
import { type Body, type CollisionMap, createCollisionMap, SUBPIXELS, withinReach } from '../movement.ts';
import {
  type CropThing,
  footprintTiles,
  type GroundDrop,
  type IslandDocument,
  isPresent,
  type ObjectThing,
  type PlacementCatalog,
  type ResourceThing,
  type SoilTile,
} from '../island/document.ts';
import {
  besideHouse,
  blockingTiles,
  houseDoorstep,
  houseEntrance,
  structureTiles,
  type TilePoint,
} from '../island/footprint.ts';
import { IslandTerrain, TILE } from '../island/terrain.ts';
import {
  type DropOrigin,
  type DropSpring,
  layDrops,
  popOrigin,
  scatterDrops,
  shakeFruit,
  TREE_FALL_MS,
} from './drops.ts';
import { objectAt, type RecipeRule } from './craft.ts';
import { houseCovering, limitReached } from './house.ts';
import { cropProgress, type CropRule, isRipe, settleCrop } from './farming.ts';
import {
  addItem,
  type CharacterDocument,
  HOTBAR_SLOTS,
  roomFor,
  type Slot,
  type Stack,
  type StackSize,
} from '../inventory.ts';

export interface HarvestRule {
  /** The bare hand (picking), or the tool it takes. */
  readonly tool: 'hand' | 'axe' | 'pickaxe';
  /** Hits before it gives its drops. */
  readonly hits: number;
  readonly drops: readonly { readonly item: string; readonly min: number; readonly max: number }[];
  /** Server time before it grows back; none: gone for good once taken. */
  readonly regrowMs?: number | undefined;
  /** What stays while it grows back (a stump), and whether it blocks the way. */
  readonly remains?: { readonly sprite: string; readonly blocking: boolean } | undefined;
  /** How a felled tree falls (an animation, lot 4.9): its wood then lies along its trunk. */
  readonly fall?: string | undefined;
  /**
   * The fruit a tree bears (lot 4.10): any hit of its tool shakes it off, one of `item` per fruit hanging at
   * `at` (from the tree's base, source pixels), and it bears again `regrowMs` later.
   */
  readonly fruit?:
    | {
        readonly item: string;
        readonly at: readonly { readonly x: number; readonly y: number }[];
        readonly regrowMs: number;
      }
    | undefined;
}

/** Whether a tree bears its fruit now: it stands, and its fruit was never shaken off or has grown back. */
export function bearsFruit(thing: ResourceThing, rule: HarvestRule | undefined, now: number): boolean {
  return rule?.fruit !== undefined && isPresent(thing) && (thing.fruitAt === undefined || thing.fruitAt <= now);
}

/** What the character did, for everyone to see (animation); the state carries its index + 1 (0: nothing). */
export const CHARACTER_ACTIONS = ['pick', 'chop', 'mine', 'till', 'water'] as const;
export type CharacterAction = (typeof CHARACTER_ACTIONS)[number];

export interface ToolRule {
  readonly action: 'till' | 'water' | 'chop' | 'mine';
  readonly cooldownMs: number;
}

/** What the rules need to know about the content (implemented by @cozy/content). */
export interface GameCatalog {
  readonly placement: PlacementCatalog;
  readonly stackSize: StackSize;
  harvest(def: string): HarvestRule | undefined;
  tool(item: string): ToolRule | undefined;
  crop(def: string): CropRule | undefined;
  /** The crop a seed grows into. */
  cropOfSeed(item: string): string | undefined;
  /** How long a watering keeps the soil wet (server time). */
  readonly waterLastsMs: number;
  recipe(id: string): RecipeRule | undefined;
  /** The object an item places, if it places one (its first way of standing). */
  placeable(item: string): string | undefined;
  /**
   * Every object an item places, first the one `placeable` gives: the ways it can be turned (a chair facing
   * right or left, lot 4.5). Empty when it places none.
   */
  placeables(item: string): readonly string[];
  object(def: string): ObjectRule | undefined;
}

/** The tool action each harvesting tool stands for. */
const TOOL_ACTION: Readonly<Record<'axe' | 'pickaxe', ToolRule['action']>> = { axe: 'chop', pickaxe: 'mine' };

export type UseOutcome =
  | 'gathered' // the resource (or a ripe crop) gave its drops
  | 'tilled'
  | 'planted'
  | 'watered'
  | 'placed' // an object placed from the held item
  | 'removed' // a placed object taken back with its tool
  | 'occupied' // no room to place it there
  | 'limit' // the island holds as many as it may (one house)
  | 'not-empty' // a chest is emptied before it is taken back
  | 'hit' // a hit landed; more are needed
  | 'nothing' // nothing to do there with this
  | 'wrong-tool'
  | 'inventory-full'
  | 'out-of-reach'
  | 'invalid';

export interface UseRequest {
  /** Unique per request: a request sent again is recognised by it. */
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** Toolbar slot selected (0 to 7). */
  readonly slot: number;
}

export interface UseContext {
  readonly island: IslandDocument;
  readonly character: CharacterDocument;
  /** Where the server knows the character stands. */
  readonly body: Body;
  readonly catalog: GameCatalog;
  /** Server time, milliseconds since the epoch. */
  readonly now: number;
  /** A number in [0, 1): quantities of drops. */
  readonly random: () => number;
  /** A new stable identifier (a crop sown, an object placed). */
  readonly newId: () => string;
  /** Whether a character stands on a tile (a blocking object is never placed on one). */
  readonly occupied?: (x: number, y: number) => boolean;
  /** Who acts (their character): what they knock out is theirs to pick up first (lot 4.9). */
  readonly actor?: string;
  /**
   * How many more of a harvest the actor's skills give this time (lot 5.3), drawn by the server for what is
   * gathered (a resource or a crop id).
   */
  readonly bonus?: (subject: string) => number;
}

export interface UseResult {
  readonly outcome: UseOutcome;
  /** The new documents, when the action changed them. */
  readonly island?: IslandDocument;
  readonly slots?: readonly Slot[];
  /** The resource acted on. */
  readonly target?: string;
  /** What it is in the content (a resource, a crop): what a skill's experience is keyed on (phase 5). */
  readonly of?: string;
  /** What the character received. */
  readonly gained?: readonly Stack[];
  /** What fell to the ground (lot 4.9). */
  readonly dropped?: readonly GroundDrop[];
  /** The side a felled tree fell to: −1 left, 1 right. */
  readonly fell?: -1 | 1;
  /** One more gathered by a skill's bonus (lot 5.3), included in what was gained or knocked out. */
  readonly bonus?: number;
  /** Where each thing that fell springs from and when, by its id, for the eye (world source pixels). */
  readonly springs?: Readonly<Record<string, DropSpring>>;
  /** What the character did, when it did something. */
  readonly action?: CharacterAction;
}

/** What stops a character on an island: water, standing blocking resources, and blocking remains. */
export function collisionsOf(island: IslandDocument, catalog: GameCatalog): CollisionMap {
  return createCollisionMap(island, catalog.placement, (def) => catalog.harvest(def)?.remains?.blocking ?? false);
}

/** The present resource whose footprint covers a tile, if any. */
export function resourceAt(
  island: IslandDocument,
  catalog: GameCatalog,
  x: number,
  y: number,
): ResourceThing | undefined {
  return island.resources.find((thing) => {
    if (!isPresent(thing)) return false;
    const rule = catalog.placement(thing.def);
    return rule !== undefined && footprintTiles(thing, rule).some((t) => t.x === x && t.y === y);
  });
}

export function useOnTile(context: UseContext, request: UseRequest): UseResult {
  const { island, character, body, catalog } = context;
  const { x, y, slot } = request;
  if (!Number.isInteger(slot) || slot < 0 || slot >= HOTBAR_SLOTS) return { outcome: 'invalid' };
  if (!withinReach(body, { x, y })) return { outcome: 'out-of-reach' };
  const target = resourceAt(island, catalog, x, y);
  if (!target) {
    const held = character.slots[slot] ?? null;
    // A placed object is taken back with its tool; otherwise the client opens it (workbench, chest).
    const object = objectAt(island, catalog, x, y);
    const def = held ? catalog.placeable(held.item) : undefined;
    if (object) {
      const result = useOnObject(context, object, held);
      // Holding something to place over an object that does not open (a fence, a path, a sign): say there is
      // no room, rather than nothing. One that opens (a station, a chest) is opened by the client instead.
      const rule = catalog.object(object.def);
      const opens = rule === undefined || rule.storage !== undefined;
      return result.outcome === 'nothing' && def && !opens ? { outcome: 'occupied' } : result;
    }
    // The held item places an object there, when the tile is free for it.
    if (held && def) return place(context, request, def, held);
    return useOnGround(context, request);
  }
  const rule = catalog.harvest(target.def);
  if (!rule) return { outcome: 'nothing' };

  if (rule.tool !== 'hand') {
    const held = character.slots[slot];
    const tool = held ? catalog.tool(held.item) : undefined;
    if (tool?.action !== TOOL_ACTION[rule.tool]) return { outcome: 'wrong-tool', target: target.id };
  }
  const action: CharacterAction = rule.tool === 'hand' ? 'pick' : rule.tool === 'axe' ? 'chop' : 'mine';
  const hits = (target.hits ?? 0) + 1;
  const width = catalog.placement(target.def)?.footprint.width ?? 1;
  const origin = { x: target.x * TILE + (width * TILE) / 2, y: (target.y + 1) * TILE - 3 };
  const terrain = terrainOf(island);
  const scatter = {
    now: context.now,
    random: context.random,
    newId: context.newId,
    isLand: (tx: number, ty: number) => terrain.isLand(tx, ty),
    by: context.actor,
  };
  // Its fruit (lot 4.10): the hit shakes it all to the ground, whatever else the hit does; it bears again
  // later, even if the tree is felled and grows back meanwhile.
  const shaken =
    rule.tool !== 'hand' && rule.fruit && bearsFruit(target, rule, context.now)
      ? shakeFruit(island, rule.fruit.item, rule.fruit.at, origin, scatter)
      : undefined;
  const fruitAt = shaken && rule.fruit ? context.now + rule.fruit.regrowMs : target.fruitAt;
  const fruiting = fruitAt !== undefined && fruitAt > context.now ? { fruitAt } : {};
  // Laid on the ground (a crowded ground grows its stacks instead): what changed there, and the island then.
  const fruitLaid = shaken ? layDrops(island.drops, shaken.drops) : undefined;
  const withFruit = fruitLaid ? { ...island, drops: fruitLaid.drops } : island;
  const fruitSprings = (laid: readonly GroundDrop[]): Record<string, DropSpring> =>
    Object.fromEntries(
      laid.flatMap((d) => {
        const spring = shaken?.springs[d.id];
        return spring ? [[d.id, spring] as const] : [];
      }),
    );
  if (hits < rule.hits) {
    const { fruitAt: _, ...rest } = target;
    return {
      outcome: 'hit',
      action,
      target: target.id,
      of: target.def,
      island: replaceResource(withFruit, target, { ...rest, hits, ...fruiting }),
      ...(fruitLaid ? { dropped: fruitLaid.changed, springs: fruitSprings(fruitLaid.changed) } : {}),
    };
  }

  const rolled = rule.drops
    .map((drop) => ({ item: drop.item, qty: drop.min + Math.floor(context.random() * (drop.max - drop.min + 1)) }))
    .filter((stack) => stack.qty > 0);
  // A skill's bonus (lot 5.3): one more of the first thing it gives.
  const extra = rolled.length > 0 ? (context.bonus?.(target.def) ?? 0) : 0;
  let gained = rolled.map((stack, i) => (i === 0 && extra > 0 ? { ...stack, qty: stack.qty + extra } : stack));
  const regrown: ResourceThing | null = rule.regrowMs
    ? { id: target.id, def: target.def, x: target.x, y: target.y, regrowAt: context.now + rule.regrowMs, ...fruiting }
    : null;
  if (rule.tool !== 'hand') {
    // Knocked out with a tool: it falls to the ground around the resource, a felled tree away from the
    // player (towards land), whatever the bag holds.
    let fell: -1 | 1 | undefined;
    if (rule.fall) {
      const away: -1 | 1 = body.x / SUBPIXELS >= origin.x ? -1 : 1;
      const side = (s: -1 | 1): number => (s === -1 ? target.x - 1 : target.x + width);
      fell =
        terrain.isLand(side(away), target.y) || !terrain.isLand(side(-away as -1 | 1), target.y)
          ? away
          : (-away as -1 | 1);
    }
    const from: DropOrigin = { ...origin, ...(fell ? { fall: fell } : {}) };
    const knocked = scatterDrops(withFruit, gained, from, scatter);
    const laid = layDrops(withFruit.drops, knocked);
    // The wood springs out of the crown as it meets the ground; the fruit, from where it hung, at once. A
    // stack that only grew does not spring.
    const pop = popOrigin(from);
    const springs: Record<string, DropSpring> = fruitSprings(fruitLaid?.changed ?? []);
    for (const drop of knocked)
      if (laid.changed.some((d) => d.id === drop.id)) springs[drop.id] = { ...pop, afterMs: fell ? TREE_FALL_MS : 0 };
    const changed = new Map([...(fruitLaid?.changed ?? []), ...laid.changed].map((d) => [d.id, d]));
    const dropped = [...changed.values()];
    const after = replaceResource(withFruit, target, regrown);
    return {
      outcome: 'gathered',
      action,
      target: target.id,
      of: target.def,
      dropped,
      springs,
      ...(fell ? { fell } : {}),
      ...(extra > 0 ? { bonus: extra } : {}),
      island: { ...after, drops: laid.drops },
    };
  }

  // Picked by hand: every drop fits, or nothing happens (no item is ever lost to a full inventory). A bonus
  // that does not fit is simply not given: it never makes the harvest refused.
  let bonus = extra;
  if (extra > 0 && !fitsAll(character.slots, gained, catalog)) {
    gained = rolled;
    bonus = 0;
  }
  let slots: readonly Slot[] = character.slots;
  for (const stack of gained) {
    const size = catalog.stackSize(stack.item) ?? 1;
    if (roomFor(slots, stack.item, size) < stack.qty) return { outcome: 'inventory-full', target: target.id };
    slots = addItem(slots, stack.item, stack.qty, size).slots;
  }
  return {
    outcome: 'gathered',
    action,
    target: target.id,
    of: target.def,
    gained,
    slots,
    ...(bonus > 0 ? { bonus } : {}),
    island: replaceResource(island, target, regrown),
  };
}

/** Whether all these stacks fit in a bag together. */
function fitsAll(slots: readonly Slot[], stacks: readonly Stack[], catalog: GameCatalog): boolean {
  let bag: readonly Slot[] = slots;
  for (const stack of stacks) {
    const size = catalog.stackSize(stack.item) ?? 1;
    if (roomFor(bag, stack.item, size) < stack.qty) return false;
    bag = addItem(bag, stack.item, stack.qty, size).slots;
  }
  return true;
}

/** The ground at a tile: a crop, tilled soil, or grass to till. */
function useOnGround(context: UseContext, request: UseRequest): UseResult {
  const { island, character, catalog, now } = context;
  const { x, y, slot } = request;
  const held = character.slots[slot] ?? null;
  const tool = held ? catalog.tool(held.item) : undefined;
  const soil = island.soil.find((s) => s.x === x && s.y === y);
  const crop = island.crops.find((c) => c.x === x && c.y === y);
  if (crop) {
    const rule = catalog.crop(crop.def);
    if (!rule) return { outcome: 'nothing' };
    if (isRipe(rule, cropProgress(crop, soil, rule, now))) {
      // Harvested by hand, whatever is held: the produce fits, or nothing happens.
      const rolled = rule.produce.min + Math.floor(context.random() * (rule.produce.max - rule.produce.min + 1));
      const size = catalog.stackSize(rule.produce.item) ?? 1;
      const room = roomFor(character.slots, rule.produce.item, size);
      if (room < rolled) return { outcome: 'inventory-full', target: crop.id };
      // A skill's bonus (lot 5.3): one more, if it fits; never refused for it.
      const bonus = Math.min(context.bonus?.(crop.def) ?? 0, room - rolled);
      const qty = rolled + bonus;
      const slots = addItem(character.slots, rule.produce.item, qty, size).slots;
      return {
        outcome: 'gathered',
        action: 'pick',
        target: crop.id,
        of: crop.def,
        gained: [{ item: rule.produce.item, qty }],
        ...(bonus > 0 ? { bonus } : {}),
        slots,
        island: { ...island, crops: island.crops.filter((c) => c.id !== crop.id) },
      };
    }
    return tool?.action === 'water' ? water(context, x, y) : { outcome: 'nothing' };
  }
  if (soil) {
    const def = held ? catalog.cropOfSeed(held.item) : undefined;
    if (held && def) {
      const slots = [...character.slots];
      slots[slot] = held.qty > 1 ? { item: held.item, qty: held.qty - 1 } : null;
      const sown: CropThing = { id: context.newId(), def, x, y, progressMs: 0, progressAt: now };
      return {
        outcome: 'planted',
        action: 'pick',
        target: sown.id,
        of: def,
        slots,
        island: { ...island, crops: [...island.crops, sown] },
      };
    }
    return tool?.action === 'water' ? water(context, x, y) : { outcome: 'nothing' };
  }
  if (tool?.action === 'till' && tillable(island, catalog, x, y)) {
    return { outcome: 'tilled', action: 'till', island: { ...island, soil: [...island.soil, { x, y }] } };
  }
  return { outcome: 'nothing' };
}

/** Waters the soil of a tile; a crop there keeps what it grew so far, and grows on while it is wet. */
function water(context: UseContext, x: number, y: number): UseResult {
  const { island, catalog, now } = context;
  const soil = island.soil.find((s) => s.x === x && s.y === y);
  if (!soil) return { outcome: 'nothing' };
  const crop = island.crops.find((c) => c.x === x && c.y === y);
  const rule = crop && catalog.crop(crop.def);
  const crops =
    crop && rule ? island.crops.map((c) => (c === crop ? settleCrop(crop, soil, rule, now) : c)) : island.crops;
  const wet: SoilTile = { x, y, wateredUntil: now + catalog.waterLastsMs };
  return {
    outcome: 'watered',
    action: 'water',
    island: { ...island, crops, soil: island.soil.map((s) => (s === soil ? wet : s)) },
  };
}

/** What a placed object needs to be taken back: the item it gives, the tool actions that take it. */
export interface ObjectRule {
  readonly item: string;
  /** The tool actions that take it back; none: only build mode does (a house, lot 4.6). */
  readonly removedWith: readonly ('chop' | 'mine')[];
  readonly storage?: number;
  /** How many an island may hold, of every way its item places it (one house, lot 4.6). */
  readonly limit?: number;
}

/**
 * Whether an object may stand at a tile: its whole footprint on its land, free of resources (even growing
 * back, even a flower), other objects, tilled soil, the spawn and the dock, and, when it blocks, of any
 * character (it would trap them). Objects share a tile only across layers (a table on a rug). A house's
 * walls and door take every layer, and the tiles just inside and just outside its door are kept free of
 * what stands (no one is ever shut in); its interior is free. A house itself needs its whole footprint
 * free, interior included, a door opening onto ground one can stand on, and traps no character in its
 * walls, the thin side walls included (lot 4.6).
 */
export function canPlace(
  island: IslandDocument,
  catalog: GameCatalog,
  def: string,
  x: number,
  y: number,
  occupied: (x: number, y: number) => boolean = () => false,
): boolean {
  const rule = catalog.placement(def);
  if (!rule || rule.on === 'water') return false;
  const terrain = terrainOf(island);
  const taken = new Set<string>([`${island.spawn.x},${island.spawn.y}`, `${island.dock.x},${island.dock.y}`]);
  for (const thing of island.resources) {
    const other = catalog.placement(thing.def);
    for (const t of other ? footprintTiles(thing, other) : []) taken.add(`${t.x},${t.y}`);
  }
  for (const thing of island.objects) {
    const other = catalog.placement(thing.def);
    if (!other) continue;
    const take = (t: TilePoint): void => void taken.add(`${t.x},${t.y}`);
    if (rule.house) footprintTiles(thing, other).forEach(take);
    else if (other.house) {
      structureTiles(thing, other).forEach(take);
      if (rule.layer !== 'floor')
        for (const t of [houseEntrance(thing, other), houseDoorstep(thing, other)]) if (t) take(t);
    }
    // Objects take their tiles in their own layer only: a table goes on a rug, a rug under a table (lot 4.5).
    else if ((other.layer === 'floor') === (rule.layer === 'floor')) footprintTiles(thing, other).forEach(take);
  }
  for (const tile of island.soil) taken.add(`${tile.x},${tile.y}`);
  const tiles = footprintTiles({ x, y }, rule);
  const trapping = rule.house
    ? [...blockingTiles({ x, y }, rule), ...besideHouse({ x, y }, rule)]
    : rule.blocking
      ? tiles
      : [];
  const doorstep = houseDoorstep({ x, y }, rule);
  return (
    tiles.every((t) => terrain.has(rule.on as 'ground' | 'grass', t.x, t.y) && !taken.has(`${t.x},${t.y}`)) &&
    !trapping.some((t) => occupied(t.x, t.y)) &&
    (!doorstep || opensOnto(island, catalog, doorstep))
  );
}

/**
 * Whether a door may open onto a tile: one can stand there (land or the pier, nothing blocking it, not even
 * a tree growing back) and nothing stands there (lot 4.6).
 */
function opensOnto(island: IslandDocument, catalog: GameCatalog, tile: TilePoint): boolean {
  if (createCollisionMap(island, catalog.placement, () => true).isBlocked(tile.x, tile.y)) return false;
  return !island.objects.some((thing) => {
    const rule = catalog.placement(thing.def);
    return (
      rule !== undefined &&
      rule.layer !== 'floor' &&
      footprintTiles(thing, rule).some((t) => t.x === tile.x && t.y === tile.y)
    );
  });
}

/** A placed object taken back with the right tool: its item returns to the bag; a chest must be empty. */
function useOnObject(context: UseContext, thing: ObjectThing, held: Slot): UseResult {
  const { island, character, catalog } = context;
  const rule = catalog.object(thing.def);
  const tool = held ? catalog.tool(held.item) : undefined;
  // A station, or no tool that takes it: the client opens it (workbench, chest), nothing happens here.
  if (!rule || !tool || !rule.removedWith.some((action) => action === tool.action)) return { outcome: 'nothing' };
  const action: CharacterAction = tool.action === 'mine' ? 'mine' : 'chop';
  const taken = takeBack(island, character.slots, catalog, thing, rule);
  return taken.outcome === 'removed' ? { ...taken, action } : taken;
}

/**
 * A placed object back into the bag as its item (with a tool, or in build mode, lot 4.4): whole or not at
 * all. A chest must be empty (nothing it holds is ever lost), and the item must fit.
 */
export function takeBack(
  island: IslandDocument,
  bag: readonly Slot[],
  catalog: GameCatalog,
  thing: ObjectThing,
  rule: ObjectRule,
): Omit<UseResult, 'outcome' | 'action'> & { readonly outcome: 'removed' | 'not-empty' | 'inventory-full' } {
  if (thing.slots?.some((slot) => slot !== null)) return { outcome: 'not-empty', target: thing.id };
  const size = catalog.stackSize(rule.item) ?? 1;
  if (roomFor(bag, rule.item, size) < 1) return { outcome: 'inventory-full', target: thing.id };
  return {
    outcome: 'removed',
    target: thing.id,
    gained: [{ item: rule.item, qty: 1 }],
    slots: addItem(bag, rule.item, 1, size).slots,
    island: { ...island, objects: island.objects.filter((o) => o.id !== thing.id) },
  };
}

/** A new object of a definition at a tile; a chest comes with its empty slots. */
export function newObject(catalog: GameCatalog, def: string, x: number, y: number, id: string): ObjectThing {
  const storage = catalog.placement(def)?.storage;
  return { id, def, x, y, ...(storage === undefined ? {} : { slots: Array.from({ length: storage }, () => null) }) };
}

/** An object placed from the held item, when the tile is free for it. */
function place(context: UseContext, request: UseRequest, def: string, held: Stack): UseResult {
  const { island, character, catalog } = context;
  const { x, y, slot } = request;
  if (limitReached(island, catalog, def)) return { outcome: 'limit' };
  if (!canPlace(island, catalog, def, x, y, context.occupied)) return { outcome: 'occupied' };
  const placed = newObject(catalog, def, x, y, context.newId());
  const slots = [...character.slots];
  slots[slot] = held.qty > 1 ? { item: held.item, qty: held.qty - 1 } : null;
  return {
    outcome: 'placed',
    action: 'pick',
    target: placed.id,
    of: placed.def,
    slots,
    island: { ...island, objects: [...island.objects, placed] },
  };
}

const terrains = new WeakMap<object, IslandTerrain>();
/** The terrain of an island's modules, decoded once (documents are never changed in place). */
export function terrainOf(island: IslandDocument): IslandTerrain {
  let terrain = terrains.get(island.modules);
  if (!terrain) {
    terrain = new IslandTerrain(island.modules);
    terrains.set(island.modules, terrain);
  }
  return terrain;
}

/** Grass not tilled yet, and free of any resource (standing or growing back), of any object and of a house. */
export function tillable(island: IslandDocument, catalog: GameCatalog, x: number, y: number): boolean {
  if (!terrainOf(island).has('grass', x, y)) return false;
  if (island.soil.some((s) => s.x === x && s.y === y)) return false;
  if (objectAt(island, catalog, x, y) || houseCovering(island, catalog, x, y)) return false;
  return !island.resources.some((thing) => {
    const rule = catalog.placement(thing.def);
    return rule !== undefined && footprintTiles(thing, rule).some((t) => t.x === x && t.y === y);
  });
}

/**
 * Resources whose time to grow back has come stand again, whatever happened meanwhile (island unloaded).
 * `canRegrow` may hold one back for now (a character standing where a tree would reappear).
 */
export function regrowResources(
  island: IslandDocument,
  now: number,
  canRegrow: (thing: ResourceThing) => boolean = () => true,
): { island: IslandDocument; regrown: string[]; fruited: string[] } {
  const regrown: string[] = [];
  const fruited: string[] = [];
  const resources = island.resources.map((thing): ResourceThing => {
    if (thing.regrowAt !== undefined) {
      if (thing.regrowAt > now || !canRegrow(thing)) return thing;
      regrown.push(thing.id);
      // Back as it first stood, no hits taken; its fruit, if shaken off, still on its way (lot 4.10).
      const fruiting = thing.fruitAt !== undefined && thing.fruitAt > now ? { fruitAt: thing.fruitAt } : {};
      return { id: thing.id, def: thing.def, x: thing.x, y: thing.y, ...fruiting };
    }
    // A standing tree whose fruit has grown back (lot 4.10).
    if (thing.fruitAt !== undefined && thing.fruitAt <= now) {
      fruited.push(thing.id);
      const { fruitAt: _, ...rest } = thing;
      return rest;
    }
    return thing;
  });
  const changed = regrown.length > 0 || fruited.length > 0;
  return { island: changed ? { ...island, resources } : island, regrown, fruited };
}

function replaceResource(island: IslandDocument, target: ResourceThing, next: ResourceThing | null): IslandDocument {
  const resources = next
    ? island.resources.map((thing) => (thing.id === target.id ? next : thing))
    : island.resources.filter((thing) => thing.id !== target.id);
  return { ...island, resources };
}
