// Server budgets measured on the production persistence code (packages/persistence) and a real
// PostgreSQL, with an island of the largest planned size (hypothesis H-09) and 8 characters:
// - checkpoint: the atomic, fenced save of the island and the 8 inventories;
// - wake: lease, island state, 8 sessions and 8 inventories loaded (the persistence share of a wake; the
//   room construction it lacks comes in phase 2).
// It also measures a worst case outside the budget: several islands checkpointing at the same instant.
import { randomUUID } from 'node:crypto';
import {
  acquireCharacterSession,
  acquireIslandLease,
  checkpoint,
  createDatabase,
  createPlayer,
  type Db,
  loadInventory,
  loadIslandState,
  migrateToLatest,
  releaseCharacterSession,
  releaseIslandLease,
} from '@cozy/persistence';
import { createIslandRoomMetrics, MetricsRegistry, roundSummary, summarize } from '@cozy/telemetry';
import { sql } from 'kysely';
import { fullInventory, MAX_ISLAND, maxIslandDocument } from '../max-island.ts';
import { type Probe, round } from '../probe.ts';

const VERSIONS = { schemaVersion: 1, contentVersion: '0.1.0' } as const;
const HOLDER = 'perf-probe';
const TTL_MS = 60_000;
const CHECKPOINTS = 100;
const WAKES = 30;
const WARMUP = 5;
const CONCURRENT_ISLANDS = 8;
const CONCURRENT_ROUNDS = 15;

interface Island {
  islandId: string;
  characters: { id: string; sessionEpoch: number; inventory: Record<string, number> }[];
  epoch: number;
  document: Record<string, unknown>;
}

/** An island of maximum size with 8 characters (the first player owns it, the 7 others visit it). */
async function setupIsland(db: Db, seed: number): Promise<Island> {
  const players = [];
  for (let i = 0; i < MAX_ISLAND.characters; i++) {
    players.push(
      await createPlayer(db, { displayName: `Perf ${i}`, islandName: 'Perf', document: {}, versions: VERSIONS }),
    );
  }
  const islandId = players[0]?.islandId ?? '';
  const island: Island = { islandId, characters: [], epoch: 0, document: {} };
  await wake(
    db,
    island,
    players.map((p) => p.characterId),
  );
  island.document = maxIslandDocument(seed); // after the wake, which loads the empty starting document
  island.characters.forEach((c, i) => (c.inventory = fullInventory(seed * 100 + i)));
  await save(db, island);
  return island;
}

async function wake(db: Db, island: Island, characterIds: readonly string[]): Promise<void> {
  const epoch = await acquireIslandLease(db, island.islandId, HOLDER, TTL_MS);
  if (epoch === null) throw new Error('island lease unavailable');
  const state = await loadIslandState(db, island.islandId);
  const characters = await Promise.all(
    characterIds.map(async (id) => {
      const sessionEpoch = await acquireCharacterSession(db, id, island.islandId, HOLDER, TTL_MS);
      if (sessionEpoch === null) throw new Error(`session of ${id} unavailable`);
      return { id, sessionEpoch, inventory: await loadInventory(db, id) };
    }),
  );
  island.epoch = epoch;
  island.document = state.document as Record<string, unknown>;
  island.characters = characters;
}

async function unload(db: Db, island: Island): Promise<void> {
  await Promise.all(island.characters.map((c) => releaseCharacterSession(db, c.id, HOLDER, c.sessionEpoch)));
  await releaseIslandLease(db, island.islandId, HOLDER, island.epoch);
}

async function save(db: Db, island: Island): Promise<void> {
  await checkpoint(db, {
    ...VERSIONS,
    islandId: island.islandId,
    holderId: HOLDER,
    epoch: island.epoch,
    document: island.document,
    characters: island.characters,
  });
}

