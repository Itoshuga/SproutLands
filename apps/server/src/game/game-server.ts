// The game server: Colyseus on its own port, in the same process as the API. Sharing the API's HTTP server
// would let Colyseus answer every route and add permissive CORS headers to the API's responses; a proxy
// joins both under one origin instead (/api and /game, ADR 0009).
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { matchMaker, Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { ISLAND_ROOM } from '@cozy/shared';
import { type IslandRoomDependencies, islandRoomClass } from './island-room.ts';

export {
  type Admission,
  DEFAULT_TIMINGS,
  type IslandRoomDependencies,
  ownerOnly,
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

export async function startGameServer(host: string, port: number, deps: IslandRoomDependencies): Promise<GameServer> {
  const http = createServer();
  const server = new Server({
    transport: new WebSocketTransport({ server: http, maxPayload: 4 * 1024 }),
    gracefullyShutdown: false, // the process entry point owns the signals and the shutdown order
    logger: { info: () => undefined, warn: deps.log, error: deps.log, debug: () => undefined },
  });
  server.define(ISLAND_ROOM, islandRoomClass(deps)).filterBy(['islandId']);
  await server.listen(port, host);
  return {
    port: (http.address() as AddressInfo).port,
    roomCount: async () => (await matchMaker.query({ name: ISLAND_ROOM })).length,
    close: () => server.gracefullyShutdown(false),
  };
}
