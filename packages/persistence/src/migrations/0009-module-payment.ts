// The Solins paid for an extension (phase 6, lot 6.5): the registry of modules names the entry of the
// register that paid its share in Solins, as the data model planned (§2.4). None for the modules made before,
// or paid in items only.
import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE island_modules
      ADD COLUMN ledger_entry_id uuid REFERENCES ledger_entries (id) ON DELETE SET NULL;
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE island_modules DROP COLUMN ledger_entry_id;`.execute(db);
}
