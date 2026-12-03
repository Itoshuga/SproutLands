// A session on an island (lot 2.4): ticket from the API, then the Colyseus room behind /game. A dropped
// connection is resumed with the reconnection token while the server keeps the place (30 s), then with a
// fresh ticket; the state of every present character arrives as patches, and movement inputs leave as
// messages (lot 2.5). In development, `?net=150,2` simulates latency and loss in both directions.
import { Client, type Room } from '@colyseus/sdk';
import {
  type CharacterAction,
  CHARACTER_ACTIONS,
  type Direction,
  DIRECTIONS,
  GAME_CODES,
  GAME_PATH,
  ISLAND_MESSAGE,
  ISLAND_ROOM,
  type IslandDocument,
  type Motion,
  MOTIONS,
  INVENTORY_MESSAGE,
  SELL_MESSAGE,
  type SellRequest,
  BUY_MESSAGE,
  type BuyRequest,
  type InventoryMessage,
  MOVE_ITEMS_MESSAGE,
  CLAIM_MESSAGE,
  CLOCK_MESSAGE,
  type ClockMessage,
  TITLE_MESSAGE,
  LOOK_MESSAGE,
  decodeLook,
  type Look,
  type ClaimRequest,
  CRAFT_MESSAGE,
  type CraftRequest,
  CHEST_CLOSE_MESSAGE,
  CHEST_CONTENTS_MESSAGE,
  CHEST_MOVE_MESSAGE,
  CHEST_OPEN_MESSAGE,
  type ChestContentsMessage,
  type ChestMoveRequest,
  PICKED_MESSAGE,
  type PickedMessage,
  ROLE_MESSAGE,
  ISLAND_SHAPE_MESSAGE,
  type IslandShapeMessage,
  EXTEND_MESSAGE,
  type ExtendRequest,
  BUILD_MESSAGE,
  type BuildRequest,
  type RoleMessage,
  MOVE_MESSAGE,
  type MoveItemsRequest,
  type MoveMessage,
  type Progress,
  type Slot,
  USE_MESSAGE,
  RESULT_MESSAGE,
  type UseRequest,
  type ResultMessage,
} from '@cozy/shared';
import type { ShownDrop } from '../world/drops.ts';
import type { ShownCrop, ShownSoil } from '../world/farm.ts';
import type { ShownObject } from '../world/objects.ts';
import type { ShownResource } from '../world/resources.ts';
import { DelayLine, netConditionsFromUrl } from './net-conditions.ts';

export interface PresentCharacter {
  readonly name: string;
  /** Feet position in sixteenths of a source pixel. */
  readonly x: number;
  readonly y: number;
  readonly facing: Direction;
  readonly motion: Motion;
  /** Number of the last movement input the server received from this character. */
  readonly seq: number;
  /** The last thing the character did, and how many things so far (a change means a new action). */
  readonly act: CharacterAction | undefined;
  readonly acts: number;
  /** The achievement whose title the character wears (lot 5.6); empty for none. */
  readonly title?: string;
  /** The look worn (lot 5.8b). */
  readonly look: Look;
}

export type SessionFailure = 'signed-out' | 'full' | 'unavailable' | 'ticket' | 'already-here' | 'revoked';

export interface IslandSessionEvents {
  /** Called on every state patch with the characters on the island, keyed by session. */
  onCharacters(characters: ReadonlyMap<string, PresentCharacter>, mine: string): void;
  /** The natural resources as the server shows them, each time one changes. */
  onResources(resources: readonly ShownResource[]): void;
  /** The tilled soil and the crops as the server shows them, each time something there changes. */
  onFarm(soil: readonly ShownSoil[], crops: readonly ShownCrop[]): void;
  /** The placed objects as the server shows them, each time one is placed or taken. */
  onObjects(objects: readonly ShownObject[]): void;
  /** The server's time, on arrival (lot 5.7). */
  onClock(now: number): void;
  /**
   * What lies on the ground as the server shows it, each time something falls or is picked up (lot 4.9);
   * `arrival`: the first time in this room, what was already lying there.
   */
  onDrops(drops: readonly ShownDrop[], arrival: boolean): void;
  /** Things picked up from the ground, each by whom (their seat): they fly to that character. */
  onPicked(message: PickedMessage): void;
  /** What a chest the player opened holds (null: gone, or out of reach). */
  onChestContents(message: ChestContentsMessage): void;
  /** The island's new shape, once a module was added (phase 4). */
  onShape(message: IslandShapeMessage): void;
  /** The player's role and permissions here, on arrival and when they change (lot 3.7). */
  onRole(message: RoleMessage): void;
  /** The player's own slots, after joining and after each change. */
  /** The character's bag, and their progression (phase 5: shown by the screens of lots 5.2 and 5.3). */
  onInventory(slots: readonly Slot[], progress: Progress, solins: number): void;
  /** The answer to a use request. */
  onUseResult(result: ResultMessage): void;
  /** The connection dropped: a reconnection is under way. */
  onReconnecting(): void;
  /** The connection is back. */
  onReconnected(): void;
  /** The session ended without the player asking: back to the home menu. */
  onLost(reason: SessionFailure): void;
}

