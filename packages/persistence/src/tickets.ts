// One-time connection tickets (migration 0002). A ticket is 256 random bits, valid for one island, a
// few seconds, and one use; the database keeps only its SHA-256. Consumption is a single conditional
// UPDATE: under concurrent attempts exactly one succeeds, and an expired, reused, foreign-island or
// suspended-account ticket is refused without telling the client why.
import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import type { Db } from './database.ts';

/** 32 random bytes in base64url, without padding. */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;
export const DEFAULT_TICKET_TTL_MS = 30_000;

export class AccountUnavailableError extends Error {
  override readonly name = 'AccountUnavailableError';
}

const hash = (token: string): Buffer => createHash('sha256').update(token).digest();

export async function issueConnectionTicket(
  db: Db,
  input: { accountId: string; islandId: string; ttlMs?: number },
): Promise<{ token: string; expiresAt: Date }> {
  const ttlMs = input.ttlMs ?? DEFAULT_TICKET_TTL_MS;
  if (!(ttlMs > 0 && ttlMs <= 300_000)) throw new Error(`Invalid ticket TTL ${ttlMs} ms`);
  const token = randomBytes(32).toString('base64url');
  // Only an active account gets a ticket; the expiry uses the database clock, like leases (ADR 0004).
  const { rows } = await sql<{ expires_at: Date }>`
    INSERT INTO connection_tickets (token_hash, account_id, island_id, expires_at)
    SELECT ${hash(token)}, a.id, ${input.islandId}, now() + make_interval(secs => ${ttlMs}::double precision / 1000)
    FROM accounts a WHERE a.id = ${input.accountId} AND a.status = 'active'
    RETURNING expires_at`.execute(db);
  const row = rows[0];
  if (!row) throw new AccountUnavailableError(`account ${input.accountId} cannot connect`);
  return { token, expiresAt: row.expires_at };
}

/**
 * Consumes a ticket for `islandId`. Returns the account, or null when the ticket is malformed, unknown,
 * expired, already used, issued for another island, or when the account is no longer active.
 */
export async function consumeConnectionTicket(
  db: Db,
  token: string,
  islandId: string,
): Promise<{ accountId: string } | null> {
  if (!TOKEN_FORMAT.test(token)) return null; // no database round trip for garbage
  const { rows } = await sql<{ account_id: string }>`
    UPDATE connection_tickets t SET consumed_at = now()
    FROM accounts a
    WHERE t.token_hash = ${hash(token)} AND t.island_id = ${islandId}
      AND t.consumed_at IS NULL AND t.expires_at > now()
      AND a.id = t.account_id AND a.status = 'active'
    RETURNING t.account_id`.execute(db);
  const row = rows[0];
  return row ? { accountId: row.account_id } : null;
}

/** Housekeeping: deletes tickets that expired more than `olderThanMs` ago. Returns how many. */
export async function purgeConnectionTickets(db: Db, olderThanMs = 3_600_000): Promise<number> {
  const result = await sql`
    DELETE FROM connection_tickets
    WHERE expires_at < now() - make_interval(secs => ${olderThanMs}::double precision / 1000)`.execute(db);
  return Number(result.numAffectedRows ?? 0n);
}
