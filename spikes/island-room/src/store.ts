// Island and character persistence. The checkpoint writes the island and every changed character in
// ONE transaction, after checking that the writer still holds the island lease and each character
// session at the expected epochs (fencing). Items therefore can never exist both on the island and in
// an inventory, whatever crashes in between.
import { randomUUID } from 'node:crypto';
import type { Db } from './db.ts';

export interface Crop {
  readonly item: string;
  /** Server time (ms since epoch) when the crop was planted; growth is evaluated lazily from it. */
  readonly plantedAt: number;
  readonly growMs: number;
}

export interface IslandDocument {
  readonly schemaVersion: 1;
  /** Crops by cell key "x,y". */
  crops: Record<string, Crop>;
}

export type Inventory = Record<string, number>;

export class FencedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FencedError';
  }
}

export const ISLAND_SIZE = 10;

export function initialIsland(now: number): IslandDocument {
  const crops: Record<string, Crop> = {};
  for (let y = 0; y < ISLAND_SIZE; y++) {
    for (let x = 0; x < ISLAND_SIZE; x++)
      crops[`${x},${y}`] = { item: 'crop.carrot', plantedAt: now - 60_000, growMs: 60_000 };
  }
  return { schemaVersion: 1, crops };
}

export async function createIsland(db: Db, ownerAccountId: string, now: number): Promise<string> {
  const id = randomUUID();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO islands (id, owner_account_id) VALUES ($1, $2)', [id, ownerAccountId]);
    await client.query(
      'INSERT INTO island_state (island_id, schema_version, state_version, document, saved_at) VALUES ($1, 1, 0, $2, now())',
      [id, JSON.stringify(initialIsland(now))],
    );
    await client.query('COMMIT');
    return id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function loadIsland(
  db: Db,
  islandId: string,
): Promise<{ document: IslandDocument; stateVersion: number }> {
  const { rows } = await db.query<{ document: IslandDocument; state_version: string }>(
    'SELECT document, state_version FROM island_state WHERE island_id = $1',
    [islandId],
  );
  const row = rows[0];
  if (!row) throw new Error(`Island ${islandId} not found`);
  return { document: row.document, stateVersion: Number(row.state_version) };
}

export async function loadInventory(db: Db, characterId: string): Promise<Inventory> {
  const { rows } = await db.query<{ inventory: Inventory }>(
    'SELECT inventory FROM character_state WHERE character_id = $1',
    [characterId],
  );
  return rows[0]?.inventory ?? {};
}

export interface CheckpointInput {
  readonly islandId: string;
  readonly holderId: string;
  readonly epoch: number;
  readonly document: IslandDocument;
  readonly characters: readonly { readonly id: string; readonly sessionEpoch: number; readonly inventory: Inventory }[];
}

export interface CheckpointHooks {
  /** Test-only fault injection between the island write and the character writes. */
  afterIslandWrite?: () => Promise<void> | void;
}

/** Atomic, fenced checkpoint. Returns the new state version; throws FencedError if a lease was lost. */
export async function checkpoint(db: Db, input: CheckpointInput, hooks: CheckpointHooks = {}): Promise<number> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const lease = await client.query<{ holder_id: string; epoch: string }>(
      'SELECT holder_id, epoch FROM island_leases WHERE island_id = $1 FOR UPDATE',
      [input.islandId],
    );
    const held = lease.rows[0];
    if (!held || held.holder_id !== input.holderId || Number(held.epoch) !== input.epoch) {
      throw new FencedError(`island ${input.islandId}: lease epoch ${input.epoch} is no longer current`);
    }
    const updated = await client.query<{ state_version: string }>(
      'UPDATE island_state SET document = $2, state_version = state_version + 1, saved_at = now() WHERE island_id = $1 RETURNING state_version',
      [input.islandId, JSON.stringify(input.document)],
    );
    await hooks.afterIslandWrite?.();
    for (const character of input.characters) {
      const session = await client.query<{ holder_id: string; epoch: string; island_id: string }>(
        'SELECT holder_id, epoch, island_id FROM character_sessions WHERE character_id = $1 FOR UPDATE',
        [character.id],
      );
      const s = session.rows[0];
      if (
        !s ||
        s.holder_id !== input.holderId ||
        s.island_id !== input.islandId ||
        Number(s.epoch) !== character.sessionEpoch
      ) {
        throw new FencedError(
          `character ${character.id}: session epoch ${character.sessionEpoch} is no longer current`,
        );
      }
      await client.query(
        `INSERT INTO character_state (character_id, inventory, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (character_id) DO UPDATE SET inventory = EXCLUDED.inventory, updated_at = now()`,
        [character.id, JSON.stringify(character.inventory)],
      );
    }
    await client.query('COMMIT');
    return Number(updated.rows[0]?.state_version ?? 0);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