export interface IslandSession {
  readonly island: IslandDocument;
  /** Sends one movement input (dropped while the connection is down: the prediction is reset after). */
  move(message: MoveMessage): void;
  /** Sends a use request (sent again by the caller after a reconnection, with the same id). */
  use(request: UseRequest): void;
  /** Moves items between two slots of the player's inventory. */
  moveItems(request: MoveItemsRequest): void;
  craft(request: CraftRequest): void;
  /** Sells at the merchant's crate (lot 6.3). */
  sell(request: SellRequest): void;
  /** Buys at the merchant's counter (lot 6.4). */
  buy(request: BuyRequest): void;
  /** Receive a letter's reward (lot 5.5). */
  claim(request: ClaimRequest): void;
  /** Wear the title of an achievement reached, or none (lot 5.6). */
  setTitle(title: string | null): void;
  /** Wear a look among the cosmetics earned (lot 5.8b); the server checks it. */
  setLook(look: Look): void;
  /** Asks to extend the island (phase 4); the result comes with the other results. */
  extend(request: ExtendRequest): void;
  /** Places, moves or takes back an object in build mode (lot 4.4). */
  build(request: BuildRequest): void;
  chestOpen(chest: string): void;
  chestClose(chest: string): void;
  chestMove(request: ChestMoveRequest): void;
  leave(): Promise<void>;
}

const CONSENTED = 4000; // Colyseus: the client left on purpose
const RECONNECT_WINDOW_MS = 30_000;
/**
 * The SDK's own reconnection (lot 3.8): same session and seat, retried with a growing delay (200 ms, 400 ms…
 * up to 5 s), 10 attempts ≈ 31 s, the time the server keeps a dropped player's place.
 */
const SDK_RETRIES = 10;

async function requestTicket(islandId: string): Promise<{ ticket: string } | { failure: SessionFailure }> {
  const response = await fetch('/api/game/ticket', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ islandId }),
    credentials: 'same-origin',
  }).catch(() => null);
  if (!response) return { failure: 'unavailable' };
  if (response.status === 401) return { failure: 'signed-out' };
  if (!response.ok) return { failure: 'unavailable' };
  return { ticket: ((await response.json()) as { ticket: string }).ticket };
}

const failureOf = (error: unknown): SessionFailure => {
  const code = (error as { code?: number } | null)?.code;
  if (code === GAME_CODES.islandFull) return 'full';
  if (code === GAME_CODES.ticketRefused) return 'ticket';
  if (code === GAME_CODES.alreadyHere) return 'already-here';
  return 'unavailable';
};

interface StatePlayer {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly facing: number;
  readonly motion: number;
  readonly seq: number;
  readonly act: number;
  readonly acts: number;
  /** The achievement whose title the character wears (lot 5.6); empty for none. */
  readonly title?: string;
  /** The look worn (lot 5.8b), "fur.collar.hat"; empty for the first look. */
  readonly look?: string;
}
interface StateResource {
  readonly def: string;
  readonly hits: number;
  readonly x: number;
  readonly y: number;
  readonly present: boolean;
  /** The side it fell to once felled (lot 4.9); absent from a server before it. */
  readonly fall?: number;
  /** A fruit tree bearing its fruit (lot 4.10); absent from a server before it. */
  readonly fruit?: boolean;
}
interface StateResources {
  forEach(callback: (value: StateResource, key: string) => void): void;
}
/** The field is keyed by tile ("x,y"): a tilled tile is whether it is wet. */
interface StateCrop {
  readonly def: string;
  readonly stage: number;
  readonly ripe: boolean;
}
interface StateMap<T> {
  forEach(callback: (value: T, key: string) => void): void;
}
interface StatePlayers {
  forEach(callback: (value: StatePlayer, key: string) => void): void;
}

/** A tile from its key in the state ("x,y"). */
function tileOf(key: string): { x: number; y: number } {
  const comma = key.indexOf(',');
  return { x: Number(key.slice(0, comma)), y: Number(key.slice(comma + 1)) };
}

const characterOf = (p: StatePlayer): PresentCharacter => ({
  name: p.name,
  x: p.x,
  y: p.y,
  facing: DIRECTIONS[p.facing] ?? 'down',
  motion: MOTIONS[p.motion] ?? 'idle',
  seq: p.seq,
  act: CHARACTER_ACTIONS[p.act - 1],
  acts: p.acts,
  ...(p.title ? { title: p.title } : {}),
  look: decodeLook(p.look ?? ''),
});

