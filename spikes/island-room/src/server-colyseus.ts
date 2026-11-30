// Colyseus transport around the same IslandRoom core (lot 1.3, part 2). Positions travel as Colyseus
// schema state (binary delta patches at 10 Hz); actions are messages answered to the sender.
// Run as a child process by scripts/load.ts with TRANSPORT=colyseus semantics (IPC metrics, shutdown).
import { type Client, Room, Server } from '@colyseus/core';
import { type MapSchema, schema, t } from '@colyseus/schema';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { createDb } from './db.ts';
import { IslandRoom, MAX_PLAYERS } from './room.ts';

const PORT = Number(process.env['PORT'] ?? 2567);
const SCHEMA = process.env['SCHEMA'] ?? 'public';
const HOLDER = `colyseus-${process.pid}`;
const LEASE_TTL_MS = 15_000;
const CHECKPOINT_MS = 5_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;

const db = createDb(process.env['DATABASE_URL'] ?? '', SCHEMA);
const clock = { now: () => Date.now() };
const checkpointDurations: number[] = [];

const PlayerState = schema({ x: t.int16(), y: t.int16() }, 'PlayerState');
const IslandState = schema({ players: t.map(PlayerState) }, 'IslandState');

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;

class IslandColyseusRoom extends Room {
  override maxClients = MAX_PLAYERS;
  override patchRate = 100; // binary delta patches at 10 Hz
  private core: IslandRoom | undefined;
  private readonly characters = new Map<string, string>(); // sessionId -> character
  private timers: NodeJS.Timeout[] = [];

  override async onCreate(options: unknown): Promise<void> {
    const island = field(options, 'island');
    if (typeof island !== 'string' || !UUID.test(island)) throw new Error('invalid island');
    // Throws when another process still holds the lease (e.g. a crashed server): the client retries.
    const core = await IslandRoom.open(db, island, { holderId: HOLDER, clock, leaseTtlMs: LEASE_TTL_MS });
    this.core = core;
    this.setState(new IslandState());
    this.timers.push(
      setInterval(() => {
        const started = performance.now();
        core.checkpoint().then(
          () => checkpointDurations.push(performance.now() - started),
          (error: unknown) => console.error('checkpoint:', error instanceof Error ? error.message : error),
        );
      }, CHECKPOINT_MS),
      setInterval(() => void core.renew(), LEASE_TTL_MS / 3),
    );

    this.onMessage('move', (client: Client, message: unknown) => {
      const x = field(message, 'x');
      const y = field(message, 'y');
      const player = (this.state as { players: MapSchema<{ x: number; y: number }> }).players.get(client.sessionId);
      if (!player || !isFiniteNumber(x) || !isFiniteNumber(y)) return;
      player.x = Math.round(x);
      player.y = Math.round(y);
    });
    for (const kind of ['harvest', 'plant'] as const) {
      this.onMessage(kind, (client: Client, message: unknown) => {
        const id = field(message, 'id');
        const x = field(message, 'x');
        const y = field(message, 'y');
        const character = this.characters.get(client.sessionId);
        if (!character || typeof id !== 'string' || !REQUEST_ID.test(id) || !isFiniteNumber(x) || !isFiniteNumber(y))
          return;
        const result = kind === 'harvest' ? core.harvest(character, id, x, y) : core.plant(character, id, x, y, 2000);
        client.send('result', { id, ...result });
      });
    }
  }

  override async onJoin(client: Client, options: unknown): Promise<void> {
    const character = field(options, 'character');
    if (typeof character !== 'string' || !UUID.test(character) || !this.core) throw new Error('invalid character');
    await this.core.join(character);
    this.characters.set(client.sessionId, character);
    (this.state as { players: MapSchema<object> }).players.set(client.sessionId, new PlayerState());
  }

  override async onLeave(client: Client): Promise<void> {
    const character = this.characters.get(client.sessionId);
    this.characters.delete(client.sessionId);
    (this.state as { players: MapSchema<object> }).players.delete(client.sessionId);
    if (character) await this.core?.leave(character);
  }

  override async onDispose(): Promise<void> {
    for (const timer of this.timers) clearInterval(timer);
    await this.core?.close();
  }
}

const server = new Server({ transport: new WebSocketTransport({ maxPayload: 1024 }) });
server.define('island', IslandColyseusRoom).filterBy(['island']);
await server.listen(PORT, '127.0.0.1');
process.send?.({ type: 'ready' });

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
    checkpointMs: checkpointDurations.splice(0),
  });
  lastCpu = process.cpuUsage();
  lastTime = now;
}, 1000).unref();

process.on('message', (message) => {
  if (message !== 'shutdown') return;
  void (async () => {
    await server.gracefullyShutdown(false);
    await db.end();
    process.send?.({ type: 'stopped' });
    process.exit(0);
  })();
});
