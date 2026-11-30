// Throwaway PostgreSQL schemas for integration tests: each test file gets its own migrated schema.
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
      await sql`DROP SCHEMA ${sql.id(schema)} CASCADE`.execute(admin);
      await admin.destroy();
    },
  };
}

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
