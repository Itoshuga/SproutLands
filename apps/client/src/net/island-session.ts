// A session on an island (lot 2.4): ticket from the API, then the Colyseus room behind /game. A dropped
// connection is resumed with the reconnection token while the server keeps the place (30 s), then with a
// fresh ticket; the state of every present character arrives as patches, and movement inputs leave as
// messages (lot 2.5). In development, `?net=150,2` simulates latency and loss in both directions.
import { Client, type Room } from '@colyseus/sdk';
import {
  type Direction,
  DIRECTIONS,
  GAME_CODES,
  GAME_PATH,
  ISLAND_MESSAGE,
  ISLAND_ROOM,
  type IslandDocument,
  type Motion,
  MOTIONS,
  MOVE_MESSAGE,
  type MoveMessage,
} from '@cozy/shared';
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
}

export type SessionFailure = 'signed-out' | 'full' | 'unavailable' | 'ticket' | 'already-here';

export interface IslandSessionEvents {
  /** Called on every state patch with the characters on the island, keyed by session. */
  onCharacters(characters: ReadonlyMap<string, PresentCharacter>, mine: string): void;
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
  leave(): Promise<void>;
}

const CONSENTED = 4000; // Colyseus: the client left on purpose
const RECONNECT_WINDOW_MS = 30_000;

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
}
interface StatePlayers {
  forEach(callback: (value: StatePlayer, key: string) => void): void;
}

const characterOf = (p: StatePlayer): PresentCharacter => ({
  name: p.name,
  x: p.x,
  y: p.y,
  facing: DIRECTIONS[p.facing] ?? 'down',
  motion: MOTIONS[p.motion] ?? 'idle',
  seq: p.seq,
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
  const deliverState = (update: { characters: Map<string, PresentCharacter>; mine: string }): void =>
    events.onCharacters(update.characters, update.mine);
  const incoming = conditions ? new DelayLine(conditions, deliverState) : undefined;
  const sendNow = (message: MoveMessage): void => {
    if (connected) room.send(MOVE_MESSAGE, message);
  };
  const outgoing = conditions ? new DelayLine(conditions, sendNow) : undefined;

  const watch = (current: Room): Promise<IslandDocument> => {
    room = current;
    connected = true;
    current.onStateChange((state: { players?: StatePlayers }) => {
      const characters = new Map<string, PresentCharacter>();
      state.players?.forEach((value, key) => characters.set(key, characterOf(value)));
      const update = { characters, mine: current.sessionId };
      if (incoming) incoming.push(update);
      else deliverState(update);
    });
    current.onLeave((code: number) => {
      connected = false;
      if (!leaving && code !== CONSENTED) void resume(current.reconnectionToken);
    });
    return new Promise((resolve) => current.onMessage(ISLAND_MESSAGE, (doc: IslandDocument) => resolve(doc)));
  };

  /** Reconnection token first (the place is kept), then a fresh ticket, for at most 30 s. */
  const resume = async (token: string): Promise<void> => {
    events.onReconnecting();
    const deadline = Date.now() + RECONNECT_WINDOW_MS;
    for (let attempt = 0; Date.now() < deadline && !leaving; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(4000, 500 * 2 ** attempt)));
      const back = await client.reconnect(token).catch(() => null);
      const next = back ?? (await enter());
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
      if (outgoing) outgoing.push(message);
      else sendNow(message);
    },
    async leave() {
      leaving = true;
      await room.leave().catch(() => undefined);
    },
  };
}
