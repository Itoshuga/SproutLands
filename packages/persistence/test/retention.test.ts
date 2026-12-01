// The chest journal's retention (decision D-18) on a real PostgreSQL: rows past the limit go, in batches,
// the others stay; the migration's index is used by the purge.
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPlayer, type Db, listChestTransfers, purgeChestTransfers } from '../src/index.ts';
import { DATABASE_URL, freshSchema, VERSIONS } from './helpers.ts';

describe.skipIf(!DATABASE_URL)('chest journal retention on PostgreSQL', () => {
  let db: Db;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ db, drop } = await freshSchema());
  });
  afterAll(async () => {
    await drop();
  });

  it('deletes the rows older than the retention, in batches, and keeps the others', async () => {
    const { islandId, characterId } = await createPlayer(db, {
      displayName: 'Ada',
      islandName: 'Île d’Ada',
      document: {},
      versions: VERSIONS,
    });
    const day = 86_400_000;
    const ages = [400, 200, 181, 179, 30, 0]; // days
    const rows = ages.flatMap((age, i) =>
      Array.from({ length: 3 }, (_, k) => ({
        island_id: islandId,
        chest_id: 'chest-1',
        character_id: characterId,
        item: `item.${k}`,
        qty: 1,
        request_id: `request-${i}`,
        occurred_at: new Date(Date.now() - age * day),
      })),
    );
    await db.insertInto('chest_transfers').values(rows).execute();
    expect(await purgeChestTransfers(db, 180, 4)).toBe(9); // three days past 180, three rows each, batches of 4
    const left = await listChestTransfers(db, islandId, 100);
    expect(left).toHaveLength(9);
    expect(left.every((t) => t.occurredAt.getTime() > Date.now() - 180 * day)).toBe(true);
    expect(await purgeChestTransfers(db, 180)).toBe(0); // nothing more: a second round changes nothing
  });

  it('finds old rows through the date index', async () => {
    await sql`SET enable_seqscan = off`.execute(db);
    const { rows } = await sql<{ 'QUERY PLAN': string }>`
      EXPLAIN SELECT id FROM chest_transfers WHERE occurred_at < now() - make_interval(days => 180)`.execute(db);
    await sql`SET enable_seqscan = on`.execute(db);
    expect(rows.map((r) => r['QUERY PLAN']).join('\n')).toContain('chest_transfers_occurred');
  });
});
