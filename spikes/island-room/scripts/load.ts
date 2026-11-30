// Load test of the WebSocket island server: N islands x 8 bots, then an end-to-end conservation check.
// Usage: docker compose up -d --wait && pnpm --filter @cozy/spike-island-room load [-- --islands 10 --seconds 30 --crash]
// With --crash the server is killed (SIGKILL) halfway, a new one is started, and the bots reconnect.
import { type ChildProcess, fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { createDb, dropSchema, migrate } from '../src/db.ts';
import type { ServerMessage } from '../src/protocol.ts';
import { MAX_PLAYERS } from '../src/room.ts';
import { createIsland, ISLAND_SIZE } from '../src/store.ts';

const arg = (name: string, fallback: number): number => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : fallback;
};
const ISLANDS = arg('islands', 10);
const SECONDS = arg('seconds', 30);
const CRASH = process.argv.includes('--crash');
const TRANSPORT = process.argv.includes('--colyseus') ? 'colyseus' : 'ws';
const CHECKPOINT_MS = 5_000; // must match server-ws.ts
const PORT = 2567 + Math.floor(Math.random() * 1000);
const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is required (see .env.example)');
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const schema = `load_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const db = createDb(url, schema);
await migrate(db, schema);
const islands = await Promise.all(Array.from({ length: ISLANDS }, () => createIsland(db, randomUUID(), Date.now())));

// --------------------------------------------------------------------------------------- server
interface Metrics {
  type: 'metrics';
  rssMb: number;
  heapMb: number;
  cpuPercent: number;
  checkpointMs: number[];
}
const samples: Metrics[] = [];
async function startServer(): Promise<ChildProcess> {
  const child = fork(fileURLToPath(new URL(`../src/server-${TRANSPORT}.ts`, import.meta.url)), {
    env: { ...process.env, PORT: String(PORT), SCHEMA: schema },
  });
  child.on('message', (m: Metrics) => {
    if (m.type === 'metrics') samples.push(m);
  });
  await new Promise<void>((resolve) => child.on('message', (m: { type: string }) => m.type === 'ready' && resolve()));
  return child;
}
let server = await startServer();
await sleep(1500);
const idle = samples.at(-1);

// ----------------------------------------------------------------------------------------- bots
const rtts: number[] = [];
const confirmedHarvestTimes: number[] = [];
let refused = 0;
let bytesReceived = 0;
let stopping = false;
const characters: string[] = [];
const joined = new Set<string>();

function bot(island: string): Promise<void> {
  const character = randomUUID();
  characters.push(character);
  const pending = new Map<string, { sent: number; kind: string }>();
  let socket: WebSocket | undefined;
  let x = Math.random() * 160;
  let y = Math.random() * 160;
  let n = 0;
  let firstJoin: (() => void) | undefined;
  const firstJoined = new Promise<void>((resolve) => (firstJoin = resolve));

  const connect = (): void => {
    const s = new WebSocket(`ws://127.0.0.1:${PORT}`);
    socket = s;
    s.on('open', () => s.send(JSON.stringify({ t: 'join', island, character })));
    s.on('error', () => undefined); // reconnection is driven by 'close'
    s.on('close', () => {
      joined.delete(character);
      pending.clear();
      if (!stopping) setTimeout(connect, 500);
    });
    s.on('message', (data: Buffer) => {
      bytesReceived += data.length;
      const message = JSON.parse(data.toString('utf8')) as ServerMessage;
      if (message.t === 'joined') {
        joined.add(character);
        firstJoin?.();
      } else if (message.t === 'error') {
        s.close(); // island still held by the dead server's lease: retry until it expires
      } else if (message.t === 'result') {
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        rtts.push(performance.now() - request.sent);
        if (message.ok && request.kind === 'harvest') confirmedHarvestTimes.push(performance.now());
        if (!message.ok) refused++;
      }
    });
  };
  const ready = (): boolean => socket?.readyState === WebSocket.OPEN && joined.has(character);
  setInterval(() => {
    if (!ready()) return;
    x = Math.max(0, Math.min(160, x + (Math.random() - 0.5) * 8));
    y = Math.max(0, Math.min(160, y + (Math.random() - 0.5) * 8));
    socket?.send(JSON.stringify({ t: 'move', x, y }));
  }, 100);
  setInterval(() => {
    if (!ready()) return;
    const kind = n % 2 === 0 ? 'harvest' : 'plant';
    const id = `${kind}-${n++}`;
    pending.set(id, { sent: performance.now(), kind });
    const cell = Math.floor(Math.random() * ISLAND_SIZE * ISLAND_SIZE);
    socket?.send(JSON.stringify({ t: kind, id, x: cell % ISLAND_SIZE, y: Math.floor(cell / ISLAND_SIZE) }));
  }, 1000);
  connect();
  return firstJoined;
}

