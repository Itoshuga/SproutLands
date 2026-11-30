// PostgreSQL access for the spike: one pool per schema so tests run isolated in throwaway schemas.
import pg from 'pg';

export type Db = pg.Pool;

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

export function createDb(connectionString: string, schema: string): Db {
  if (!IDENTIFIER.test(schema)) throw new Error(`Invalid schema name ${schema}`);
  return new pg.Pool({ connectionString, max: 10, options: `-c search_path=${schema}` });
}

/** Subset of docs/architecture/data-model.md needed by the spike (ADR 0004). */
export async function migrate(db: Db, schema: string): Promise<void> {
  if (!IDENTIFIER.test(schema)) throw new Error(`Invalid schema name ${schema}`);
  await db.query(`
    CREATE SCHEMA IF NOT EXISTS ${schema};
    CREATE TABLE IF NOT EXISTS ${schema}.islands (
      id uuid PRIMARY KEY,
      owner_account_id uuid NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS ${schema}.island_state (
      island_id uuid PRIMARY KEY REFERENCES ${schema}.islands (id),
      schema_version int NOT NULL,
      state_version bigint NOT NULL,
      document jsonb NOT NULL,
      saved_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${schema}.island_leases (
      island_id uuid PRIMARY KEY REFERENCES ${schema}.islands (id),
      holder_id text NOT NULL,
      epoch bigint NOT NULL,
      expires_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${schema}.character_state (
      character_id uuid PRIMARY KEY,
      inventory jsonb NOT NULL,
      updated_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${schema}.character_sessions (
      character_id uuid PRIMARY KEY,
      island_id uuid NOT NULL REFERENCES ${schema}.islands (id),
      holder_id text NOT NULL,
      epoch bigint NOT NULL,
      expires_at timestamptz NOT NULL
    );
  `);
}

export async function dropSchema(db: Db, schema: string): Promise<void> {
  if (!IDENTIFIER.test(schema)) throw new Error(`Invalid schema name ${schema}`);
  await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
}
