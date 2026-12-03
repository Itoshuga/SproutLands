// Contract of the game connection (lot 2.4), shared by the client and the server. The transport is
// Colyseus (ADR 0009): matchmaking over HTTP, then a WebSocket with binary state patches.

import { INVENTORY_SLOTS, type Slot } from './inventory.ts';
import type { MoveInput } from './movement.ts';
import type { Progress } from './progress.ts';
import type { ClaimOutcome } from './quests.ts';
import type { ChestMoveRequest, ChestOutcome } from './rules/chest.ts';
import type { IslandRole } from './permissions.ts';
import type { CraftOutcome, CraftRequest } from './rules/craft.ts';
import type { BuyOutcome, SellOutcome } from './rules/sell.ts';
import type { BuildOutcome, BuildRequest } from './rules/build.ts';
import type { ExtendOutcome, ExtendRequest } from './rules/extend.ts';
import type { IslandDocument } from './island/document.ts';
import type { UseOutcome, UseRequest } from './rules/use.ts';

/** Name of the island room type. */
export const ISLAND_ROOM = 'island';
/** Public path of the game server behind the game's origin (the proxy strips it). */
export const GAME_PATH = '/game';

/** Options a client joins an island with: the island and a one-time connection ticket (lot 1.7). */
export interface IslandJoinOptions {
  readonly islandId: string;
  readonly ticket: string;
}

/**
 * Application codes of the game connection, outside Colyseus' own ranges (4000-4003, 4010, 4210-4216):
 * matchmaking errors and WebSocket close codes alike.
 */
export const GAME_CODES = {
  /** The ticket is missing, expired, already used, or for another island: ask for a new one. */
  ticketRefused: 4301,
  /** Eight players are already on the island. */
  islandFull: 4302,
  /** The island is open in another process, or could not be loaded: retry shortly. */
  islandUnavailable: 4303,
  /** The room lost its lease (another process took over) or the server is restarting: reconnect. */
  roomClosed: 4304,
  /** The same character is already on the island (another tab or device). */
  alreadyHere: 4305,
  /** The player's access to the island was withdrawn (removed from its members). */
  accessRevoked: 4306,
} as const;

/**
 * Server → client: the island document, sent once on joining, without its field (`soil` and `crops` are
 * empty): the room's state shows the field as it stands, and changes.
 */
export const ISLAND_MESSAGE = 'island';

/**
 * Client → server: one movement input per fixed step (lot 2.5), numbered so the client can tell which of
 * its predictions the server has applied. Never a position: the server moves the character itself.
 */
export const MOVE_MESSAGE = 'move';
export interface MoveMessage extends MoveInput {
  readonly seq: number;
}

const AXIS = new Set([-1, 0, 1]);

/** A move message from the network, or null when anything about it is wrong. */
export function parseMoveMessage(value: unknown): MoveMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { seq, dx, dy, run } = value as Record<string, unknown>;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1 || seq > 0xffff_ffff) return null;
  if (typeof dx !== 'number' || !AXIS.has(dx) || typeof dy !== 'number' || !AXIS.has(dy)) return null;
  if (typeof run !== 'boolean') return null;
  return { seq, dx: dx as MoveInput['dx'], dy: dy as MoveInput['dy'], run };
}

/** Client → server: use the selected toolbar slot on a tile (lot 3.1). */
export const USE_MESSAGE = 'use';
/** Server → the requesting client: what became of a request (use, craft, move items). */
export const RESULT_MESSAGE = 'result';
export type RequestOutcome =
  | UseOutcome
  | CraftOutcome
  | ChestOutcome
  | ExtendOutcome
  | BuildOutcome
  | ClaimOutcome
  | SellOutcome
  | BuyOutcome
  | 'moved'
  | 'too-fast'
  | 'not-allowed';
