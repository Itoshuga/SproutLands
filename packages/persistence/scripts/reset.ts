// `pnpm db:reset`: empties the local development database: every account and its sign-in, every character and
// its bag, every island with its members, invitations, restore points and journals. The schema and its
// migrations stay: the game starts again as on a new install, and the next sign-in creates a new account and
// a new island, with the starting kit of today's content.
//   pnpm db:reset              shows what would be deleted, and changes nothing
//   pnpm db:reset --confirm    deletes it
// Development only: refused when NODE_ENV is production or when the database is not on this machine, and
// refused while a game server holds an island (stop `pnpm dev` first; its leases expire 15 s later).
import { parseArgs } from 'node:util';
import { sql } from 'kysely';
import { createDatabase } from '../src/index.ts';

/** Kysely's own tables: which migrations ran. Kept, so that the schema is not migrated again. */
const KEPT = new Set(['kysely_migration', 'kysely_migration_lock']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const { values } = parseArgs({ options: { confirm: { type: 'boolean', default: false } } });
const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is required (see .env.example)');
if (process.env['NODE_ENV'] === 'production') {
  console.error('Refused: NODE_ENV is production. This command only empties a development database.');
  process.exit(2);
}
const host = new URL(url).hostname;
if (!LOCAL_HOSTS.has(host)) {
  console.error(`Refused: the database is on "${host}", not on this machine. This command only empties a local one.`);
  process.exit(2);
}

const db = createDatabase(url);
try {
  // The tables of the schema the connection works in (its search path), migrations' own tables aside.
  const { rows: tables } = await sql<{ name: string }>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
    ORDER BY table_name`.execute(db);
  const emptied = tables.map((t) => t.name).filter((name) => !KEPT.has(name));
  const { rows: schema } = await sql<{ name: string }>`SELECT current_schema() AS name`.execute(db);
  console.log(`Database "${new URL(url).pathname.slice(1)}" on ${host}, schema "${schema[0]?.name ?? '?'}":`);
  let total = 0;
  for (const name of emptied) {
    const { rows } = await sql<{ n: string }>`SELECT count(*) AS n FROM ${sql.table(name)}`.execute(db);
    const n = Number(rows[0]?.n ?? 0);
    total += n;
    if (n > 0) console.log(`  ${name}: ${n} row(s)`);
  }
  if (total === 0) console.log('  already empty');
  const { rows: live } = await sql<{ n: string }>`
    SELECT count(*) AS n FROM island_leases WHERE expires_at > now()`.execute(db);
  const held = Number(live[0]?.n ?? 0);
  if (!values.confirm) {
    console.log('Nothing changed. Run `pnpm db:reset --confirm` to delete all of it.');
  } else if (held > 0) {
    console.error(
      `Refused: a game server holds ${held} island(s) right now. Stop \`pnpm dev\`, wait 15 s, and run this again.`,
    );
    process.exitCode = 2;
  } else if (total > 0) {
    // One statement: everything goes, or nothing (the foreign keys between the tables are kept satisfied).
    await sql`TRUNCATE ${sql.join(emptied.map((name) => sql.table(name)))} RESTART IDENTITY CASCADE`.execute(db);
    console.log(`Deleted ${total} row(s) in ${emptied.length} table(s). Sign in again: a new island awaits.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await db.destroy();
}
