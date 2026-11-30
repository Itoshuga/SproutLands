// Minimal WebSocket transport around IslandRoom (lot 1.3 baseline for the Colyseus comparison).
// Run as a child process by scripts/load.ts: configuration comes from the environment, metrics and
// lifecycle go through the IPC channel.
import { WebSocketServer, type WebSocket } from 'ws';
import { createDb } from './db.ts';
import { type ClientMessage, parseClientMessage, type ServerMessage } from './protocol.ts';
import { IslandRoom, RoomUnavailableError } from './room.ts';

const PORT = Number(process.env['PORT'] ?? 2567);
const SCHEMA = process.env['SCHEMA'] ?? 'public';
const HOLDER = `ws-${process.pid}`;
const LEASE_TTL_MS = 15_000;
const CHECKPOINT_MS = 5_000; // tier B durability window (ADR 0004)
const BROADCAST_MS = 100; // positions at 10 Hz
const RATE = { perSecond: 40, burst: 80 };

const db = createDb(process.env['DATABASE_URL'] ?? '', SCHEMA);
const clock = { now: () => Date.now() };
const rooms = new Map<string, Promise<IslandRoom>>();
const members = new Map<string, Map<string, Connection>>(); // island -> character -> connection
const checkpointDurations: number[] = [];

interface Connection {
  readonly socket: WebSocket;
  island?: string;
  character?: string;
  x: number;
  y: number;
  tokens: number;
  lastRefill: number;
}

const send = (socket: WebSocket, message: ServerMessage): void => {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
};

function roomFor(islandId: string): Promise<IslandRoom> {
  let room = rooms.get(islandId);
  if (!room) {
    room = IslandRoom.open(db, islandId, { holderId: HOLDER, clock, leaseTtlMs: LEASE_TTL_MS });
    rooms.set(islandId, room);
    room.then(startRoomTimers, () => rooms.delete(islandId));
  }
  return room;
}

function startRoomTimers(room: IslandRoom): void {
  const save = setInterval(() => {
    const started = performance.now();
    room.checkpoint().then(
      () => checkpointDurations.push(performance.now() - started),
      (error: unknown) => console.error(`checkpoint ${room.islandId}:`, error instanceof Error ? error.message : error),
    );
  }, CHECKPOINT_MS);
  const renew = setInterval(() => void room.renew(), LEASE_TTL_MS / 3);
  const broadcast = setInterval(() => {
    const connections = [...(members.get(room.islandId)?.values() ?? [])];
    const positions: [string, number, number][] = connections.map((c) => [c.character ?? '', c.x, c.y]);
    for (const c of connections) send(c.socket, { t: 'positions', p: positions });
  }, BROADCAST_MS);
  const stop = setInterval(() => {
    if (!room.isClosed) return;
    for (const timer of [save, renew, broadcast, stop]) clearInterval(timer);
  }, 1000);
}

function allow(connection: Connection): boolean {
  const now = performance.now();
  connection.tokens = Math.min(RATE.burst, connection.tokens + ((now - connection.lastRefill) / 1000) * RATE.perSecond);
  connection.lastRefill = now;
  if (connection.tokens < 1) return false;
  connection.tokens -= 1;
  return true;
}

async function handle(connection: Connection, message: ClientMessage): Promise<void> {
  if (message.t === 'join') {
    if (connection.character) return;
    try {
      const room = await roomFor(message.island);
      const inventory = await room.join(message.character);
      connection.island = message.island;
      connection.character = message.character;
      const islandMembers = members.get(message.island) ?? new Map<string, Connection>();
      islandMembers.set(message.character, connection);
      members.set(message.island, islandMembers);
      send(connection.socket, { t: 'joined', inventory });
    } catch (error) {
      const reason = error instanceof RoomUnavailableError ? error.message : 'internal error';
      send(connection.socket, { t: 'error', message: reason });
    }
    return;
  }
  if (!connection.island || !connection.character) return;
  const room = await roomFor(connection.island);
  switch (message.t) {
    case 'move':
      connection.x = message.x;
      connection.y = message.y;
      break;
    case 'harvest':
      send(connection.socket, {
        t: 'result',
        id: message.id,
        ...room.harvest(connection.character, message.id, message.x, message.y),
      });
      break;
    case 'plant':
      send(connection.socket, {
        t: 'result',
        id: message.id,
        ...room.plant(connection.character, message.id, message.x, message.y, 2000),
      });
      break;
  }
}

const server = new WebSocketServer({ port: PORT, maxPayload: 1024 });
server.on('connection', (socket) => {
  const connection: Connection = { socket, x: 0, y: 0, tokens: RATE.burst, lastRefill: performance.now() };
  socket.on('message', (data, isBinary) => {
    if (!allow(connection)) {
      socket.close(4008, 'rate limit');
      return;
    }
    const text = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? Buffer.from(data) : data;
    const message = isBinary ? null : parseClientMessage(text.toString('utf8'));
    if (!message) {
      socket.close(4000, 'invalid message');
      return;
    }
    handle(connection, message).catch((error: unknown) => console.error('handler failed:', error));
  });
  socket.on('close', () => {
    const { island, character } = connection;
    if (!island || !character) return;
    members.get(island)?.delete(character);
    void roomFor(island).then((room) => room.leave(character));
  });
});

async function shutdown(): Promise<void> {
  server.close();
  for (const room of rooms.values()) await (await room).close();
  await db.end();
  process.send?.({ type: 'stopped' });
  process.exit(0);
}

let lastCpu = process.cpuUsage();
let lastTime = performance.now();
setInterval(() => {
  const cpu = process.cpuUsage(lastCpu);
  const now = performance.now();
  const memory = process.memoryUsage();
  process.send?.({
    type: 'metrics',
    rssMb: memory.rss / 1048576,
    heapMb: memory.heapUsed / 1048576,
    cpuPercent: ((cpu.user + cpu.system) / 1000 / (now - lastTime)) * 100,
    rooms: rooms.size,
    connections: server.clients.size,
    checkpointMs: checkpointDurations.splice(0),
  });
  lastCpu = process.cpuUsage();
  lastTime = now;
}, 1000).unref();

process.on('message', (message) => {
  if (message === 'shutdown') void shutdown();
});
server.on('listening', () => process.send?.({ type: 'ready' }));