export interface ResultMessage {
  readonly id: string;
  readonly outcome: RequestOutcome;
  /** The request had already been applied: this is its recorded outcome, nothing happened again. */
  readonly replayed: boolean;
  /** One more gathered or made by a skill's bonus (lot 5.3): the client celebrates it. */
  readonly bonus?: number;
}

/** Client → server: move items between two slots of one's own inventory (lot 3.2). */
export const MOVE_ITEMS_MESSAGE = 'move-items';
export interface MoveItemsRequest {
  readonly id: string;
  readonly from: number;
  readonly to: number;
  /** How many; the whole stack when absent. */
  readonly qty?: number;
}
/** Server → one client: their own inventory, after joining and after every change (private). */
export const INVENTORY_MESSAGE = 'inventory';
export interface InventoryMessage {
  readonly slots: readonly Slot[];
  /** The character's progression (phase 5): experience by skill, things found. */
  readonly progress: Progress;
  /** The character's Solins (phase 6). */
  readonly solins: number;
}

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
const COORDINATE = 10_000;

/** A move-items request from the network, or null when anything about it is wrong. */
export function parseMoveItems(value: unknown): MoveItemsRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, from, to, qty } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !REQUEST_ID.test(id)) return null;
  const slot = (n: unknown): n is number =>
    typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < INVENTORY_SLOTS;
  if (!slot(from) || !slot(to)) return null;
  if (qty === undefined) return { id, from, to };
  if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > 999) return null;
  return { id, from, to, qty };
}

/**
 * Server → every client: things picked up from the ground (lot 4.9), each by whom (their seat), so that
 * everyone sees it fly to the right character; the state then shows it gone, or what is left of it.
 */
export const PICKED_MESSAGE = 'picked';
export interface PickedMessage {
  readonly picks: readonly {
    readonly drop: string;
    /** The seat (session) of the character who picked it up. */
    readonly by: string;
    readonly item: string;
    readonly qty: number;
    /** What is left of it on the ground (0: it is gone). */
    readonly left: number;
  }[];
}

/** Server → a client: its role and permissions on the island, on joining and when they change (lot 3.7). */
export const ROLE_MESSAGE = 'role';
export interface RoleMessage {
  readonly role: IslandRole;
  readonly permissions: number;
}

/** Client → server: make a recipe at a station of the island (lot 3.5). */
/**
 * Extensions (phase 4). Client → server: add a module at (mx, my); the result comes as a RESULT_MESSAGE.
 * Server → every client: the island's new shape (its modules and sea decor) once a module was added.
 */
export const EXTEND_MESSAGE = 'extend';
export const ISLAND_SHAPE_MESSAGE = 'island-shape';
export interface IslandShapeMessage {
  readonly modules: IslandDocument['modules'];
  readonly decor: IslandDocument['decor'];
}

/** An extension request from the network, or null when anything about it is wrong. */
export function parseExtendRequest(value: unknown): ExtendRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, mx, my } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !REQUEST_ID.test(id)) return null;
  if (!Number.isInteger(mx) || !Number.isInteger(my) || Math.abs(mx as number) > 64 || Math.abs(my as number) > 64)
    return null;
  return { id, mx: mx as number, my: my as number };
}

/**
 * Build mode (lot 4.4). Client → server: place an object from the bag, move a placed object (one gesture),
 * or take one back into the bag; the result comes as a RESULT_MESSAGE, the objects with the room's state.
 */