// The Colyseus SDK captures globalThis.WebSocket when imported: count received bytes through a subclass.
const NativeWebSocket = globalThis.WebSocket;
globalThis.WebSocket = class CountingWebSocket extends NativeWebSocket {
  constructor(...args: ConstructorParameters<typeof NativeWebSocket>) {
    super(...args);
    this.addEventListener('message', (event: MessageEvent) => {
      const data: unknown = event.data;
      if (data instanceof ArrayBuffer) bytesReceived += data.byteLength;
      else if (typeof data === 'string') bytesReceived += Buffer.byteLength(data);
    });
  }
};
const { Client } = await import('@colyseus/sdk');

function colyseusBot(island: string): Promise<void> {
  const character = randomUUID();
  characters.push(character);
  const pending = new Map<string, { sent: number; kind: string }>();
  let room: Awaited<ReturnType<InstanceType<typeof Client>['joinOrCreate']>> | undefined;
  let x = Math.random() * 160;
  let y = Math.random() * 160;
  let n = 0;
  let firstJoin: (() => void) | undefined;
  const firstJoined = new Promise<void>((resolve) => (firstJoin = resolve));
  const retry = (): void => {
    if (!stopping) setTimeout(() => void connect(), 500);
  };
  const connect = async (): Promise<void> => {
    try {
      const joinedRoom = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate('island', { island, character });
      room = joinedRoom;
      joined.add(character);
      firstJoin?.();
      joinedRoom.onMessage('result', (message: { id: string; ok: boolean }) => {
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        rtts.push(performance.now() - request.sent);
        if (message.ok && request.kind === 'harvest') confirmedHarvestTimes.push(performance.now());
        if (!message.ok) refused++;
      });
      joinedRoom.onLeave(() => {
        joined.delete(character);
        pending.clear();
        room = undefined;
        retry();
      });
    } catch {
      retry(); // island still held by a crashed server's lease, or room being created elsewhere
    }
  };
  setInterval(() => {
    if (!room || !joined.has(character)) return;
    x = Math.max(0, Math.min(160, x + (Math.random() - 0.5) * 8));
    y = Math.max(0, Math.min(160, y + (Math.random() - 0.5) * 8));
    room.send('move', { x, y });
  }, 100);
  setInterval(() => {
    if (!room || !joined.has(character)) return;
    const kind = n % 2 === 0 ? 'harvest' : 'plant';
    const id = `${kind}-${n++}`;
    pending.set(id, { sent: performance.now(), kind });
    const cell = Math.floor(Math.random() * ISLAND_SIZE * ISLAND_SIZE);
    room.send(kind, { id, x: cell % ISLAND_SIZE, y: Math.floor(cell / ISLAND_SIZE) });
  }, 1000);
  void connect();
  return firstJoined;
}

const joinStarted = performance.now();
await Promise.all(
  islands.flatMap((island) =>
    Array.from({ length: MAX_PLAYERS }, () => (TRANSPORT === 'colyseus' ? colyseusBot(island) : bot(island))),
  ),
);
const joinMs = performance.now() - joinStarted;
const bytesAtStart = bytesReceived;
const samplesAtStart = samples.length;

