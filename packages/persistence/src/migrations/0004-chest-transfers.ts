// The journal of what goes in and out of an island's chests (lot 3.6): contributions and withdrawals from
// the collective storage are traceable (CLAUDE.md §4). Rows are written in the same transaction as the
// island and the inventories they changed (checkpoint), never alone: a crash loses both or neither. A
// request moves at most two kinds of items (a swap): one row per item, unique per request.
import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE chest_transfers (
      id            bigserial PRIMARY KEY,
      island_id     uuid NOT NULL REFERENCES islands (id) ON DELETE CASCADE,
      chest_id      text NOT NULL,                  -- the chest's identifier in the island document
      character_id  uuid NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
      item          text NOT NULL,
      qty           integer NOT NULL CHECK (qty <> 0), -- put in > 0, taken out < 0
      request_id    text NOT NULL,
      occurred_at   timestamptz NOT NULL,
      UNIQUE (island_id, request_id, item)
    );

    CREATE INDEX chest_transfers_island ON chest_transfers (island_id, occurred_at DESC);
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE chest_transfers`.execute(db);
}
