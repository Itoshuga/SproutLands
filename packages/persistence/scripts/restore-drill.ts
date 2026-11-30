// `pnpm db:drill`: disaster-recovery drill on the local Docker PostgreSQL (docs/operations/backup-and-restore.md).
// 1. creates an isolated source database, migrates it and fills it with players, checkpoints and restore points;
// 2. dumps it with pg_dump (custom format), then restores the dump into a brand-new database with pg_restore;
// 3. compares every table row for row (count + digest) and checks that migrations are recognised as applied;
// 4. drops both databases, keeps the dump in build/backups/ and reports timings (RTO inputs).
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sql } from 'kysely';
import {
  acquireCharacterSession,
  acquireIslandLease,
  checkpoint,
  createDatabase,
  createPlayer,
  createSnapshot,
  type Db,
  migrateToLatest,
} from '../src/index.ts';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is required (see .env.example)');
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const stamp = Date.now();
const SOURCE = `cozy_drill_source_${stamp}`;
const RESTORED = `cozy_drill_restored_${stamp}`;
const dumpPath = `${repoRoot}build/backups/drill-${stamp}.dump`;
const urlFor = (database: string): string => Object.assign(new URL(url), { pathname: `/${database}` }).toString();
const VERSIONS = { schemaVersion: 1, contentVersion: '0.1.0' };

/** Runs a command inside the compose PostgreSQL container, streaming stdin/stdout from/to files. */
function inContainer(args: string[], io: { stdinFile?: string; stdoutFile?: string }): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', ['compose', 'exec', '-T', 'postgres', ...args], {
      cwd: repoRoot,
      stdio: [io.stdinFile ? 'pipe' : 'ignore', io.stdoutFile ? 'pipe' : 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
    if (io.stdinFile && child.stdin) createReadStream(io.stdinFile).pipe(child.stdin);
    if (io.stdoutFile && child.stdout) child.stdout.pipe(createWriteStream(io.stdoutFile));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${args[0]} exited with ${code}: ${stderr.trim()}`)),
    );
  });
}

async function seed(db: Db): Promise<void> {
  for (let i = 0; i < 25; i++) {
    const p = await createPlayer(db, {
      displayName: `Drill ${i}`,
      islandName: `Île ${i}`,
      document: { crops: { [`${i},${i}`]: 'crop.carrot' } },
      versions: VERSIONS,
    });
    const epoch = (await acquireIslandLease(db, p.islandId, 'drill', 60_000)) ?? 0;
    const session = (await acquireCharacterSession(db, p.characterId, p.islandId, 'drill', 60_000)) ?? 0;
    await createSnapshot(db, p.islandId, 'periodic');
    await checkpoint(db, {
      ...VERSIONS,
      islandId: p.islandId,
      holderId: 'drill',
      epoch,
      document: { crops: {}, harvested: i },
      characters: [{ id: p.characterId, sessionEpoch: session, inventory: { 'item.carrot': i + 1 } }],
    });
  }
}

/** Row count and digest of every application table (and the migration bookkeeping). */
async function fingerprint(db: Db): Promise<Record<string, { rows: number; digest: string }>> {
  const { rows: tables } = await sql<{ name: string }>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`.execute(db);
  const result: Record<string, { rows: number; digest: string }> = {};
  for (const { name } of tables) {
    const { rows } = await sql<{ rows: string; digest: string | null }>`
      SELECT count(*) AS rows, md5(string_agg(t::text, '|' ORDER BY t::text)) AS digest FROM ${sql.table(name)} t`.execute(
      db,
    );
    result[name] = { rows: Number(rows[0]?.rows ?? 0), digest: rows[0]?.digest ?? 'empty' };
  }
  return result;
}

const admin = createDatabase(url);
const timings: Record<string, number> = {};
const time = async <T>(label: string, run: () => Promise<T>): Promise<T> => {
  const started = performance.now();
  const value = await run();
  timings[label] = Math.round(performance.now() - started);
  return value;
};

try {
  await sql`CREATE DATABASE ${sql.id(SOURCE)}`.execute(admin);
  await sql`CREATE DATABASE ${sql.id(RESTORED)}`.execute(admin);
  const source = createDatabase(urlFor(SOURCE));
  await migrateToLatest(source);
  await time('seedMs', () => seed(source));
  const before = await fingerprint(source);
  await source.destroy();

  mkdirSync(`${repoRoot}build/backups`, { recursive: true });
  await time('dumpMs', () =>
    inContainer(['pg_dump', '-U', 'cozy', '-d', SOURCE, '--format=custom'], { stdoutFile: dumpPath }),
  );
  await time('restoreMs', () =>
    inContainer(['pg_restore', '-U', 'cozy', '-d', RESTORED, '--no-owner', '--exit-on-error'], { stdinFile: dumpPath }),
  );

  const restored = createDatabase(urlFor(RESTORED));
  const after = await fingerprint(restored);
  const pendingMigrations = await migrateToLatest(restored); // must be [] : the bookkeeping was restored too
  await restored.destroy();

  const mismatches = Object.keys({ ...before, ...after }).filter(
    (table) => JSON.stringify(before[table]) !== JSON.stringify(after[table]),
  );
  const report = {
    dumpFile: dumpPath.replace(repoRoot, ''),
    dumpBytes: statSync(dumpPath).size,
    timings,
    tables: Object.fromEntries(Object.entries(after).map(([t, f]) => [t, f.rows])),
    mismatches,
    pendingMigrationsAfterRestore: pendingMigrations,
    ok: mismatches.length === 0 && pendingMigrations.length === 0,
  };
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
} finally {
  await sql`DROP DATABASE IF EXISTS ${sql.id(SOURCE)} WITH (FORCE)`.execute(admin);
  await sql`DROP DATABASE IF EXISTS ${sql.id(RESTORED)} WITH (FORCE)`.execute(admin);
  await admin.destroy();
}
