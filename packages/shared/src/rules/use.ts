// "Use" (lot 3.1): the one action of the hands and tools. The player uses the selected toolbar slot on a
// tile; what happens depends on what lies there and on what is held. Pure: the server applies it with its
// own position of the character, its clock and its random source (authority); the client can ask the same
// questions to show what an action would do. Picking by hand and hitting with the right tool come first;
// tilling, sowing and watering join the same entry point with their lots.
import { type Body, type CollisionMap, createCollisionMap, withinReach } from '../movement.ts';
import {
  footprintTiles,
  type IslandDocument,
  isPresent,
  type PlacementCatalog,
  type ResourceThing,
} from '../island/document.ts';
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
}

/** The tool action each harvesting tool stands for. */
const TOOL_ACTION: Readonly<Record<'axe' | 'pickaxe', ToolRule['action']>> = { axe: 'chop', pickaxe: 'mine' };

export type UseOutcome =
  | 'gathered' // the resource gave its drops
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
}

export interface UseResult {
  readonly outcome: UseOutcome;
  /** The new documents, when the action changed them. */
  readonly island?: IslandDocument;
  readonly slots?: readonly Slot[];
  /** The resource acted on. */
  readonly target?: string;
  /** What the character received. */
  readonly gained?: readonly Stack[];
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
  const rule = target && catalog.harvest(target.def);
  if (!target || !rule) return { outcome: 'nothing' };

  if (rule.tool !== 'hand') {
    const held = character.slots[slot];
    const tool = held ? catalog.tool(held.item) : undefined;
    if (tool?.action !== TOOL_ACTION[rule.tool]) return { outcome: 'wrong-tool', target: target.id };
  }
  const action: CharacterAction = rule.tool === 'hand' ? 'pick' : rule.tool === 'axe' ? 'chop' : 'mine';
  const hits = (target.hits ?? 0) + 1;
  if (hits < rule.hits) {
    return { outcome: 'hit', action, target: target.id, island: replaceResource(island, target, { ...target, hits }) };
  }

  // The last hit: every drop fits, or nothing happens (no item is ever lost to a full inventory).
  const gained = rule.drops
    .map((drop) => ({ item: drop.item, qty: drop.min + Math.floor(context.random() * (drop.max - drop.min + 1)) }))
    .filter((stack) => stack.qty > 0);
  let slots: readonly Slot[] = character.slots;
  for (const stack of gained) {
    const size = catalog.stackSize(stack.item) ?? 1;
    if (roomFor(slots, stack.item, size) < stack.qty) return { outcome: 'inventory-full', target: target.id };
    slots = addItem(slots, stack.item, stack.qty, size).slots;
  }
  const regrown: ResourceThing | null = rule.regrowMs
    ? { id: target.id, def: target.def, x: target.x, y: target.y, regrowAt: context.now + rule.regrowMs }
    : null;
  return {
    outcome: 'gathered',
    action,
    target: target.id,
    gained,
    slots,
    island: replaceResource(island, target, regrown),
  };
}

/**
 * Resources whose time to grow back has come stand again, whatever happened meanwhile (island unloaded).
 * `canRegrow` may hold one back for now (a character standing where a tree would reappear).
 */
export function regrowResources(
  island: IslandDocument,
  now: number,
  canRegrow: (thing: ResourceThing) => boolean = () => true,
): { island: IslandDocument; regrown: string[] } {
  const regrown: string[] = [];
  const resources = island.resources.map((thing) => {
    if (thing.regrowAt === undefined || thing.regrowAt > now || !canRegrow(thing)) return thing;
    regrown.push(thing.id);
    return { id: thing.id, def: thing.def, x: thing.x, y: thing.y };
  });
  return { island: regrown.length > 0 ? { ...island, resources } : island, regrown };
}

function replaceResource(island: IslandDocument, target: ResourceThing, next: ResourceThing | null): IslandDocument {
  const resources = next
    ? island.resources.map((thing) => (thing.id === target.id ? next : thing))
    : island.resources.filter((thing) => thing.id !== target.id);
  return { ...island, resources };
}
