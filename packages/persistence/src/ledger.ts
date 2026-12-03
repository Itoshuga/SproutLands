// Writing and auditing the register of the Solins (lot 6.1, D-24). Entries are written inside the island's
// checkpoint transaction, with the character documents that hold the balances: both are saved, or neither.
// An entry already written (a save retried after an unclear failure) is skipped whole, by its key.
import { entryProblems, type LedgerAccount, type LedgerEntry } from '@cozy/shared';
import { sql, type Transaction } from 'kysely';
import type { Database, Db } from './database.ts';

/** Writes entries and moves the balances of their accounts; accounts are made when first used. */
export async function writeLedger(
  trx: Transaction<Database>,
  entries: readonly LedgerEntry[],
  meta: { readonly islandId: string; readonly contentVersion: string },
): Promise<void> {
  for (const entry of entries) {
    const problems = entryProblems(entry);
    if (problems.length > 0) throw new Error(`ledger entry ${entry.key}: ${problems.join(', ')}`);
    const { rows } = await sql<{ id: string }>`
      INSERT INTO ledger_entries (idempotency_key, kind, island_id, actor, content_version, details, occurred_at)
      VALUES (${entry.key}, ${entry.kind}, ${meta.islandId}, ${entry.actor ?? null}, ${meta.contentVersion},
              ${JSON.stringify(entry.details)}, ${entry.occurredAt})
      ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`.execute(trx);
    const id = rows[0]?.id;
    if (!id) continue; // written by an earlier save
    for (const line of entry.lines) {
      const account = await accountId(trx, line.account);
      await sql`INSERT INTO ledger_lines (entry_id, account_id, delta) VALUES (${id}, ${account}, ${line.delta})`.execute(
        trx,
      );
      await sql`UPDATE currency_accounts SET balance = balance + ${line.delta} WHERE id = ${account}`.execute(trx);
    }
  }
}

async function accountId(trx: Transaction<Database>, account: LedgerAccount): Promise<string> {
  const found =
    'character' in account
      ? await sql<{ id: string }>`
          INSERT INTO currency_accounts (owner_kind, character_id) VALUES ('character', ${account.character})
          ON CONFLICT (character_id) DO UPDATE SET character_id = EXCLUDED.character_id RETURNING id`.execute(trx)
      : await sql<{ id: string }>`
          INSERT INTO currency_accounts (owner_kind, system_code) VALUES ('system', ${account.system})
          ON CONFLICT (system_code) DO UPDATE SET system_code = EXCLUDED.system_code RETURNING id`.execute(trx);
  const id = found.rows[0]?.id;
  if (!id) throw new Error('no ledger account');
  return id;
}

/**
 * What is wrong with the register (empty when it is sound): an entry whose lines do not add up to zero, an
 * account whose balance is not the sum of its lines, a character whose saved Solins differ from its
 * account, all the system accounts together not the opposite of all the characters'.
 */
export async function auditLedger(db: Db): Promise<string[]> {
  const problems: string[] = [];
  const unbalanced = await sql<{ key: string; sum: string }>`
    SELECT e.idempotency_key AS key, sum(l.delta) AS sum FROM ledger_entries e JOIN ledger_lines l ON l.entry_id = e.id
    GROUP BY e.id HAVING sum(l.delta) <> 0`.execute(db);
  for (const r of unbalanced.rows) problems.push(`entry ${r.key} adds up to ${r.sum}`);
  const drifted = await sql<{ id: string; balance: string; lines: string }>`
    SELECT a.id, a.balance, coalesce(sum(l.delta), 0) AS lines FROM currency_accounts a
    LEFT JOIN ledger_lines l ON l.account_id = a.id GROUP BY a.id HAVING a.balance <> coalesce(sum(l.delta), 0)`.execute(
    db,
  );
  for (const r of drifted.rows) problems.push(`account ${r.id} holds ${r.balance}, its lines ${r.lines}`);
  const characters = await sql<{ character_id: string; balance: string; saved: string }>`
    SELECT s.character_id, coalesce(a.balance, 0) AS balance, coalesce((s.inventory ->> 'solins')::bigint, 0) AS saved
    FROM character_state s LEFT JOIN currency_accounts a ON a.character_id = s.character_id
    WHERE coalesce(a.balance, 0) <> coalesce((s.inventory ->> 'solins')::bigint, 0)`.execute(db);
  for (const r of characters.rows)
    problems.push(`character ${r.character_id} has ${r.saved} saved, ${r.balance} in its account`);
  const total = await sql<{ sum: string }>`SELECT coalesce(sum(balance), 0) AS sum FROM currency_accounts`.execute(db);
  if (Number(total.rows[0]?.sum ?? 0) !== 0) problems.push(`all accounts add up to ${total.rows[0]?.sum}`);
  return problems;
}

