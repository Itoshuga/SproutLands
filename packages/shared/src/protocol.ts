// Contract of the game connection (lot 2.4), shared by the client and the server. The transport is
// Colyseus (ADR 0009): matchmaking over HTTP, then a WebSocket with binary state patches.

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
} as const;

/** Server → client: the island document, sent once on joining. */
export const ISLAND_MESSAGE = 'island';
