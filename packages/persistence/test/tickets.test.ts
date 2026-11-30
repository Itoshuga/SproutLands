// Integration tests of the one-time connection tickets (lot 1.7) on a real PostgreSQL.
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AccountUnavailableError,
  consumeConnectionTicket,
  createPlayer,
  type Db,
  issueConnectionTicket,
  purgeConnectionTickets,
} from '../src/index.ts';
import { DATABASE_URL, freshSchema, VERSIONS, wait } from './helpers.ts';

describe.skipIf(!DATABASE_URL)('connection tickets on PostgreSQL', () => {
  let db: Db;
  let drop: () => Promise<void>;
  const newPlayer = (name: string) =>
    createPlayer(db, { displayName: name, islandName: `Île de ${name}`, document: {}, versions: VERSIONS });

  beforeAll(async () => {
    ({ db, drop } = await freshSchema());
  });
  afterAll(async () => {
    await drop();
  });

  it('opens one connection, once, and stores only the hash of the token', async () => {
    const { accountId, islandId } = await newPlayer('Alice');
    const { token, expiresAt } = await issueConnectionTicket(db, { accountId, islandId });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());

    const stored = await db.selectFrom('connection_tickets').select('token_hash').execute();
    expect(stored.map((r) => r.token_hash.toString('hex'))).toEqual([createHash('sha256').update(token).digest('hex')]);
    expect(stored.some((r) => r.token_hash.toString('utf8').includes(token))).toBe(false);

    expect(await consumeConnectionTicket(db, token, islandId)).toEqual({ accountId });
    expect(await consumeConnectionTicket(db, token, islandId)).toBeNull(); // replay
  });

  it('is valid for its island only, and an attempt elsewhere does not burn it', async () => {
    const alice = await newPlayer('Alice2');
    const bob = await newPlayer('Bob');
    const { token } = await issueConnectionTicket(db, { accountId: alice.accountId, islandId: alice.islandId });
    expect(await consumeConnectionTicket(db, token, bob.islandId)).toBeNull();
    expect(await consumeConnectionTicket(db, token, alice.islandId)).toEqual({ accountId: alice.accountId });
  });

  it('refuses an expired, unknown or malformed ticket', async () => {
    const { accountId, islandId } = await newPlayer('Carol');
    const { token } = await issueConnectionTicket(db, { accountId, islandId, ttlMs: 50 });
    await wait(200);
    expect(await consumeConnectionTicket(db, token, islandId)).toBeNull();
    const unknown = 'A'.repeat(43);
    expect(await consumeConnectionTicket(db, unknown, islandId)).toBeNull();
    for (const garbage of ['', 'short', `${token}=`, "x' OR '1'='1", 'é'.repeat(43)]) {
      expect(await consumeConnectionTicket(db, garbage, islandId)).toBeNull();
    }
  });

  it('lets exactly one of many simultaneous attempts through', async () => {
    const { accountId, islandId } = await newPlayer('Dave');
    const { token } = await issueConnectionTicket(db, { accountId, islandId });
    const attempts = await Promise.all(Array.from({ length: 10 }, () => consumeConnectionTicket(db, token, islandId)));
    expect(attempts.filter((a) => a !== null)).toEqual([{ accountId }]);
  });

  it('refuses a suspended account, at issue and at consumption', async () => {
    const { accountId, islandId } = await newPlayer('Eve');
    const { token } = await issueConnectionTicket(db, { accountId, islandId });
    await db.updateTable('accounts').set({ status: 'suspended' }).where('id', '=', accountId).execute();
    expect(await consumeConnectionTicket(db, token, islandId)).toBeNull();
    await expect(issueConnectionTicket(db, { accountId, islandId })).rejects.toBeInstanceOf(AccountUnavailableError);
    await expect(issueConnectionTicket(db, { accountId, islandId, ttlMs: 0 })).rejects.toThrow(/TTL/);
  });

  it('purges long-expired tickets and keeps live ones', async () => {
    const { accountId, islandId } = await newPlayer('Frank');
    const live = await issueConnectionTicket(db, { accountId, islandId });
    await issueConnectionTicket(db, { accountId, islandId, ttlMs: 10 });
    await wait(100);
    const before = await sql<{ n: string }>`SELECT count(*) AS n FROM connection_tickets`.execute(db);
    const purged = await purgeConnectionTickets(db, 50);
    expect(purged).toBeGreaterThanOrEqual(2); // this test's expired ticket and Carol's
    const after = await sql<{ n: string }>`SELECT count(*) AS n FROM connection_tickets`.execute(db);
    expect(Number(after.rows[0]?.n)).toBe(Number(before.rows[0]?.n) - purged);
    expect(await consumeConnectionTicket(db, live.token, islandId)).toEqual({ accountId });
  });
});
