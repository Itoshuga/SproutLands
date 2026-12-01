// The game server: Colyseus on its own port, in the same process as the API. Sharing the API's HTTP server
// would let Colyseus answer every route and add permissive CORS headers to the API's responses; a proxy
// joins both under one origin instead (/api and /game, ADR 0009).
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { matchMaker, Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { ISLAND_ROOM } from '@cozy/shared';
import { type IslandRoomDependencies, islandRoomClass, type RoomRegistry } from './island-room.ts';

export {
  type Admission,
  DEFAULT_TIMINGS,
  type IslandRoomDependencies,
  membersOnly,
  type RoomTimings,
  type SeatAuth,
} from './island-room.ts';

export interface GameServer {
  readonly port: number;
  /** Number of island rooms currently loaded in this process. */
  roomCount(): Promise<number>;
  /** Saves and unloads every room (final checkpoints, leases released), then stops listening. */
  close(): Promise<void>;
}

/**
 * `listenAccess` tells the game server when an island's members change (PostgreSQL notifications, lot
 * 3.7): its room, if loaded here, applies the change at once.
 */
export async function startGameServer(
  host: string,
  port: number,
  deps: IslandRoomDependencies & {
    readonly listenAccess?: (onChange: (islandId: string) => void) => Promise<() => Promise<void>>;
  },
): Promise<GameServer> {
  const http = createServer();
  const server = new Server({
    transport: new WebSocketTransport({ server: http, maxPayload: 4 * 1024 }),
    gracefullyShutdown: false, // the process entry point owns the signals and the shutdown order
    logger: { info: () => undefined, warn: deps.log, error: deps.log, debug: () => undefined },
  });
  const rooms: RoomRegistry = new Map();
  server.define(ISLAND_ROOM, islandRoomClass(deps, rooms)).filterBy(['islandId']);
  await server.listen(port, host);
  const stopListening = await deps.listenAccess?.((islandId) => {
    void rooms
      .get(islandId)
      ?.refreshAccess()
      .catch((error: unknown) => deps.log(`island ${islandId}: access not refreshed: ${String(error)}`));
  });
  return {
    port: (http.address() as AddressInfo).port,
    roomCount: async () => (await matchMaker.query({ name: ISLAND_ROOM })).length,
    close: async () => {
      await stopListening?.();
      await server.gracefullyShutdown(false);
    },
  };
}