/** A gameplay change between two checkpoints: crops grow, a chest and an inventory change. */
function mutate(island: Island, step: number): void {
  const crops = island.document['crops'] as { progressMs: number }[];
  for (let i = 0; i < 50; i++) {
    const crop = crops[(step * 50 + i) % crops.length];
    if (crop) crop.progressMs += 1_000;
  }
  const character = island.characters[step % island.characters.length];
  if (character) character.inventory['item.slot0'] = step;
}

const timed = async (run: () => Promise<void>): Promise<number> => {
  const started = performance.now();
  await run();
  return performance.now() - started;
};

export const serverProbe: Probe = {
  name: 'server',
  budgets: ['server.checkpoint.p95', 'server.wake.p95', 'server.emptyIsland'],
  requires: 'PostgreSQL (`docker compose up -d --wait`, DATABASE_URL)',
  async run() {
    const url = process.env['DATABASE_URL'];
    if (!url) throw new Error('DATABASE_URL is required (see .env.example)');
    const schema = `perf_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const admin = createDatabase(url);
    await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
    const db = createDatabase(url, schema);
    const registry = new MetricsRegistry();
    const metrics = createIslandRoomMetrics(registry);
    try {
      await migrateToLatest(db, schema);
      const island = await setupIsland(db, 1);
      const documentBytes = JSON.stringify(island.document).length;

      const checkpoints: number[] = [];
      for (let i = 0; i < WARMUP + CHECKPOINTS; i++) {
        mutate(island, i);
        const ms = await timed(() => save(db, island));
        if (i >= WARMUP) {
          checkpoints.push(ms);
          metrics.checkpointSeconds.observe(ms / 1000);
        }
      }

      const wakes: number[] = [];
      const characterIds = island.characters.map((c) => c.id);
      for (let i = 0; i < WARMUP + WAKES; i++) {
        await unload(db, island);
        const ms = await timed(() => wake(db, island, characterIds));
        if (i >= WARMUP) {
          wakes.push(ms);
          metrics.wakeSeconds.observe(ms / 1000);
        }
      }

      // Worst case outside the budget: every island checkpoints at the same instant.
      const islands = [island];
      for (let i = 1; i < CONCURRENT_ISLANDS; i++) islands.push(await setupIsland(db, i + 1));
      const concurrent: number[] = [];
      for (let r = 0; r < CONCURRENT_ROUNDS; r++) {
        islands.forEach((isl) => mutate(isl, r));
        concurrent.push(...(await Promise.all(islands.map((isl) => timed(() => save(db, isl))))));
      }

      const checkpointStats = summarize(checkpoints);
      const wakeStats = summarize(wakes);
      const conditions = `île maximale H-09 (${Math.round(documentBytes / 1024)} Ko de JSON), 8 personnages, PostgreSQL local`;
      return {
        measurements: {
          'server.checkpoint.p95': {
            value: checkpointStats.p95,
            source: conditions,
            note: `${CHECKPOINTS} sauvegardes`,
          },
          'server.wake.p95': {
            value: wakeStats.p95,
            source: conditions,
            note: `part persistance seule (bail, état, sessions, inventaires) ; ${WAKES} réveils`,
          },
        },
        notMeasured: {
          'server.emptyIsland':
            'salles de production en phase 2 ; garanti par conception (bail libéré au départ du dernier joueur, ADR 0004)',
        },
        details: {
          documentBytes,
          checkpointMs: roundSummary(checkpointStats),
          wakeMs: roundSummary(wakeStats),
          histogramEstimate: {
            checkpointP95Ms: round(metrics.checkpointSeconds.quantile(0.95) * 1000),
            wakeP95Ms: round(metrics.wakeSeconds.quantile(0.95) * 1000),
          },
          concurrentCheckpointMs: { islands: CONCURRENT_ISLANDS, ...roundSummary(summarize(concurrent)) },
          prometheus: registry.toPrometheus(),
        },
      };
    } finally {
      await db.destroy();
      await sql`DROP SCHEMA IF EXISTS ${sql.id(schema)} CASCADE`.execute(admin);
      await admin.destroy();
    }
  },
};
