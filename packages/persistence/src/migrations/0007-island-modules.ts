// The registry of the modules an island was extended with (phase 4, data model §2.2): who extended it,
// when, from which template and at what cost. It is written in the same transaction as the island
// document that holds the module's terrain, never alone, and checked against it when the island wakes:
// the two must always agree. The starting module (0,0) is the island itself, not an extension: it has
// no row. Islands already made with more modules (the measurement islands) get their rows here.
import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE island_modules (
      island_id    uuid NOT NULL REFERENCES islands (id) ON DELETE CASCADE,
      mx           integer NOT NULL,
      my           integer NOT NULL,
      template_id  text NOT NULL,
      unlocked_at  timestamptz NOT NULL DEFAULT now(),
      unlocked_by  uuid REFERENCES characters (id) ON DELETE SET NULL,
      cost         jsonb NOT NULL DEFAULT '[]',     -- [{ "item", "qty" }] taken from the extender's bag
      request_id   text,                            -- the extension request (none for backfilled rows)
      PRIMARY KEY (island_id, mx, my),
      CHECK (NOT (mx = 0 AND my = 0))
    );

    INSERT INTO island_modules (island_id, mx, my, template_id)
    SELECT s.island_id, split_part(m.key, ',', 1)::int, split_part(m.key, ',', 2)::int, m.value ->> 'templateId'
    FROM island_state s, jsonb_each(s.document -> 'modules') AS m(key, value)
    WHERE m.key <> '0,0';
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE island_modules`.execute(db);
}
