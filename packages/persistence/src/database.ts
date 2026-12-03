// Connection, typed tables and migrations.
import { type ColumnType, type Generated, Kysely, type Migration, Migrator, PostgresDialect } from 'kysely';
import pg from 'pg';
import * as m0001 from './migrations/0001-initial.ts';
import * as m0002 from './migrations/0002-connection-tickets.ts';
import * as m0003 from './migrations/0003-auth.ts';
import * as m0004 from './migrations/0004-chest-transfers.ts';
import * as m0005 from './migrations/0005-island-access.ts';
import * as m0006 from './migrations/0006-chest-transfers-retention.ts';
import * as m0007 from './migrations/0007-island-modules.ts';
import * as m0008 from './migrations/0008-ledger.ts';
import * as m0009 from './migrations/0009-module-payment.ts';

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type Json<T> = ColumnType<T, string, string>; // written as JSON text, read back parsed by pg

/**
 * The character document (inventory and recent requests, @cozy/shared inventory.ts), stored as is: its
 * shape and its migrations belong to the game rules, not to the persistence layer.
 */
export interface Inventory {
  readonly [key: string]: unknown;
}

export interface Database {
  accounts: {
    id: string;
    status: string;
    locale: Generated<string>;
    created_at: Timestamp; // optional on insert: the database's now()
    deleted_at: Timestamp | null;
  };
  characters: {
    id: string;
    account_id: string;
    display_name: string;
    appearance: Generated<Json<unknown>>;
    created_at: Timestamp; // optional on insert: the database's now()
  };
  character_state: {
    character_id: string;
    schema_version: number;
    content_version: string;
    inventory: Json<Inventory>;
    updated_at: Timestamp;
  };
  islands: {
    id: string;
    owner_account_id: string;
    name: string;
    seed: string;
    status: string;
    created_at: Timestamp; // optional on insert: the database's now()
  };
  island_state: {
    island_id: string;
    schema_version: number;
    content_version: string;
    state_version: ColumnType<string, number, never>; // bigint: pg returns a string
    document: Json<unknown>;
    saved_at: Timestamp;
  };
  island_state_snapshots: {
    id: Generated<string>;
    island_id: string;
    state_version: ColumnType<string, number | string, never>;
    schema_version: number;
    content_version: string;
    document: Json<unknown>;
    reason: 'periodic' | 'before_migration' | 'before_restore' | 'manual';
    created_at: Timestamp; // optional on insert: the database's now()
  };
  island_modules: {
    island_id: string;
    mx: number;
    my: number;
    template_id: string;
    unlocked_at: Timestamp; // optional on insert: the database's now()
    unlocked_by: string | null;
    cost: ColumnType<readonly { item: string; qty: number }[], string | undefined, string>;
    request_id: string | null;
    /** The entry of the register that paid its share in Solins (lot 6.5); none before. */
    ledger_entry_id: ColumnType<string | null, string | null | undefined, never>;
  };
  island_leases: { island_id: string; holder_id: string; epoch: string; expires_at: Timestamp };
  character_sessions: {
    character_id: string;
    island_id: string;
    holder_id: string;
    epoch: string;
    expires_at: Timestamp;
  };
  connection_tickets: {
    token_hash: Buffer;
    account_id: string;
    island_id: string;
    expires_at: Timestamp;
    consumed_at: Timestamp | null;
    created_at: Timestamp; // optional on insert: the database's now()
  };
  island_members: {
    island_id: string;
    account_id: string;
    role: 'owner' | 'member' | 'visitor';
    permissions: number;
    added_by: string | null;
    added_at: Timestamp; // optional on insert: the database's now()
  };
  island_invites: {
    id: Generated<string>;
    island_id: string;
    code_hash: Buffer;
    role: 'member' | 'visitor';
    permissions: number;
    max_uses: number | null;
    uses: Generated<number>;
    expires_at: Timestamp;
    revoked_at: Timestamp | null;
    created_by: string;
    created_at: Timestamp; // optional on insert: the database's now()
  };
  chest_transfers: {
    id: Generated<string>;
    island_id: string;
    chest_id: string;
    character_id: string;
    item: string;
    qty: number;
    request_id: string;
    occurred_at: Timestamp;
  };
  audit_log: {
    id: Generated<string>;
    island_id: string | null;
    actor: string;
    action: string;
    details: Json<unknown>;
    occurred_at: Timestamp; // optional on insert: the database's now()
  };
}

export type Db = Kysely<Database>;

const SCHEMA_NAME = /^[a-z_][a-z0-9_]*$/;

/** Opens a pool; `schema` isolates tests in a throwaway schema (search_path), production uses "public". */
export function createDatabase(connectionString: string, schema = 'public'): Db {
  if (!SCHEMA_NAME.test(schema)) throw new Error(`Invalid schema name ${schema}`);
  const pool = new pg.Pool({ connectionString, max: 10, options: `-c search_path=${schema}` });
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}

/** Every migration, in order. Never renumber or edit a released one. */
export const MIGRATIONS: Readonly<Record<string, Migration>> = {
  '0001-initial': m0001,
  '0002-connection-tickets': m0002,
  '0003-auth': m0003,
  '0004-chest-transfers': m0004,
  '0005-island-access': m0005,
  '0006-chest-transfers-retention': m0006,
  '0007-island-modules': m0007,
  '0008-ledger': m0008,
  '0009-module-payment': m0009,
};

/**
 * `schema` must be the one the connection writes to. It is passed explicitly because, without it, Kysely
 * looks for its bookkeeping tables in EVERY schema: in a database holding several schemas it then finds
 * another schema's tables, skips creating its own and fails (found by the rollback test).
 */
export function migrator<T>(db: Kysely<T>, schema = 'public'): Migrator {
  if (!SCHEMA_NAME.test(schema)) throw new Error(`Invalid schema name ${schema}`);
  return new Migrator({
    db,
    provider: { getMigrations: () => Promise.resolve({ ...MIGRATIONS }) },
    migrationTableSchema: schema,
  });
}

/** Applies pending migrations; throws with the failing migration's name. */
export async function migrateToLatest<T>(db: Kysely<T>, schema = 'public'): Promise<string[]> {
  const { error, results } = await migrator(db, schema).migrateToLatest();
  if (error) {
    const failed = results?.find((r) => r.status === 'Error')?.migrationName ?? 'unknown';
    throw new Error(`Migration ${failed} failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`);
  }
  return (results ?? []).filter((r) => r.status === 'Success').map((r) => r.migrationName);
}