let crash: { atMs: number; recoveredAfterMs: number; harvestsInLastWindow: number } | undefined;
if (CRASH) {
  // Random phase within the checkpoint period: a crash right after a checkpoint loses nothing, one right
  // before it loses the whole period. Sampling the phase avoids measuring only one end of that range.
  await sleep((SECONDS * 1000) / 2 + Math.random() * CHECKPOINT_MS);
  const crashAt = performance.now();
  server.kill('SIGKILL'); // no final checkpoint, leases left to expire
  // Every player is disconnected now, even if a client library has not noticed yet (Colyseus SDK
  // reconnection attempts delay its onLeave): recovery counts only fresh joins.
  joined.clear();
  server = await startServer();
  while (joined.size < characters.length) await sleep(100);
  crash = {
    atMs: Math.round(crashAt),
    recoveredAfterMs: Math.round(performance.now() - crashAt),
    // Upper bound of what the crash may lose: harvests confirmed since one checkpoint period before it.
    harvestsInLastWindow: confirmedHarvestTimes.filter((t) => t > crashAt - CHECKPOINT_MS - 500 && t <= crashAt).length,
  };
  await sleep((SECONDS * 1000) / 2);
} else {
  await sleep(SECONDS * 1000);
}
const loaded = samples.slice(samplesAtStart);
const bytesDuringLoad = bytesReceived - bytesAtStart;

// Stop: bots leave (their final inventories are checkpointed), then the server closes every room.
stopping = true;
await sleep(200);
for (const character of characters) joined.delete(character);
const stopped = new Promise<void>((resolve) =>
  server.on('message', (m: { type: string }) => m.type === 'stopped' && resolve()),
);
server.send('shutdown');
await stopped;

const { rows } = await db.query<{ total: string | null }>(
  `SELECT sum((inventory->>'crop.carrot')::int) AS total FROM character_state WHERE character_id = ANY($1::uuid[])`,
  [characters],
);
const persisted = Number(rows[0]?.total ?? 0);
await dropSchema(db, schema);
await db.end();

const confirmed = confirmedHarvestTimes.length;
const lost = confirmed - persisted;
const sorted = [...rtts].sort((a, b) => a - b);
const pct = (p: number): number =>
  Math.round((sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0) * 100) / 100;
const avg = (values: number[]): number =>
  Math.round((values.reduce((s, v) => s + v, 0) / Math.max(1, values.length)) * 100) / 100;
const checkpoints = loaded.flatMap((m) => m.checkpointMs).sort((a, b) => a - b);
const conservationOk = crash ? lost >= 0 && lost <= crash.harvestsInLastWindow : lost === 0;
const result = {
  transport: TRANSPORT,
  islands: ISLANDS,
  bots: ISLANDS * MAX_PLAYERS,
  seconds: SECONDS,
  joinAllMs: Math.round(joinMs),
  actionRttMs: { p50: pct(50), p95: pct(95), p99: pct(99), max: pct(100), samples: sorted.length },
  serverCpuPercent: {
    avg: avg(loaded.map((m) => m.cpuPercent)),
    max: Math.round(Math.max(...loaded.map((m) => m.cpuPercent))),
  },
  serverMemoryMb: {
    idleRss: Math.round(idle?.rssMb ?? 0),
    loadedRss: Math.round(Math.max(...loaded.map((m) => m.rssMb))),
    loadedHeap: Math.round(Math.max(...loaded.map((m) => m.heapMb))),
  },
  downstreamKBPerBotPerSecond: Math.round((bytesDuringLoad / 1024 / (ISLANDS * MAX_PLAYERS) / SECONDS) * 100) / 100,
  checkpointMs: {
    count: checkpoints.length,
    p50: Math.round((checkpoints[Math.floor(checkpoints.length / 2)] ?? 0) * 100) / 100,
    p99: Math.round((checkpoints[Math.floor(checkpoints.length * 0.99)] ?? 0) * 100) / 100,
  },
  crash,
  conservation: { confirmedHarvests: confirmed, persistedHarvests: persisted, lost, ok: conservationOk },
  refusedActions: refused,
};
mkdirSync(`${repoRoot}build/spikes/island-room`, { recursive: true });
writeFileSync(
  `${repoRoot}build/spikes/island-room/load-${TRANSPORT}-${ISLANDS}${CRASH ? '-crash' : ''}.json`,
  `${JSON.stringify(result, null, 2)}\n`,
);
console.log(JSON.stringify(result, null, 2));
process.exit(conservationOk ? 0 : 1);