/** Joins the island; resolves once the island document has arrived. */
export async function joinIsland(
  islandId: string,
  events: IslandSessionEvents,
): Promise<IslandSession | SessionFailure> {
  const client = new Client(`${location.origin}${GAME_PATH}`);
  const enter = async (): Promise<Room | SessionFailure> => {
    const result = await requestTicket(islandId);
    if ('failure' in result) return result.failure;
    return client.joinOrCreate(ISLAND_ROOM, { islandId, ticket: result.ticket }).catch(failureOf);
  };

  let room: Room;
  let leaving = false;
  let connected = false;
  const conditions = netConditionsFromUrl();
  // Everything that arrives goes through one ordered line (delayed when network conditions are simulated).
  const run = (deliver: () => void): void => deliver();
  const incoming = conditions ? new DelayLine<() => void>(conditions, run) : undefined;
  const receive = (deliver: () => void): void => (incoming ? incoming.push(deliver) : deliver());
  const sendNow = (send: () => void): void => {
    if (connected) send();
  };
  const outgoing = conditions ? new DelayLine<() => void>(conditions, sendNow) : undefined;
  const transmit = (send: () => void): void => (outgoing ? outgoing.push(send) : sendNow(send));
  let resourcesKey = '';
  let farmVersion = -1;
  let objectsKey = '';
  let dropsKey = '';
  let dropsVersion = -1;
  let dropsArrival = true;

  const watch = (current: Room): Promise<IslandDocument> => {
    room = current;
    connected = true;
    current.reconnection.maxRetries = SDK_RETRIES;
    // A drop: the SDK reconnects on its own, to the same seat. The player is told at once, and nothing is
    // sent meanwhile (the SDK would buffer 10 messages, dropping the oldest: inputs would push out actions,
    // which stay pending here and are sent again once back).
    current.onDrop(() => {
      connected = false;
      if (!leaving) events.onReconnecting();
    });
    current.onReconnect(() => {
      connected = true;
      events.onReconnected();
    });
    resourcesKey = '';
    farmVersion = -1;
    objectsKey = '';
    dropsKey = '';
    dropsVersion = -1;
    dropsArrival = true;
    current.onStateChange(
      (state: {
        players?: StatePlayers;
        resources?: StateResources;
        soil?: StateMap<boolean>;
        crops?: StateMap<StateCrop>;
        farmVersion?: number;
        objects?: StateMap<{ readonly def: string; readonly x: number; readonly y: number; readonly open: boolean }>;
        drops?: StateMap<Omit<ShownDrop, 'id'>>;
        dropsVersion?: number;
      }) => {
        const characters = new Map<string, PresentCharacter>();
        state.players?.forEach((value, key) => characters.set(key, characterOf(value)));
        const mine = current.sessionId;
        receive(() => events.onCharacters(characters, mine));
        // Resources change rarely: tell only when one did.
        const resources: ShownResource[] = [];
        state.resources?.forEach((r, id) =>
          resources.push({
            id,
            def: r.def,
            x: r.x,
            y: r.y,
            hits: r.hits,
            present: r.present,
            fall: r.fall ?? 0,
            fruit: r.fruit === true,
          }),
        );
        const key = resources
          .map((r) => `${r.id}:${r.present ? 1 : 0}:${r.hits}:${r.fall ?? 0}:${r.fruit ? 1 : 0}`)
          .join();
        if (key !== resourcesKey) {
          resourcesKey = key;
          receive(() => events.onResources(resources));
        }
        // The field too (soil wet or dry, crops at their stage), only when the server says it moved: a large
        // field is thousands of entries, not to be looked through at every patch.
        if (state.farmVersion !== undefined && state.farmVersion !== farmVersion) {
          farmVersion = state.farmVersion;
          const soil: ShownSoil[] = [];
          state.soil?.forEach((watered, key) => soil.push({ ...tileOf(key), watered }));
          const crops: ShownCrop[] = [];
          // A crop is known by its tile: one per tile, and the client needs no other identity.
          state.crops?.forEach((c, key) =>
            crops.push({ id: key, def: c.def, ...tileOf(key), stage: c.stage, ripe: c.ripe }),
          );
          receive(() => events.onFarm(soil, crops));
        }
        // Placed objects: a few hundred at most, told only when one changed.
        const objects: ShownObject[] = [];
        state.objects?.forEach((o, id) => objects.push({ id, def: o.def, x: o.x, y: o.y, open: o.open }));
        const placed = objects.map((o) => `${o.id}:${o.def}:${o.x}:${o.y}:${o.open ? 1 : 0}`).join();
        if (placed !== objectsKey) {
          objectsKey = placed;
          receive(() => events.onObjects(objects));
        }
        // What lies on the ground: told on arrival (lying there already), then when something fell or went;
        // looked through only when the server says it changed (hundreds of things, at every patch otherwise).
        // A server before its version is compared thing by thing.
        const dropsMoved = state.dropsVersion === undefined || state.dropsVersion !== dropsVersion;
        if (state.drops && (dropsMoved || dropsArrival)) {
          dropsVersion = state.dropsVersion ?? -1;
          const drops: ShownDrop[] = [];
          state.drops.forEach((d, id) =>
            drops.push({ id, item: d.item, qty: d.qty, x: d.x, y: d.y, ox: d.ox, oy: d.oy, delay: d.delay }),
          );
          const lying = drops.map((d) => `${d.id}:${d.qty}`).join();
          if (lying !== dropsKey || dropsArrival) {
            const arrival = dropsArrival;
            dropsKey = lying;
            dropsArrival = false;
            receive(() => events.onDrops(drops, arrival));
          }
        }
      },
    );
    current.onMessage(INVENTORY_MESSAGE, (message: InventoryMessage) =>
      receive(() => events.onInventory(message.slots, message.progress, message.solins)),
    );
    current.onMessage(RESULT_MESSAGE, (message: ResultMessage) => receive(() => events.onUseResult(message)));
    current.onMessage(ISLAND_SHAPE_MESSAGE, (message: IslandShapeMessage) => receive(() => events.onShape(message)));
    current.onMessage(CHEST_CONTENTS_MESSAGE, (message: ChestContentsMessage) =>
      receive(() => events.onChestContents(message)),
    );
    current.onMessage(ROLE_MESSAGE, (message: RoleMessage) => receive(() => events.onRole(message)));
    current.onMessage(CLOCK_MESSAGE, (message: ClockMessage) => receive(() => events.onClock(message.now)));
    current.onMessage(PICKED_MESSAGE, (message: PickedMessage) => receive(() => events.onPicked(message)));
    current.onLeave((code: number) => {
      connected = false;
      // Sent away because access was withdrawn: no coming back.
      if (code === GAME_CODES.accessRevoked) {
        leaving = true;
        events.onLost('revoked');
        return;
      }
      // The SDK gave up (the server restarted, the seat is gone): a fresh ticket, while there is time.
      if (!leaving && code !== CONSENTED) void rejoin();
    });
    return new Promise((resolve) => current.onMessage(ISLAND_MESSAGE, (doc: IslandDocument) => resolve(doc)));
  };

  /** After the SDK gave up: a fresh ticket and a new seat, for at most 30 s more. */
  const rejoin = async (): Promise<void> => {
    events.onReconnecting();
    const deadline = Date.now() + RECONNECT_WINDOW_MS;
    for (let attempt = 0; Date.now() < deadline && !leaving; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(4000, 500 * 2 ** attempt)));
      const next = await enter();
      if (typeof next !== 'string') {
        void watch(next);
        events.onReconnected();
        return;
      }
      if (next === 'signed-out' || next === 'full') return events.onLost(next);
    }
    if (!leaving) events.onLost('unavailable');
  };

  const first = await enter();
  if (typeof first === 'string') return first;
  const island = await watch(first);
  return {
    island,
    move(message) {
      transmit(() => room.send(MOVE_MESSAGE, message));
    },
    use(request) {
      transmit(() => room.send(USE_MESSAGE, request));
    },
    moveItems(request) {
      transmit(() => room.send(MOVE_ITEMS_MESSAGE, request));
    },
    buy(request) {
      transmit(() => room.send(BUY_MESSAGE, request));
    },
    sell(request) {
      transmit(() => room.send(SELL_MESSAGE, request));
    },
    craft(request) {
      transmit(() => room.send(CRAFT_MESSAGE, request));
    },
    claim(request) {
      transmit(() => room.send(CLAIM_MESSAGE, request));
    },
    setLook(look) {
      transmit(() => room.send(LOOK_MESSAGE, look));
    },
    setTitle(title) {
      transmit(() => room.send(TITLE_MESSAGE, { title }));
    },
    extend(request) {
      transmit(() => room.send(EXTEND_MESSAGE, request));
    },
    build(request) {
      transmit(() => room.send(BUILD_MESSAGE, request));
    },
    chestOpen(chest) {
      transmit(() => room.send(CHEST_OPEN_MESSAGE, { chest }));
    },
    chestClose(chest) {
      transmit(() => room.send(CHEST_CLOSE_MESSAGE, { chest }));
    },
    chestMove(request) {
      transmit(() => room.send(CHEST_MOVE_MESSAGE, request));
    },
    async leave() {
      leaving = true;
      await room.leave().catch(() => undefined);
    },
  };
}