/** Solins made by each source and destroyed by each sink (the opposite of their balances), for the dashboard. */
export async function systemFlows(db: Db): Promise<{ code: string; solins: number }[]> {
  const { rows } = await sql<{ system_code: string; balance: string }>`
    SELECT system_code, balance FROM currency_accounts WHERE owner_kind = 'system' ORDER BY system_code`.execute(db);
  return rows.map((r) => ({ code: r.system_code, solins: -Number(r.balance) }));
}

/** One day of the economy (lot 6.6), aggregated: no character, no island, nothing personal. */
export interface EconomyDay {
  /** The day, UTC, as YYYY-MM-DD. */
  readonly day: string;
  /** Solins created by the sources, removed by the sinks, that day. */
  readonly created: number;
  readonly removed: number;
  /** Solins held by all characters at the end of the day. */
  readonly supply: number;
  /** Each system account's flow that day: what it created (positive) or removed (negative). */
  readonly accounts: Readonly<Record<string, number>>;
}

/** The price paid for an item over a day (lot 6.6): sales at the crate and purchases at the counter. */
export interface EconomyPrice {
  readonly day: string;
  readonly kind: string;
  readonly item: string;
  readonly qty: number;
  /** Mean price of one, weighted by quantity. */
  readonly price: number;
}

/**
 * The flows of the register by day (lot 6.6), for the internal dashboard: read from the system accounts'
 * lines only, so that they always add up to the register (a source's line is the opposite of what it gave).
 */
export async function economyReport(
  db: Db,
  days = 30,
): Promise<{ days: EconomyDay[]; prices: EconomyPrice[]; supply: number }> {
  const flows = await sql<{ day: string; code: string; delta: string }>`
    SELECT to_char(date_trunc('day', e.occurred_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
           a.system_code AS code, sum(l.delta)::text AS delta
    FROM ledger_lines l
    JOIN ledger_entries e ON e.id = l.entry_id
    JOIN currency_accounts a ON a.id = l.account_id
    WHERE a.owner_kind = 'system'
    GROUP BY 1, 2 ORDER BY 1, 2`.execute(db);
  const byDay = new Map<string, { created: number; removed: number; accounts: Record<string, number> }>();
  for (const row of flows.rows) {
    const gave = -Number(row.delta); // a source's line is negative: it gave that much
    const day = byDay.get(row.day) ?? { created: 0, removed: 0, accounts: {} };
    if (gave > 0) day.created += gave;
    else day.removed += -gave;
    day.accounts[row.code] = gave;
    byDay.set(row.day, day);
  }
  let supply = 0;
  const all = [...byDay.entries()].map(([day, d]) => {
    supply += d.created - d.removed;
    return { day, ...d, supply };
  });
  const recent = all.slice(-days);
  const since = recent[0]?.day ?? '9999-12-31';
  const prices = await sql<{ day: string; kind: string; item: string; qty: string; value: string }>`
    SELECT to_char(date_trunc('day', occurred_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, kind,
           details->>'item' AS item, sum((details->>'qty')::bigint)::text AS qty,
           sum((details->>'qty')::bigint * (details->>'price')::numeric)::text AS value
    FROM ledger_entries
    WHERE kind IN ('sale', 'purchase') AND details ? 'item'
      AND occurred_at >= ${since}::date
    GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`.execute(db);
  return {
    days: recent,
    prices: prices.rows.map((r) => ({
      day: r.day,
      kind: r.kind,
      item: r.item,
      qty: Number(r.qty),
      price: Math.round((Number(r.value) / Number(r.qty)) * 100) / 100,
    })),
    supply,
  };
}
