// A character's inventory (lot 3.1): 8 toolbar slots then 24 bag slots, each empty or holding one stack.
// Pure functions, shared by the server (authority) and the client (display, hints): no operation ever
// creates or destroys an item, except `addItem` and `removeItem`, which say exactly how much they did.
//
// The character document stored with it (character_state.inventory) also keeps the last requests applied
// for the character with their outcome: a request sent again (a reconnection, a retry) finds its outcome
// there instead of being applied twice, even after a server restart, since both are saved together.

import { MAX_SOLINS } from './ledger.ts';
import { discover, emptyProgress, type Progress, validateProgress } from './progress.ts';

export const HOTBAR_SLOTS = 8;
export const BAG_SLOTS = 24;
export const INVENTORY_SLOTS = HOTBAR_SLOTS + BAG_SLOTS;
/** How many recent requests are remembered per character. */
export const RECENT_REQUESTS = 64;

export interface Stack {
  readonly item: string;
  readonly qty: number;
}
export type Slot = Stack | null;
/** Stack size of an item, or undefined for an item the content does not know. */
export type StackSize = (item: string) => number | undefined;

export interface RecentRequest {
  readonly id: string;
  readonly outcome: string;
}

export const CHARACTER_DOCUMENT_VERSION = 3;

export interface CharacterDocument {
  readonly v: typeof CHARACTER_DOCUMENT_VERSION;
  /** Exactly INVENTORY_SLOTS entries: the toolbar first, then the bag. */
  readonly slots: readonly Slot[];
  readonly recent: readonly RecentRequest[];
  /** Experience and what the character has found (version 3, phase 5): saved with the requests that gave it. */
  readonly progress: Progress;
  /** The character's Solins (phase 6, D-24): absent in a document from before them, which has none. */
  readonly solins?: number | undefined;
}

export const emptySlots = (): Slot[] => Array.from({ length: INVENTORY_SLOTS }, () => null);

export function countItem(slots: readonly Slot[], item: string): number {
  return slots.reduce((n, slot) => (slot?.item === item ? n + slot.qty : n), 0);
}

/** Every item and its quantity (conservation checks). */
export function totals(slots: readonly Slot[]): Map<string, number> {
  const all = new Map<string, number>();
  for (const slot of slots) if (slot) all.set(slot.item, (all.get(slot.item) ?? 0) + slot.qty);
  return all;
}

/**
 * Adds up to `qty` of an item: onto the stacks of that item first, then into empty slots, toolbar first.
 * Returns the new slots and how many were added (less than asked when the inventory is full).
 */
export function addItem(
  slots: readonly Slot[],
  item: string,
  qty: number,
  stackSize: number,
): { slots: Slot[]; added: number } {
  const next = [...slots];
  let left = qty;
  for (let i = 0; i < next.length && left > 0; i++) {
    const slot = next[i];
    if (slot?.item !== item || slot.qty >= stackSize) continue;
    const moved = Math.min(left, stackSize - slot.qty);
    next[i] = { item, qty: slot.qty + moved };
    left -= moved;
  }
  for (let i = 0; i < next.length && left > 0; i++) {
    if (next[i]) continue;
    const moved = Math.min(left, stackSize);
    next[i] = { item, qty: moved };
    left -= moved;
  }
  return { slots: next, added: qty - left };
}

/** How many of an item would fit (without adding them). */
export function roomFor(slots: readonly Slot[], item: string, stackSize: number): number {
  return slots.reduce((n, slot) => n + (slot === null ? stackSize : slot.item === item ? stackSize - slot.qty : 0), 0);
}

/** Removes exactly `qty` of an item, from the bag's last slots first; null (and nothing removed) if short. */
export function removeItem(slots: readonly Slot[], item: string, qty: number): Slot[] | null {
  if (countItem(slots, item) < qty) return null;
  const next = [...slots];
  let left = qty;
  for (let i = next.length - 1; i >= 0 && left > 0; i--) {
    const slot = next[i];
    if (slot?.item !== item) continue;
    const taken = Math.min(left, slot.qty);
    next[i] = slot.qty === taken ? null : { item, qty: slot.qty - taken };
    left -= taken;
  }
  return next;
}

/**
 * Moves `qty` (the whole stack by default) from one slot to another: onto the same item up to its stack
 * size, into an empty slot (splitting the stack), or swapping two whole stacks. Null when the move makes
 * no sense (empty source, bad index, a partial move onto another item).
 */
