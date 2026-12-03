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
  economyReport,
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

  /** The Solins every character holds, by their accounts (the audit checks they match their documents). */
  async function heldByCharacters(): Promise<number> {
    const { rows } = await sql<{ n: string | null }>`
      SELECT sum(balance)::text AS n FROM currency_accounts WHERE owner_kind = 'character'`.execute(db);
    return Number(rows[0]?.n ?? 0);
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

  it('reports the flows by day exactly as the register holds them (lot 6.6)', async () => {
    const { p: noaPlayer, save } = await seated('Noa');
    const { p: other, save: saveOther } = await seated('Ode');
    const traded = (
      who: string,
      key: string,
      delta: number,
      system: string,
      details: Record<string, unknown>,
    ): LedgerEntry =>
      characterEntry({
        key,
        kind: delta > 0 ? 'sale' : 'purchase',
        character: who,
        system,
        delta,
        details,
        occurredAt: new Date(),
      });
    const noa = noaPlayer.characterId;
    await save(30, [traded(noa, 'r-noa-1', 30, 'source.merchant', { item: 'item.wheat', qty: 5, price: 6 })]);
    await saveOther(2, [
      traded(other.characterId, 'r-ode-1', 10, 'source.merchant', { item: 'item.wheat', qty: 1, price: 10 }),
      traded(other.characterId, 'r-ode-2', -8, 'sink.merchant', { item: 'item.log', qty: 1, price: 8 }),
    ]);
    const report = await economyReport(db);
    const flows = await systemFlows(db);
    // Every system account's flows over the days add up to its balance; the supply to what characters hold.
    for (const { code, solins } of flows)
      expect(report.days.reduce((n, d) => n + (d.accounts[code] ?? 0), 0)).toBe(solins);
    expect(report.supply).toBe(await heldByCharacters());
    expect(report.days.at(-1)?.supply).toBe(report.supply);
    const today = report.days.at(-1)?.day ?? '';
    expect(report.prices.filter((p) => p.day === today && p.kind === 'sale' && p.item === 'item.wheat')).toEqual([
      { day: today, kind: 'sale', item: 'item.wheat', qty: 6, price: 6.67 },
    ]);
    expect(await auditLedger(db)).toEqual([]);
  });
});
