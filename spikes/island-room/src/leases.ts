// Leases with fencing epochs (ADR 0004). Expiry uses the database clock, so process clocks never matter.
// Taking over an expired lease increments the epoch: a former holder that wakes up (GC pause, frozen VM,
// network partition) still believes it owns the island, but every write it attempts carries a stale epoch
// and is rejected by the checkpoint transaction.
import type { Db } from './db.ts';

/** Acquires the island lease if it is free or expired. Returns the new epoch, or null when held elsewhere. */
export async function acquireIslandLease(
  db: Db,
  islandId: string,
  holderId: string,
  ttlMs: number,
): Promise<number | null> {
  const { rows } = await db.query<{ epoch: string }>(
    `INSERT INTO island_leases (island_id, holder_id, epoch, expires_at)
     VALUES ($1, $2, 1, now() + make_interval(secs => $3 / 1000.0))
     ON CONFLICT (island_id) DO UPDATE
       SET holder_id = EXCLUDED.holder_id, epoch = island_leases.epoch + 1, expires_at = EXCLUDED.expires_at
       WHERE island_leases.expires_at < now()
     RETURNING epoch`,
    [islandId, holderId, ttlMs],
  );
  return rows[0] ? Number(rows[0].epoch) : null;
}

/**
 * Extends the lease if this holder still owns this epoch. Renewing after expiry is safe as long as nobody
 * took over, because a takeover changes the epoch. Returns false when the lease was lost.
 */
export async function renewIslandLease(
  db: Db,
  islandId: string,
  holderId: string,
  epoch: number,
  ttlMs: number,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE island_leases SET expires_at = now() + make_interval(secs => $4 / 1000.0)
     WHERE island_id = $1 AND holder_id = $2 AND epoch = $3`,
    [islandId, holderId, epoch, ttlMs],
  );
  return rowCount === 1;
}

export async function releaseIslandLease(db: Db, islandId: string, holderId: string, epoch: number): Promise<void> {
  // Expire rather than delete, so the epoch keeps increasing for the next holder.
  await db.query(
    `UPDATE island_leases SET expires_at = now() - interval '1 second' WHERE island_id = $1 AND holder_id = $2 AND epoch = $3`,
    [islandId, holderId, epoch],
  );
}

/** A character plays on one island at a time: the room holding its session is the only writer of its inventory. */
export async function acquireCharacterSession(
  db: Db,
  characterId: string,
  islandId: string,
  holderId: string,
  ttlMs: number,
): Promise<number | null> {
  const { rows } = await db.query<{ epoch: string }>(
    `INSERT INTO character_sessions (character_id, island_id, holder_id, epoch, expires_at)
     VALUES ($1, $2, $3, 1, now() + make_interval(secs => $4 / 1000.0))
     ON CONFLICT (character_id) DO UPDATE
       SET island_id = EXCLUDED.island_id, holder_id = EXCLUDED.holder_id,
           epoch = character_sessions.epoch + 1, expires_at = EXCLUDED.expires_at
       WHERE character_sessions.expires_at < now()
     RETURNING epoch`,
    [characterId, islandId, holderId, ttlMs],
  );
  return rows[0] ? Number(rows[0].epoch) : null;
}

export async function renewCharacterSessions(
  db: Db,
  holderId: string,
  sessions: ReadonlyMap<string, number>,
  ttlMs: number,
): Promise<string[]> {
  const lost: string[] = [];
  for (const [characterId, epoch] of sessions) {
    const { rowCount } = await db.query(
      `UPDATE character_sessions SET expires_at = now() + make_interval(secs => $4 / 1000.0)
       WHERE character_id = $1 AND holder_id = $2 AND epoch = $3`,
      [characterId, holderId, epoch, ttlMs],
    );
    if (rowCount !== 1) lost.push(characterId);
  }
  return lost;
}

export async function releaseCharacterSession(
  db: Db,
  characterId: string,
  holderId: string,
  epoch: number,
): Promise<void> {
  await db.query(
    `UPDATE character_sessions SET expires_at = now() - interval '1 second' WHERE character_id = $1 AND holder_id = $2 AND epoch = $3`,
    [characterId, holderId, epoch],
  );
}
