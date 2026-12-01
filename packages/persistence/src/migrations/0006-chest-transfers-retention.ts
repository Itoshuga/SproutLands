// The chest journal is kept for a limited time (decision D-18, 180 days by default): rows older than that
// are deleted by the server's housekeeping. The purge looks rows up by date across every island; this
// index keeps it from reading the whole table.
import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`CREATE INDEX chest_transfers_occurred ON chest_transfers (occurred_at)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX chest_transfers_occurred`.execute(db);
}
