// Selling at the merchant's crate (phase 6, lot 6.3; D-24): items of one's bag for Solins, at once and at
// the price the content gives, within reach of the island's crate. The items leave the bag and the Solins
// arrive in the same step, saved together; a request sent again is never applied twice (the server keeps
// its outcome with the character). Selling touches only the seller's bag and balance, never the island:
// it needs no permission. The tools are never taken (content: unsellable), so none can be lost for good.
import type { IslandDocument } from '../island/document.ts';
import { addItem, type CharacterDocument, countItem, removeItem, roomFor, type Slot } from '../inventory.ts';
import { balanceAfter } from '../ledger.ts';
import type { Body } from '../movement.ts';
import { withinReachOf } from './craft.ts';
import type { GameCatalog } from './use.ts';

/** The station of every island where things are sold. */
export const CRATE = 'station.crate';

/** Client → server: sell `qty` of an item of one's bag at the crate `crate`. */
export interface SellRequest {
  readonly id: string;
  readonly crate: string;
  readonly item: string;
  readonly qty: number;
}

export type SellOutcome = 'sold' | 'invalid' | 'out-of-reach' | 'unsellable' | 'missing-inputs' | 'too-rich';

export interface SellContext {
  readonly island: IslandDocument;
  readonly character: CharacterDocument;
  readonly body: Body;
  readonly catalog: GameCatalog;
  /** What the crate pays for one of an item; undefined for what it never takes. */
  readonly price: (item: string) => number | undefined;
}

export interface SellResult {
  readonly outcome: SellOutcome;
  readonly slots?: Slot[];
  /** The Solins the sale brings, and the balance after it. */
  readonly earned?: number;
  readonly solins?: number;
}

/** At most this many of one item in one sale (a full bag of one stack size, far above). */
export const MAX_SALE = 999;

export function sell(context: SellContext, request: SellRequest): SellResult {
  const { island, character, body, catalog } = context;
  const crate = island.objects.find((thing) => thing.id === request.crate);
  if (!crate || crate.def !== CRATE) return { outcome: 'invalid' };
  if (!(Number.isInteger(request.qty) && request.qty > 0 && request.qty <= MAX_SALE)) return { outcome: 'invalid' };
  const price = context.price(request.item);
  if (price === undefined) return { outcome: 'unsellable' };
  if (!withinReachOf(body, crate, catalog)) return { outcome: 'out-of-reach' };
  if (countItem(character.slots, request.item) < request.qty) return { outcome: 'missing-inputs' };
  const earned = price * request.qty;
  const solins = balanceAfter(character.solins ?? 0, earned);
  if (solins === undefined) return { outcome: 'too-rich' };
  const slots = removeItem(character.slots, request.item, request.qty);
  if (!slots) return { outcome: 'missing-inputs' };
  return { outcome: 'sold', slots, earned, solins };
}

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
const IDENTIFIER = /^[A-Za-z0-9._-]{1,64}$/;

/** Parses a sale request sent by a client; null when malformed. */
export function parseSellRequest(value: unknown): SellRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, crate, item, qty } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !REQUEST_ID.test(id)) return null;
  if (typeof crate !== 'string' || !IDENTIFIER.test(crate)) return null;
  if (typeof item !== 'string' || !IDENTIFIER.test(item)) return null;
  if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > MAX_SALE) return null;
  return { id, crate, item, qty };
}

/** Client → server: a sale. */
export const SELL_MESSAGE = 'sell';

/**
 * Buying at the merchant's crate (lot 6.4, H-37): what the counter of the content sells, delivered into the
 * bag at once, paid in Solins in the same step; refused whole, debiting nothing, without enough Solins or room.
 * Stock is unlimited and prices fixed: no offer of the day, nothing that pushes to come back.
 */
export type BuyRequest = SellRequest;
export type BuyOutcome = 'bought' | 'invalid' | 'out-of-reach' | 'not-sold' | 'too-poor' | 'inventory-full';

export interface BuyContext extends Omit<SellContext, 'price'> {
  /** What the counter asks for one of an item; undefined for what it does not sell. */
  readonly cost: (item: string) => number | undefined;
}

export interface BuyResult {
  readonly outcome: BuyOutcome;
  readonly slots?: Slot[];
  readonly spent?: number;
  readonly solins?: number;
}

export function buy(context: BuyContext, request: BuyRequest): BuyResult {
  const { island, character, body, catalog } = context;
  const crate = island.objects.find((thing) => thing.id === request.crate);
  if (!crate || crate.def !== CRATE) return { outcome: 'invalid' };
  if (!(Number.isInteger(request.qty) && request.qty > 0 && request.qty <= MAX_SALE)) return { outcome: 'invalid' };
  const cost = context.cost(request.item);
  if (cost === undefined) return { outcome: 'not-sold' };
  if (!withinReachOf(body, crate, catalog)) return { outcome: 'out-of-reach' };
  const spent = cost * request.qty;
  const solins = balanceAfter(character.solins ?? 0, -spent);
  if (solins === undefined) return { outcome: 'too-poor' };
  const size = catalog.stackSize(request.item) ?? 1;
  if (roomFor(character.slots, request.item, size) < request.qty) return { outcome: 'inventory-full' };
  const { slots } = addItem(character.slots, request.item, request.qty, size);
  return { outcome: 'bought', slots, spent, solins };
}

/** Client → server: a purchase (same shape as a sale). */
export const BUY_MESSAGE = 'buy';
