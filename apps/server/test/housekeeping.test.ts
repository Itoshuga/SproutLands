// The server's housekeeping (lot 3.9) on a real PostgreSQL: expired tickets and the chest journal past its
// retention (decision D-18) are deleted at start, the rest stays; a failure is logged, never thrown.
import { randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, createPlayer, type Db, migrateToLatest } from '@cozy/persistence';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readConfig } from '../src/config.ts';
import { startHousekeeping } from '../src/housekeeping.ts';

const DATABASE_URL = process.env['DATABASE_URL'];
const base = { DATABASE_URL: 'postgres://x', AUTH_SECRET: 'a-test-secret-that-is-long-enough-1234' };

describe('chest journal retention setting', () => {
  it('is 180 days unless set, and refuses what is not a whole number of days', () => {
    expect(readConfig(base).chestJournalRetentionDays).toBe(180);
    expect(readConfig({ ...base, CHEST_JOURNAL_RETENTION_DAYS: '30' }).chestJournalRetentionDays).toBe(30);
    for (const bad of ['0', '-5', '2.5', 'forever', '4000'])
      expect(() => readConfig({ ...base, CHEST_JOURNAL_RETENTION_DAYS: bad })).toThrow(/CHEST_JOURNAL_RETENTION_DAYS/);
  });
});

describe.skipIf(!DATABASE_URL)('housekeeping on PostgreSQL', () => {
  let db: Db;
  let admin: Db;

  beforeAll(async () => {
    const schema = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`; // dropped after the run
    admin = createDatabase(DATABASE_URL ?? '');
    await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
    db = createDatabase(DATABASE_URL ?? '', schema);
    await migrateToLatest(db, schema);
  });
  afterAll(async () => {
    await db.destroy();
    await admin.destroy();
  });

  it('deletes expired tickets and old journal rows at start, and keeps the rest', async () => {
    const { islandId, characterId, accountId } = await createPlayer(db, {
      displayName: 'Bea',
      islandName: 'Île de Bea',
      document: {},
      versions: { schemaVersion: 1, contentVersion: '0.1.0' },
    });
    const day = 86_400_000;
    const transfer = (age: number, request: string) => ({
      island_id: islandId,
      chest_id: 'chest-1',
      character_id: characterId,
      item: 'item.log',
      qty: 1,
      request_id: request,
      occurred_at: new Date(Date.now() - age * day),
    });
    await db
      .insertInto('chest_transfers')
      .values([transfer(200, 'old'), transfer(10, 'recent')])
      .execute();
    const ticket = (expiresAt: Date) => ({
      token_hash: randomBytes(32),
      account_id: accountId,
      island_id: islandId,
      expires_at: expiresAt,
      consumed_at: null,
    });
    await db
      .insertInto('connection_tickets')
      .values([ticket(new Date(Date.now() - 2 * 3_600_000)), ticket(new Date(Date.now() + 60_000))])
      .execute();
    const logs: string[] = [];
    const housekeeping = startHousekeeping(db, { chestJournalRetentionDays: 180, log: (m) => logs.push(m) });
    await housekeeping.run(); // the round started at once, awaited
    housekeeping.stop();
    const requests = await db.selectFrom('chest_transfers').select('request_id').execute();
    expect(requests.map((r) => r.request_id)).toEqual(['recent']);
    const tickets = await db.selectFrom('connection_tickets').select('expires_at').execute();
    expect(tickets).toHaveLength(1);
    expect(logs).toEqual(['housekeeping: 1 expired ticket(s), 1 chest journal row(s) deleted']);
  });

  it('logs a failure and carries on', async () => {
    const broken = createDatabase('postgres://nobody:wrong@127.0.0.1:1/none');
    const logs: string[] = [];
    const housekeeping = startHousekeeping(broken, { chestJournalRetentionDays: 180, log: (m) => logs.push(m) });
    await housekeeping.run();
    housekeeping.stop();
    await broken.destroy();
    expect(logs[0]).toMatch(/^housekeeping failed, tried again next round/);
  });
});
