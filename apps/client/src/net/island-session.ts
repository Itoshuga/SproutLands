// A session on an island (lot 2.4): ticket from the API, then the Colyseus room behind /game. A dropped
// connection is resumed with the reconnection token while the server keeps the place (30 s), then with a
// fresh ticket; the state of every present character arrives as patches.
import { Client, type Room } from '@colyseus/sdk';
import { GAME_CODES, GAME_PATH, ISLAND_MESSAGE, ISLAND_ROOM, type IslandDocument } from '@cozy/shared';

export interface PresentCharacter {
  readonly name: string;
  readonly x: number;
  readonly y: number;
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

interface StatePlayers {
  forEach(callback: (value: PresentCharacter, key: string) => void): void;
}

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
  const watch = (current: Room): Promise<IslandDocument> => {
    room = current;
    current.onStateChange((state: { players?: StatePlayers }) => {
      const characters = new Map<string, PresentCharacter>();
      state.players?.forEach((value, key) => characters.set(key, { name: value.name, x: value.x, y: value.y }));
      events.onCharacters(characters, current.sessionId);
    });
    current.onLeave((code: number) => {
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
    async leave() {
      leaving = true;
      await room.leave().catch(() => undefined);
    },
  };
}
