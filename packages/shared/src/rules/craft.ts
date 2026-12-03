// Crafting (lot 3.5): a recipe made at a station of the island, at once and whole. Its inputs are taken
// and its outputs given in one step, or nothing changes: never a partial craft. The server applies it with
// its own position of the character, and records the request with the character, saved with the island:
// a request sent again (after a timeout, a reconnection or a crash) is never applied twice. The client asks
// the same question to show the result at once.
import type { IslandDocument, ObjectThing, PlacedThing } from '../island/document.ts';
import { structureTiles } from '../island/footprint.ts';
import {
  addItem,
  type CharacterDocument,
  countItem,
  removeItem,
  roomFor,
  type Slot,
  type Stack,
} from '../inventory.ts';
import { type Body, withinReach } from '../movement.ts';
import type { GameCatalog } from './use.ts';

export interface RecipeRule {
  readonly station: string;
  readonly inputs: readonly Stack[];
  readonly outputs: readonly Stack[];
  /** What unlocks it (lot 5.4); known from the start when absent. */
  readonly unlock?: RecipeUnlock | undefined;
}

/** A level of a skill reached, or a page of the collection completed (lot 5.4). */
export type RecipeUnlock = { readonly skill: string; readonly level: number } | { readonly collection: string };

export type CraftOutcome =
  | 'crafted'
  | 'missing-inputs' // not enough of an input
  | 'inventory-full' // the outputs would not fit, even with the inputs taken
  | 'out-of-reach' // the station is too far from the character
  | 'locked' // the character has not unlocked it yet (lot 5.4)
  | 'invalid'; // no such recipe or station, or the recipe is not made there

export interface CraftRequest {
  /** Unique per request, chosen by the client: a request sent again is recognised. */
  readonly id: string;
  /** The placed object (station) the recipe is made at. */
  readonly station: string;
  readonly recipe: string;
}

export interface CraftContext {
  readonly island: IslandDocument;
  readonly character: CharacterDocument;
  readonly body: Body;
  readonly catalog: GameCatalog;
  /** Whether the maker has unlocked what a recipe asks (lot 5.4); nothing locked is made without it. */
  readonly unlocked?: (unlock: RecipeUnlock) => boolean;
  /** How many more of the first output the maker's skills give this time (lot 5.3), drawn by the server. */
  readonly bonus?: (recipe: string) => number;
}

export interface CraftResult {
  readonly outcome: CraftOutcome;
  readonly slots?: Slot[];
  readonly gained?: readonly Stack[];
  readonly spent?: readonly Stack[];
  /** One more made by a skill's bonus (lot 5.3), included in `gained`. */
  readonly bonus?: number;
}

/**
 * The placed object at a tile, if any (a station to open, for the client): one whose structure covers it,
 * a house by its walls and door, never by its interior, where its furniture stands (lot 4.6).
 */
export function objectAt(island: IslandDocument, catalog: GameCatalog, x: number, y: number): ObjectThing | undefined {
  // What stands comes first: the table, not the rug under it (lot 4.5).
  let floor: ObjectThing | undefined;
  for (const thing of island.objects) {
    const rule = catalog.placement(thing.def);
    if (!rule || !structureTiles(thing, rule).some((t) => t.x === x && t.y === y)) continue;
    if (rule.layer !== 'floor') return thing;
    floor ??= thing;
  }
  return floor;
}

/** Whether a character stands within reach of any tile of a placed object. */
export function withinReachOf(body: Body, thing: PlacedThing, catalog: GameCatalog): boolean {
  const rule = catalog.placement(thing.def);
  return rule !== undefined && structureTiles(thing, rule).some((t) => withinReach(body, t));
}

export function craft(context: CraftContext, request: CraftRequest): CraftResult {
  const { island, character, body, catalog } = context;
  const recipe = catalog.recipe(request.recipe);
  const station = island.objects.find((thing) => thing.id === request.station);
  if (!recipe || !station || station.def !== recipe.station) return { outcome: 'invalid' };
  if (recipe.unlock && !(context.unlocked?.(recipe.unlock) ?? false)) return { outcome: 'locked' };
  if (!withinReachOf(body, station, catalog)) return { outcome: 'out-of-reach' };
  if (recipe.inputs.some((input) => countItem(character.slots, input.item) < input.qty)) {
    return { outcome: 'missing-inputs' };
  }
  // The inputs first: the room they free counts for the outputs.
  let slots: Slot[] = [...character.slots];
  for (const input of recipe.inputs) {
    const next = removeItem(slots, input.item, input.qty);
    if (!next) return { outcome: 'missing-inputs' };
    slots = next;
  }
  for (const output of recipe.outputs) {
    const size = catalog.stackSize(output.item) ?? 1;
    if (roomFor(slots, output.item, size) < output.qty) return { outcome: 'inventory-full' };
    slots = addItem(slots, output.item, output.qty, size).slots;
  }
  // A skill's bonus (lot 5.3): one more of the first output, if it still fits; never refused for it.
  const first = recipe.outputs[0];
  const extra = first ? (context.bonus?.(request.recipe) ?? 0) : 0;
  if (first && extra > 0) {
    const size = catalog.stackSize(first.item) ?? 1;
    const fits = Math.min(extra, roomFor(slots, first.item, size));
    if (fits > 0) {
      slots = addItem(slots, first.item, fits, size).slots;
      const gained = recipe.outputs.map((o, i) => (i === 0 ? { item: o.item, qty: o.qty + fits } : o));
      return { outcome: 'crafted', slots, gained, spent: recipe.inputs, bonus: fits };
    }
  }
  return { outcome: 'crafted', slots, gained: recipe.outputs, spent: recipe.inputs };
}
