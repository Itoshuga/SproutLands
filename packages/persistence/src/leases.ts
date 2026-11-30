// Leases with fencing epochs (ADR 0004), validated by the lot 1.3 spike. Expiry uses the database
// clock; a takeover increments the epoch so a former holder's writes are rejected by checkpoints.
import { sql } from 'kysely';
import type { Db } from './database.ts';

const ttl = (ms: number) => sql`now() + make_interval(secs => ${ms}::double precision / 1000)`;

/** Takes the island lease if it is free or expired. Returns the new epoch, or null when held elsewhere. */
export async function acquireIslandLease(
  db: Db,
  islandId: string,
  holderId: string,
  ttlMs: number,
): Promise<number | null> {
  const { rows } = await sql<{ epoch: string }>`
    INSERT INTO island_leases (island_id, holder_id, epoch, expires_at)
    VALUES (${islandId}, ${holderId}, 1, ${ttl(ttlMs)})
    ON CONFLICT (island_id) DO UPDATE
      SET holder_id = EXCLUDED.holder_id, epoch = island_leases.epoch + 1, expires_at = EXCLUDED.expires_at
      WHERE island_leases.expires_at < now()
    RETURNING epoch`.execute(db);
  return rows[0] ? Number(rows[0].epoch) : null;
}

/** Extends the lease while this holder keeps this epoch. False means the lease was taken over. */
export async function renewIslandLease(
  db: Db,
  islandId: string,
  holderId: string,
  epoch: number,
  ttlMs: number,
): Promise<boolean> {
  const result = await sql`
    UPDATE island_leases SET expires_at = ${ttl(ttlMs)}
    WHERE island_id = ${islandId} AND holder_id = ${holderId} AND epoch = ${epoch}`.execute(db);
  return result.numAffectedRows === 1n;
}

/** Expires the lease (the epoch is kept, so it keeps increasing for the next holder). */
export async function releaseIslandLease(db: Db, islandId: string, holderId: string, epoch: number): Promise<void> {
  await sql`
    UPDATE island_leases SET expires_at = now() - interval '1 second'
    WHERE island_id = ${islandId} AND holder_id = ${holderId} AND epoch = ${epoch}`.execute(db);
}

/** A character plays on one island at a time: the holder of its session is the only writer of its state. */
export async function acquireCharacterSession(
  db: Db,
  characterId: string,
  islandId: string,
  holderId: string,
  ttlMs: number,
): Promise<number | null> {
  const { rows } = await sql<{ epoch: string }>`
    INSERT INTO character_sessions (character_id, island_id, holder_id, epoch, expires_at)
    VALUES (${characterId}, ${islandId}, ${holderId}, 1, ${ttl(ttlMs)})
    ON CONFLICT (character_id) DO UPDATE
      SET island_id = EXCLUDED.island_id, holder_id = EXCLUDED.holder_id,
          epoch = character_sessions.epoch + 1, expires_at = EXCLUDED.expires_at
      WHERE character_sessions.expires_at < now()
    RETURNING epoch`.execute(db);
  return rows[0] ? Number(rows[0].epoch) : null;
}

/** Renews several sessions in one statement; returns the characters whose session was lost. */
export async function renewCharacterSessions(
  db: Db,
  holderId: string,
  sessions: ReadonlyMap<string, number>,
  ttlMs: number,
): Promise<string[]> {
  if (sessions.size === 0) return [];
  const ids = [...sessions.keys()];
  const epochs = [...sessions.values()];
  const { rows } = await sql<{ character_id: string }>`
    UPDATE character_sessions s SET expires_at = ${ttl(ttlMs)}
    FROM unnest(${ids}::uuid[], ${epochs}::bigint[]) AS mine(character_id, epoch)
    WHERE s.character_id = mine.character_id AND s.epoch = mine.epoch AND s.holder_id = ${holderId}
    RETURNING s.character_id`.execute(db);
  const renewed = new Set(rows.map((r) => r.character_id));
  return ids.filter((id) => !renewed.has(id));
}

export async function releaseCharacterSession(
  db: Db,
  characterId: string,
  holderId: string,
  epoch: number,
): Promise<void> {
  await sql`
    UPDATE character_sessions SET expires_at = now() - interval '1 second'
    WHERE character_id = ${characterId} AND holder_id = ${holderId} AND epoch = ${epoch}`.execute(db);
}