export function moveStack(
  slots: readonly Slot[],
  from: number,
  to: number,
  qty: number | undefined,
  stackSize: StackSize,
): Slot[] | null {
  const source = slots[from];
  if (!source || from === to || !(to >= 0 && to < slots.length)) return null;
  const amount = qty ?? source.qty;
  if (!(Number.isInteger(amount) && amount > 0 && amount <= source.qty)) return null;
  const next = [...slots];
  const target = next[to] ?? null;
  const rest = (left: number): Slot => (left === 0 ? null : { item: source.item, qty: left });
  if (target === null) {
    next[to] = { item: source.item, qty: amount };
    next[from] = rest(source.qty - amount);
    return next;
  }
  if (target.item === source.item) {
    const room = (stackSize(source.item) ?? target.qty) - target.qty;
    const moved = Math.min(room, amount);
    if (moved <= 0) return null;
    next[to] = { item: target.item, qty: target.qty + moved };
    next[from] = rest(source.qty - moved);
    return next;
  }
  if (amount !== source.qty) return null; // a part of a stack cannot be swapped with another item
  next[to] = source;
  next[from] = target;
  return next;
}

/** Records the outcome of a request; the oldest are forgotten beyond RECENT_REQUESTS. */
export function remember(recent: readonly RecentRequest[], id: string, outcome: string): RecentRequest[] {
  return [...recent, { id, outcome }].slice(-RECENT_REQUESTS);
}

export function validateCharacterDocument(doc: CharacterDocument, stackSize: StackSize): string[] {
  const problems: string[] = [];
  if (doc.v !== CHARACTER_DOCUMENT_VERSION) return [`unsupported character document version ${String(doc.v)}`];
  const slots: readonly Slot[] = doc.slots;
  if (!Array.isArray(slots) || slots.length !== INVENTORY_SLOTS) {
    return [`the inventory must have ${INVENTORY_SLOTS} slots`];
  }
  slots.forEach((slot: Slot, i: number) => {
    if (slot === null) return;
    const size = stackSize(slot.item);
    if (size === undefined) problems.push(`slot ${i}: unknown item ${slot.item}`);
    if (!(Number.isInteger(slot.qty) && slot.qty > 0 && slot.qty <= (size ?? Infinity)))
      problems.push(`slot ${i}: invalid quantity ${slot.qty} of ${slot.item}`);
  });
  if (!Array.isArray(doc.recent) || doc.recent.length > RECENT_REQUESTS) problems.push('invalid recent requests');
  problems.push(...validateProgress(doc.progress));
  if (doc.solins !== undefined && !(Number.isSafeInteger(doc.solins) && doc.solins >= 0 && doc.solins <= MAX_SOLINS))
    problems.push('invalid solins');
  return problems;
}

/**
 * Brings a stored character document up to date, through pure steps. Version 1 (before lot 3.1) was an
 * item → quantity record, never filled by gameplay: its items are kept, and an empty one receives the
 * starting kit, so every character, old or new, starts with its tools the first time it enters an island.
 * Version 2 had no progression (phase 5): it starts with none, having found what it holds; what it did
 * before is not made up.
 */
export function migrateCharacterDocument(
  stored: unknown,
  starterKit: readonly Stack[],
  stackSize: StackSize,
): { document: CharacterDocument; from: number } {
  const raw = (stored ?? {}) as Record<string, unknown>;
  if (raw['v'] === CHARACTER_DOCUMENT_VERSION) return { document: raw as unknown as CharacterDocument, from: 3 };
  if (raw['v'] === 2)
    return { document: withProgress(raw as unknown as Omit<CharacterDocument, 'v' | 'progress'>), from: 2 };
  if (raw['v'] !== undefined) throw new Error(`unknown character document version ${JSON.stringify(raw['v'])}`);
  const legacy = Object.entries(raw).filter(([, qty]) => typeof qty === 'number' && qty > 0) as [string, number][];
  let slots = emptySlots();
  for (const [item, qty] of legacy.length > 0 ? legacy : starterKit.map((s) => [s.item, s.qty] as const)) {
    const result = addItem(slots, item, qty, stackSize(item) ?? 99);
    slots = result.slots;
  }
  return { document: withProgress({ slots, recent: [] }), from: 1 };
}

/** Version 3 from what came before: no experience yet, and what it holds found. */
function withProgress(doc: Omit<CharacterDocument, 'v' | 'progress'>): CharacterDocument {
  const held = doc.slots.flatMap((slot) => (slot ? [slot.item] : []));
  return {
    v: CHARACTER_DOCUMENT_VERSION,
    slots: doc.slots,
    recent: doc.recent,
    progress: discover(emptyProgress(), held).progress,
  };
}
