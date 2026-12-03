// The register of the Solins on a real PostgreSQL (lot 6.1, D-24): written with the balances by the
// checkpoint, or not at all; once by its key; never unbalanced; and an audit that finds what drifted.
import { characterEntry, type LedgerEntry } from '@cozy/shared';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acquireCharacterSession,
  acquireIslandLease,
  auditLedger,
  checkpoint,
  createPlayer,
  type Db,
  loadInventory,
  systemFlows,
} from '../src/index.ts';
import { DATABASE_URL, freshSchema, VERSIONS } from './helpers.ts';

describe.skipIf(!DATABASE_URL)('the register of the Solins on PostgreSQL', () => {
  let db: Db;
  let drop: () => Promise<void>;
  beforeAll(async () => {
    ({ db, drop } = await freshSchema());
  });
  afterAll(async () => {
    await drop();
  });

  async function seated(name: string) {
    const p = await createPlayer(db, {
      displayName: name,
      islandName: `Île de ${name}`,
      document: {},
      versions: VERSIONS,
    });
    const epoch = (await acquireIslandLease(db, p.islandId, 'room-1', 10_000)) ?? 0;
    const session = (await acquireCharacterSession(db, p.characterId, p.islandId, 'room-1', 10_000)) ?? 0;
    const save = (solins: number, ledger: LedgerEntry[], hooks = {}) =>
      checkpoint(
        db,
        {
          ...VERSIONS,
          islandId: p.islandId,
          holderId: 'room-1',
          epoch,
          document: {},
          characters: [{ id: p.characterId, sessionEpoch: session, inventory: { solins } }],
          ledger,
        },
        hooks,
      );
    const entry = (key: string, delta: number, system: string): LedgerEntry =>
      characterEntry({
        key,
        kind: 'sale',
        character: p.characterId,
        system,
        delta,
        details: {},
        occurredAt: new Date(),
      });
    return { p, save, entry };
  }

  it('writes an entry with the balance, none when the save fails, and once when it is saved again', async () => {
    const { p, save, entry } = await seated('Iris');
    const sale = entry('request-sale-1', 40, 'source.merchant');
    await expect(save(40, [sale], { afterIslandWrite: () => Promise.reject(new Error('crash')) })).rejects.toThrow();
    expect(await auditLedger(db)).toEqual([]);
    expect(await systemFlows(db)).toEqual([]);
    await save(40, [sale]);
    await save(40, [sale]); // retried after an unclear failure: the same entry, skipped
    const spend = entry('request-buy-1', -15, 'sink.counter');
    await save(25, [spend]);
    expect(await loadInventory(db, p.characterId)).toEqual({ solins: 25 });
    expect(await systemFlows(db)).toEqual([
      { code: 'sink.counter', solins: -15 },
      { code: 'source.merchant', solins: 40 },
    ]);
    expect(await auditLedger(db)).toEqual([]);
  });

  it('refuses a malformed entry and a character account below zero, writing nothing', async () => {
    const { save, entry } = await seated('Jade');
    const unbalanced: LedgerEntry = {
      ...entry('request-odd', 10, 'source.merchant'),
      lines: [entry('x', 10, 'source.merchant').lines[0]!],
    };
    await expect(save(10, [unbalanced])).rejects.toThrow(/two lines/);
    await expect(save(0, [entry('request-overdraft', -5, 'sink.counter')])).rejects.toThrow();
    expect(await auditLedger(db)).toEqual([]);
  });

  it('refuses unbalanced lines at the database itself, whatever writes them', async () => {
    const { p } = await seated('Kim');
    const attempt = db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ id: string }>`
        INSERT INTO ledger_entries (idempotency_key, kind, content_version, occurred_at)
        VALUES ('raw-1', 'sale', '0.1.0', now()) RETURNING id`.execute(trx);
      const { rows: accounts } = await sql<{ id: string }>`
        INSERT INTO currency_accounts (owner_kind, character_id) VALUES ('character', ${p.characterId}) RETURNING id`.execute(
        trx,
      );
      await sql`INSERT INTO ledger_lines (entry_id, account_id, delta) VALUES (${rows[0]?.id}, ${accounts[0]?.id}, 5)`.execute(
        trx,
      );
    });
    await expect(attempt).rejects.toThrow(/not balanced/);
  });

  it('finds a saved balance that its account does not match', async () => {
    const { p, save, entry } = await seated('Lou');
    await save(12, [entry('request-sale-lou', 12, 'source.merchant')]);
    await sql`UPDATE character_state SET inventory = '{"solins": 99}' WHERE character_id = ${p.characterId}`.execute(
      db,
    );
    expect(await auditLedger(db)).toEqual([`character ${p.characterId} has 99 saved, 12 in its account`]);
    await sql`UPDATE character_state SET inventory = '{"solins": 12}' WHERE character_id = ${p.characterId}`.execute(
      db,
    );
  });
});
