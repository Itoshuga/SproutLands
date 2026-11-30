// Throwaway PostgreSQL schemas for integration tests: each test file gets its own migrated `test_*` schema.
// Test files run in parallel, and Kysely's migrator introspects EVERY schema of the database: dropping a
// schema while another file migrates made that introspection fail. So `drop` only closes the pools, and
// `dropTestSchemas` removes every test schema once the whole run is over (vitest.global-setup.ts).
// A test that DROPS TABLES (rolling migrations back) uses `freshDatabase` instead: a database of its own,
// which the other files' introspection never sees.
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { createDatabase, type Db, migrateToLatest } from '../src/index.ts';

export const DATABASE_URL = process.env['DATABASE_URL'];
export const VERSIONS = { schemaVersion: 1, contentVersion: '0.1.0' } as const;

export async function freshSchema(): Promise<{ db: Db; schema: string; drop: () => Promise<void> }> {
  const schema = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const admin = createDatabase(DATABASE_URL ?? '');
  await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
  const db = createDatabase(DATABASE_URL ?? '', schema);
  await migrateToLatest(db, schema);
  return {
    db,
    schema,
    drop: async () => {
      await db.destroy();
      await admin.destroy();
    },
  };
}

/** A migrated throwaway database, for tests that drop tables while other files run. */
export async function freshDatabase(): Promise<{ db: Db; drop: () => Promise<void> }> {
  const name = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const admin = createDatabase(DATABASE_URL ?? '');
  await sql`CREATE DATABASE ${sql.id(name)}`.execute(admin);
  const url = new URL(DATABASE_URL ?? '');
  url.pathname = `/${name}`;
  const db = createDatabase(url.toString());
  await migrateToLatest(db);
  return {
    db,
    drop: async () => {
      await db.destroy();
      await sql`DROP DATABASE IF EXISTS ${sql.id(name)} WITH (FORCE)`.execute(admin);
      await admin.destroy();
    },
  };
}

/** Drops every `test_*` schema and database; called once after the whole test run. Returns how many. */
export async function dropTestSchemas(url: string): Promise<number> {
  const admin = createDatabase(url);
  try {
    const { rows } = await sql<{ name: string }>`
      SELECT nspname AS name FROM pg_namespace WHERE nspname LIKE 'test\\_%'`.execute(admin);
    for (const { name } of rows) await sql`DROP SCHEMA IF EXISTS ${sql.id(name)} CASCADE`.execute(admin);
    const databases = await sql<{ name: string }>`
      SELECT datname AS name FROM pg_database WHERE datname LIKE 'test\\_%'`.execute(admin);
    for (const { name } of databases.rows)
      await sql`DROP DATABASE IF EXISTS ${sql.id(name)} WITH (FORCE)`.execute(admin);
    return rows.length + databases.rows.length;
  } finally {
    await admin.destroy();
  }
}

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
