// Chests (lot 3.6): a placed object that stores, shared by everyone on the island. Items move between the
// character's slots and the chest's as within the bag (inventory.ts, moveStack): a whole stack or part of
// it, merged, split or swapped, nothing created or lost. Indices run over both: the character's slots
// first (0 to 31), then the chest's. A move is applied whole, or not at all, by the server in the order it
// receives them: two players taking the same stack at once get it once. What went in and out of the chest
// is reported, per item, for the island's journal.
import type { IslandDocument, ObjectThing } from '../island/document.ts';
import { type CharacterDocument, INVENTORY_SLOTS, moveStack, type Slot, type Stack, totals } from '../inventory.ts';
import type { Body } from '../movement.ts';
import { withinReachOf } from './craft.ts';
import type { GameCatalog } from './use.ts';

export interface ChestMoveRequest {
  /** Unique per request, chosen by the client: a request sent again is recognised. */
  readonly id: string;
  /** The chest (a placed object that stores). */
  readonly chest: string;
  /** Slots over the character's then the chest's. */
  readonly from: number;
  readonly to: number;
  readonly qty: number;
}

export type ChestOutcome = 'moved' | 'out-of-reach' | 'invalid';

export interface ChestMoveResult {
  readonly outcome: ChestOutcome;
  readonly slots?: Slot[];
  readonly island?: IslandDocument;
  /** What went in (qty > 0) and out (qty < 0) of the chest, per item. */
  readonly transfers?: readonly Stack[];
}

export interface ChestContext {
  readonly island: IslandDocument;
  readonly character: CharacterDocument;
  readonly body: Body;
  readonly catalog: GameCatalog;
}

/** The chest a request is about, if it is one (a placed object with slots). */
export function chestOf(island: IslandDocument, id: string): (ObjectThing & { slots: readonly Slot[] }) | undefined {
  const thing = island.objects.find((o) => o.id === id);
  return thing?.slots ? (thing as ObjectThing & { slots: readonly Slot[] }) : undefined;
}

export function moveWithChest(context: ChestContext, request: ChestMoveRequest): ChestMoveResult {
  const { island, character, body, catalog } = context;
  const chest = chestOf(island, request.chest);
  if (!chest) return { outcome: 'invalid' };
  if (!withinReachOf(body, chest, catalog)) return { outcome: 'out-of-reach' };
  const both = [...character.slots, ...chest.slots];
  const moved = moveStack(both, request.from, request.to, request.qty, catalog.stackSize);
  if (!moved) return { outcome: 'invalid' };
  const slots = moved.slice(0, INVENTORY_SLOTS);
  const stored = moved.slice(INVENTORY_SLOTS);
  // What the chest gained and lost, per item.
  const before = totals(chest.slots);
  const after = totals(stored);
  const transfers: Stack[] = [];
  for (const item of new Set([...before.keys(), ...after.keys()])) {
    const qty = (after.get(item) ?? 0) - (before.get(item) ?? 0);
    if (qty !== 0) transfers.push({ item, qty });
  }
  return {
    outcome: 'moved',
    slots,
    island: { ...island, objects: island.objects.map((o) => (o === chest ? { ...chest, slots: stored } : o)) },
    transfers,
  };
}