export const BUILD_MESSAGE = 'build';
/** A build request from the network, or null when anything about it is wrong. */
export function parseBuildRequest(value: unknown): BuildRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, kind, item, object, from, x, y, def } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !REQUEST_ID.test(id)) return null;
  const tile = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && Math.abs(n) <= COORDINATE;
  const named = (s: unknown): s is string => typeof s === 'string' && IDENTIFIER.test(s);
  // Which way it faces (lot 4.5): absent, or a well-formed identifier.
  if (def !== undefined && !named(def)) return null;
  const facing = def === undefined ? {} : { def };
  if (kind === 'place') return named(item) && tile(x) && tile(y) ? { id, kind, item, x, y, ...facing } : null;
  if (kind === 'take') return named(object) ? { id, kind, object } : null;
  if (kind !== 'move' || !named(object) || !tile(x) || !tile(y)) return null;
  if (typeof from !== 'object' || from === null) return null;
  const { x: fx, y: fy } = from as Record<string, unknown>;
  return tile(fx) && tile(fy) ? { id, kind, object, from: { x: fx, y: fy }, x, y, ...facing } : null;
}
/** Client → server: receive the reward of a letter whose goal is reached (lot 5.5). */
/** Server → client, on arrival: the server's time, so that every player sees the same hour (lot 5.7). */
export const CLOCK_MESSAGE = 'clock';
export interface ClockMessage {
  readonly now: number;
}
export const CLAIM_MESSAGE = 'claim';
/** Client → server: wear the title of an achievement reached, or none (lot 5.6). */
export const TITLE_MESSAGE = 'title';
export const CRAFT_MESSAGE = 'craft';
/** Content identifiers ("recipe.planks") and object identifiers (UUIDs), as they may come from a client. */
const IDENTIFIER = /^[A-Za-z0-9._-]{1,64}$/;

/** A craft request from the network, or null when anything about it is wrong. */
export function parseCraftRequest(value: unknown): CraftRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, station, recipe } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !REQUEST_ID.test(id)) return null;
  if (typeof station !== 'string' || !IDENTIFIER.test(station)) return null;
  if (typeof recipe !== 'string' || !IDENTIFIER.test(recipe)) return null;
  return { id, station, recipe };
}

/**
 * Chests (lot 3.6). Client → server: open one within reach (its contents are then sent, and sent again on
 * every change while it stays open), close it, and move items between the bag and it.
 */
export const CHEST_OPEN_MESSAGE = 'chest-open';
export const CHEST_CLOSE_MESSAGE = 'chest-close';
export const CHEST_MOVE_MESSAGE = 'chest-move';
/** Server → the clients that opened it: what a chest holds; `slots` null when it is gone or out of reach. */
export const CHEST_CONTENTS_MESSAGE = 'chest-contents';
export interface ChestContentsMessage {
  readonly chest: string;
  readonly slots: readonly Slot[] | null;
}
/** The largest chest: indices of a move run over the character's slots then the chest's. */
const MAX_STORAGE = 64;

/** The chest an open or close message names, or null. */
export function parseChestId(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const { chest } = value as Record<string, unknown>;
  return typeof chest === 'string' && IDENTIFIER.test(chest) ? chest : null;
}

/** A move between the bag and a chest from the network, or null when anything about it is wrong. */
export function parseChestMove(value: unknown): ChestMoveRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, chest, from, to, qty } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !REQUEST_ID.test(id)) return null;
  if (typeof chest !== 'string' || !IDENTIFIER.test(chest)) return null;
  for (const n of [from, to, qty]) if (typeof n !== 'number' || !Number.isInteger(n)) return null;
  const limit = INVENTORY_SLOTS + MAX_STORAGE;
  const [f, t, q] = [from, to, qty] as number[];
  if (f === undefined || t === undefined || q === undefined) return null;
  if (f < 0 || f >= limit || t < 0 || t >= limit || f === t || q < 1 || q > 999) return null;
  return { id, chest, from: f, to: t, qty: q };
}

/** A use request from the network, or null when anything about it is wrong. */
export function parseUseRequest(value: unknown): UseRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, x, y, slot } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !REQUEST_ID.test(id)) return null;
  for (const n of [x, y, slot]) if (typeof n !== 'number' || !Number.isInteger(n)) return null;
  const [tx, ty, s] = [x, y, slot] as number[];
  if (Math.abs(tx ?? 0) > COORDINATE || Math.abs(ty ?? 0) > COORDINATE) return null;
  return { id, x: tx ?? 0, y: ty ?? 0, slot: s ?? 0 };
}
