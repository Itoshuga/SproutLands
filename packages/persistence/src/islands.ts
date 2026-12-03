// Accounts, islands, fenced checkpoints, restore points and island restores.
import type { LedgerEntry } from '@cozy/shared';
import { writeLedger } from './ledger.ts';
import { randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import type { Database, Db, Inventory } from './database.ts';
import { acquireIslandLease, releaseIslandLease } from './leases.ts';
import { AccountUnavailableError } from './tickets.ts';

export class FencedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FencedError';
  }
}

export class IslandUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IslandUnavailableError';
  }
}

export interface Versions {
  readonly schemaVersion: number;
  readonly contentVersion: string;
}

export interface PlayerSummary {
  readonly characterId: string;
  readonly characterName: string;
  readonly islandId: string;
  readonly islandName: string;
}

export interface CreateIslandInput {
  readonly accountId: string;
  readonly characterName: string;
  readonly islandName: string;
  readonly document: unknown;
  readonly versions: Versions;
}

/** The character and island of an account, or null before the island is created. */
export async function findPlayer(db: Db | Transaction<Database>, accountId: string): Promise<PlayerSummary | null> {
  const row = await db
    .selectFrom('characters as c')
    .innerJoin('islands as i', 'i.owner_account_id', 'c.account_id')
    .select(['c.id as characterId', 'c.display_name as characterName', 'i.id as islandId', 'i.name as islandName'])
    .where('c.account_id', '=', accountId)
    .executeTakeFirst();
  return row ?? null;
}

async function insertCharacterAndIsland(trx: Transaction<Database>, input: CreateIslandInput): Promise<PlayerSummary> {
  const characterId = randomUUID();
  const islandId = randomUUID();
  await trx
    .insertInto('characters')
    .values({ id: characterId, account_id: input.accountId, display_name: input.characterName })
    .execute();
  await trx
    .insertInto('character_state')
    .values({
      character_id: characterId,
      schema_version: input.versions.schemaVersion,
      content_version: input.versions.contentVersion,
      inventory: JSON.stringify({}),
      updated_at: sql<Date>`now()`,
    })
    .execute();
  await trx
    .insertInto('islands')
    .values({
      id: islandId,
      owner_account_id: input.accountId,
      name: input.islandName,
      seed: String(Math.floor(Math.random() * 2 ** 31)),
      status: 'active',
    })
    .execute();
  // Its owner is its first member, with every permission (lot 3.7).
  await trx
    .insertInto('island_members')
    .values({ island_id: islandId, account_id: input.accountId, role: 'owner', permissions: 31 })
    .execute();
  await trx
    .insertInto('island_state')
    .values({
      island_id: islandId,
      schema_version: input.versions.schemaVersion,
      content_version: input.versions.contentVersion,
      state_version: 0,
      document: JSON.stringify(input.document),
      saved_at: sql<Date>`now()`,
    })
    .execute();
  await registerModulesOf(trx, islandId, input.document);
  await trx
    .insertInto('audit_log')
    .values({
      island_id: islandId,
      actor: `account:${input.accountId}`,
      action: 'island_created',
      details: JSON.stringify({ islandName: input.islandName, characterName: input.characterName }),
    })
    .execute();
  return { characterId, characterName: input.characterName, islandId, islandName: input.islandName };
}

/**
 * Creates the character and the island of an account in one transaction. An account has one island, so
 * the operation is idempotent by nature: a repeated or concurrent request returns the existing island
 * with `created: false`. The account row is locked meanwhile, which serializes concurrent requests; the
 * unique constraints remain the last line of defence.
 */
export async function createIsland(db: Db, input: CreateIslandInput): Promise<PlayerSummary & { created: boolean }> {
  try {
    return await db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ status: string }>`
        SELECT status FROM accounts WHERE id = ${input.accountId} FOR UPDATE`.execute(trx);
      if (rows[0]?.status !== 'active')
        throw new AccountUnavailableError(`account ${input.accountId} cannot create an island`);
      const existing = await findPlayer(trx, input.accountId);
      if (existing) return { ...existing, created: false };
      return { ...(await insertCharacterAndIsland(trx, input)), created: true };
    });
  } catch (error) {
    const existing = (error as { code?: string }).code === '23505' ? await findPlayer(db, input.accountId) : null;
    if (existing) return { ...existing, created: false };
    throw error;
  }
}

/** Creates an account with its character and its island, atomically (tests, measurements, drills). */
export async function createPlayer(
  db: Db,
  input: { displayName: string; islandName: string; document: unknown; versions: Versions },
): Promise<{ accountId: string; characterId: string; islandId: string }> {
  const accountId = randomUUID();
  const created = await db.transaction().execute(async (trx) => {
    await trx.insertInto('accounts').values({ id: accountId, status: 'active', deleted_at: null }).execute();
    return insertCharacterAndIsland(trx, {
      accountId,
      characterName: input.displayName,
      islandName: input.islandName,
      document: input.document,
      versions: input.versions,
    });
  });
  return { accountId, characterId: created.characterId, islandId: created.islandId };
}

export async function loadIslandState(
  db: Db,
  islandId: string,
): Promise<{ document: unknown; stateVersion: number } & Versions> {
  const row = await db.selectFrom('island_state').selectAll().where('island_id', '=', islandId).executeTakeFirst();
  if (!row) throw new IslandUnavailableError(`island ${islandId} not found`);
  return {
    document: row.document,
    stateVersion: Number(row.state_version),
    schemaVersion: row.schema_version,
    contentVersion: row.content_version,
  };
}

export async function loadInventory(db: Db, characterId: string): Promise<Inventory> {
  const row = await db
    .selectFrom('character_state')
    .select('inventory')
    .where('character_id', '=', characterId)
    .executeTakeFirst();
  return row?.inventory ?? {};
}

async function assertIslandLease(
  trx: Transaction<Database>,
  islandId: string,
  holderId: string,
  epoch: number,
): Promise<void> {
  const { rows } = await sql<{ holder_id: string; epoch: string }>`
    SELECT holder_id, epoch FROM island_leases WHERE island_id = ${islandId} FOR UPDATE`.execute(trx);
  const lease = rows[0];
  if (!lease || lease.holder_id !== holderId || Number(lease.epoch) !== epoch) {
    throw new FencedError(`island ${islandId}: lease epoch ${epoch} is no longer current`);
  }
}

export interface CheckpointInput extends Versions {
  readonly islandId: string;
  readonly holderId: string;
  readonly epoch: number;
  readonly document: unknown;
  readonly characters: readonly { readonly id: string; readonly sessionEpoch: number; readonly inventory: Inventory }[];
  /** Version of the character documents written (their own schema; the island's by default). */
  readonly characterSchemaVersion?: number;
  /** What went in and out of the island's chests since the last save, written with it. */
  readonly transfers?: readonly ChestTransfer[];
  /** Modules the island was extended with since the last save, registered with the document (phase 4). */
  readonly unlocks?: readonly ModuleUnlock[];
  /** Entries of the register of the Solins made since the last save, written with the balances (D-24). */
  readonly ledger?: readonly LedgerEntry[];
}

/** An extension of the island: the module, its template, who paid what, for which request. */
export interface ModuleUnlock {
  readonly mx: number;
  readonly my: number;
  readonly templateId: string;
  readonly characterId: string;
  readonly cost: readonly { readonly item: string; readonly qty: number }[];
  readonly requestId: string;
  readonly unlockedAt: Date;
  /** The key of the register's entry that paid its Solins, when it cost any (lot 6.5). */
  readonly ledgerKey?: string | undefined;
}

/** A module of the registry, as listed. */
export interface RegisteredModule {
  readonly mx: number;
  readonly my: number;
  readonly templateId: string;
  readonly unlockedAt: Date;
  readonly unlockedBy: string | null;
  readonly cost: readonly { readonly item: string; readonly qty: number }[];
  readonly requestId: string | null;
}

/** One kind of item put in (qty > 0) or taken out (qty < 0) of a chest by a character, by one request. */
export interface ChestTransfer {
  readonly chestId: string;
  readonly characterId: string;
  readonly item: string;
  readonly qty: number;
  readonly requestId: string;
  readonly occurredAt: Date;
}

export interface CheckpointHooks {
  /** Test-only fault injection between the island write and the character writes. */
  afterIslandWrite?: () => Promise<void> | void;
}

/**
 * Writes the island and every changed character in ONE transaction, after checking under row locks
 * that the writer still holds the island lease and each character session (fencing). Six round trips
 * whatever the number of characters (the spike's per-character loop needed about twenty).
 */
export async function checkpoint(db: Db, input: CheckpointInput, hooks: CheckpointHooks = {}): Promise<number> {
  return db.transaction().execute(async (trx) => {
    await assertIslandLease(trx, input.islandId, input.holderId, input.epoch);
    const updated = await trx
      .updateTable('island_state')
      .set({
        document: JSON.stringify(input.document),
        state_version: sql`state_version + 1`,
        schema_version: input.schemaVersion,
        content_version: input.contentVersion,
        saved_at: sql<Date>`now()`,
      })
      .where('island_id', '=', input.islandId)
      .returning('state_version')
      .executeTakeFirstOrThrow();
    await hooks.afterIslandWrite?.();

    if (input.characters.length > 0) {
      const ids = input.characters.map((c) => c.id);
      const { rows } = await sql<{ character_id: string; holder_id: string; epoch: string; island_id: string }>`
        SELECT character_id, holder_id, epoch, island_id FROM character_sessions
        WHERE character_id = ANY(${ids}::uuid[]) FOR UPDATE`.execute(trx);
      const sessions = new Map(rows.map((r) => [r.character_id, r]));
      for (const character of input.characters) {
        const s = sessions.get(character.id);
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
      }
      const inventories = input.characters.map((c) => JSON.stringify(c.inventory));
      await sql`
        INSERT INTO character_state (character_id, schema_version, content_version, inventory, updated_at)
        SELECT id, ${input.characterSchemaVersion ?? input.schemaVersion}, ${input.contentVersion}, inventory, now()
        FROM unnest(${ids}::uuid[], ${inventories}::jsonb[]) AS batch(id, inventory)
        ON CONFLICT (character_id) DO UPDATE
          SET inventory = EXCLUDED.inventory, schema_version = EXCLUDED.schema_version,
              content_version = EXCLUDED.content_version, updated_at = now()`.execute(trx);
    }
    if (input.transfers && input.transfers.length > 0) {
      await trx
        .insertInto('chest_transfers')
        .values(
          input.transfers.map((t) => ({
            island_id: input.islandId,
            chest_id: t.chestId,
            character_id: t.characterId,
            item: t.item,
            qty: t.qty,
            request_id: t.requestId,
            occurred_at: t.occurredAt,
          })),
        )
        .execute();
    }
    if (input.ledger && input.ledger.length > 0)
      await writeLedger(trx, input.ledger, { islandId: input.islandId, contentVersion: input.contentVersion });
    if (input.unlocks && input.unlocks.length > 0) {
      // A module registered twice is a bug, never a case to absorb: the primary key refuses it, and the
      // whole save with it.
      await trx
        .insertInto('island_modules')
        .values(
          input.unlocks.map((u) => ({
            island_id: input.islandId,
            mx: u.mx,
            my: u.my,
            template_id: u.templateId,
            unlocked_at: u.unlockedAt,
            unlocked_by: u.characterId,
            cost: JSON.stringify(u.cost),
            request_id: u.requestId,
            // The entry that paid its Solins, written just before in the same transaction (lot 6.5).
            ledger_entry_id: u.ledgerKey
              ? sql<string>`(SELECT id FROM ledger_entries WHERE idempotency_key = ${u.ledgerKey})`
              : null,
          })),
        )
        .execute();
    }
    return Number(updated.state_version);
  });
}

/**
 * Housekeeping (decision D-18): deletes the chest journal's rows older than `days`, in batches so that no
 * long lock holds the table while islands save. Returns how many rows went.
 */
export async function purgeChestTransfers(db: Db, days: number, batch = 5_000): Promise<number> {
  let purged = 0;
  for (;;) {
    const result = await sql`
      DELETE FROM chest_transfers WHERE id IN (
        SELECT id FROM chest_transfers
        WHERE occurred_at < now() - make_interval(days => ${days})
        LIMIT ${batch})`.execute(db);
    const deleted = Number(result.numAffectedRows ?? 0n);
    purged += deleted;
    if (deleted < batch) return purged;
  }
}

/** The modules an island was extended with, oldest first (the starting module is not one). */
export async function listIslandModules(db: Db | Transaction<Database>, islandId: string): Promise<RegisteredModule[]> {
  const rows = await db
    .selectFrom('island_modules')
    .select(['mx', 'my', 'template_id', 'unlocked_at', 'unlocked_by', 'cost', 'request_id'])
    .where('island_id', '=', islandId)
    .orderBy('unlocked_at')
    .orderBy('mx')
    .orderBy('my')
    .execute();
  return rows.map((r) => ({
    mx: r.mx,
    my: r.my,
    templateId: r.template_id,
    unlockedAt: r.unlocked_at,
    unlockedBy: r.unlocked_by,
    cost: r.cost,
    requestId: r.request_id,
  }));
}

/** An extension as the island's members see it (lot 4.7): where, when, who paid, and what. */
export interface ExtensionRecord {
  readonly mx: number;
  readonly my: number;
  readonly templateId: string;
  readonly unlockedAt: Date;
  /** The name of the character who paid; null for modules registered without a payer (backfilled, restored). */
  readonly unlockedBy: string | null;
  readonly cost: readonly { readonly item: string; readonly qty: number }[];
}

/** The register of an island's extensions, oldest first, with the names of who paid for them. */
export async function listExtensionRecords(db: Db, islandId: string): Promise<ExtensionRecord[]> {
  const rows = await db
    .selectFrom('island_modules as m')
    .leftJoin('characters as c', 'c.id', 'm.unlocked_by')
    .select(['m.mx', 'm.my', 'm.template_id', 'm.unlocked_at', 'm.cost', 'c.display_name'])
    .where('m.island_id', '=', islandId)
    .orderBy('m.unlocked_at')
    .orderBy('m.mx')
    .orderBy('m.my')
    .execute();
  return rows.map((r) => ({
    mx: r.mx,
    my: r.my,
    templateId: r.template_id,
    unlockedAt: r.unlocked_at,
    unlockedBy: r.display_name,
    cost: r.cost,
  }));
}

/** The extension modules of a document: every module but the starting one, as "mx,my" keys. */
function extensionKeys(document: unknown): string[] {
  const modules = (document as { modules?: Record<string, { templateId?: string }> } | null)?.modules ?? {};
  return Object.keys(modules).filter((key) => key !== '0,0');
}

/** Registers the extension modules a new or restored document holds and the registry lacks (no payer). */
async function registerModulesOf(trx: Transaction<Database>, islandId: string, document: unknown): Promise<string[]> {
  const modules = (document as { modules?: Record<string, { templateId?: string }> }).modules ?? {};
  const known = new Set((await listIslandModules(trx, islandId)).map((m) => `${m.mx},${m.my}`));
  const missing = extensionKeys(document).filter((key) => !known.has(key));
  if (missing.length > 0)
    await trx
      .insertInto('island_modules')
      .values(
        missing.map((key) => {
          const [mx = 0, my = 0] = key.split(',').map(Number);
          return { island_id: islandId, mx, my, template_id: modules[key]?.templateId ?? 'unknown' };
        }),
      )
      .execute();
  return missing;
}

/** The latest transfers of an island's chests, newest first (support, and the future journal screen). */
export async function listChestTransfers(db: Db, islandId: string, limit = 100): Promise<ChestTransfer[]> {
  const rows = await db
    .selectFrom('chest_transfers')
    .select(['chest_id', 'character_id', 'item', 'qty', 'request_id', 'occurred_at'])
    .where('island_id', '=', islandId)
    .orderBy('occurred_at', 'desc')
    .orderBy('id', 'desc')
    .limit(limit)
    .execute();
  return rows.map((r) => ({
    chestId: r.chest_id,
    characterId: r.character_id,
    item: r.item,
    qty: r.qty,
    requestId: r.request_id,
    occurredAt: new Date(r.occurred_at),
  }));
}

export type SnapshotReason = Database['island_state_snapshots']['reason'];

/** Copies the current island state into a restore point. Returns the snapshot id. */
export async function createSnapshot(
  db: Db | Transaction<Database>,
  islandId: string,
  reason: SnapshotReason,
): Promise<string> {
  const { rows } = await sql<{ id: string }>`
    INSERT INTO island_state_snapshots (island_id, state_version, schema_version, content_version, document, reason)
    SELECT island_id, state_version, schema_version, content_version, document, ${reason}
    FROM island_state WHERE island_id = ${islandId}
    RETURNING id`.execute(db);
  const row = rows[0];
  if (!row) throw new IslandUnavailableError(`island ${islandId} not found`);
  return row.id;
}

/**
 * A periodic restore point (lot 4.8): a copy of the island's stored state, made only when the island has no
 * periodic point younger than `everyMs` and no point of this very version (an island unchanged since its last
 * point is not copied again). Returns the new point's id, or null when none was due.
 */
export async function snapshotIfDue(db: Db, islandId: string, everyMs: number): Promise<string | null> {
  const { rows } = await sql<{ id: string }>`
    INSERT INTO island_state_snapshots (island_id, state_version, schema_version, content_version, document, reason)
    SELECT s.island_id, s.state_version, s.schema_version, s.content_version, s.document, 'periodic'
    FROM island_state s
    WHERE s.island_id = ${islandId}
      AND NOT EXISTS (
        SELECT 1 FROM island_state_snapshots p
        WHERE p.island_id = s.island_id
          AND (p.state_version = s.state_version
            OR (p.reason = 'periodic' AND p.created_at > now() - make_interval(secs => ${everyMs / 1000}))))
    RETURNING id`.execute(db);
  return rows[0]?.id ?? null;
}

/**
 * Deletes the periodic restore points of each island beyond its `kept` most recent. Points made by hand, before
 * a migration or before a restore are never deleted here. Safe to run twice, in batches.
 */
export async function purgePeriodicSnapshots(db: Db, kept: number, batch = 1_000): Promise<number> {
  let purged = 0;
  for (;;) {
    const result = await sql`
      DELETE FROM island_state_snapshots WHERE id IN (
        SELECT id FROM (
          SELECT id, row_number() OVER (PARTITION BY island_id ORDER BY created_at DESC, id DESC) AS rank
          FROM island_state_snapshots WHERE reason = 'periodic') ranked
        WHERE rank > ${kept}
        LIMIT ${batch})`.execute(db);
    const deleted = Number(result.numAffectedRows ?? 0n);
    purged += deleted;
    if (deleted < batch) return purged;
  }
}

export async function listSnapshots(db: Db, islandId: string) {
  return db
    .selectFrom('island_state_snapshots')
    .select(['id', 'state_version', 'reason', 'created_at'])
    .where('island_id', '=', islandId)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
}

/** What putting an island back to a restore point would do (lot 4.8), shown to support before doing it. */
export interface RestorePreview {
  readonly current: { readonly stateVersion: number; readonly modules: readonly string[]; readonly objects: number };
  readonly point: {
    readonly id: string;
    readonly reason: SnapshotReason;
    readonly createdAt: Date;
    readonly stateVersion: number;
    readonly modules: readonly string[];
    readonly objects: number;
  };
  /** Extensions the restore undoes, with who paid what: they go to the audit, for a compensation decision. */
  readonly dropped: readonly RegisteredModule[];
  /** Extensions of the point the island no longer has: registered again, without a payer. */
  readonly regained: readonly string[];
}

const moduleKeys = (document: unknown): string[] =>
  Object.keys((document as { modules?: Record<string, unknown> } | null)?.modules ?? {}).sort();
const objectCount = (document: unknown): number => ((document as { objects?: unknown[] } | null)?.objects ?? []).length;

/** Restore points are numbered: anything else names none (and never reaches the database). */
const SNAPSHOT_ID = /^[1-9]\d{0,17}$/;

/** Compares an island with one of its restore points, changing nothing. */
export async function restorePreview(db: Db, islandId: string, snapshotId: string): Promise<RestorePreview> {
  if (!SNAPSHOT_ID.test(snapshotId))
    throw new IslandUnavailableError(`snapshot ${snapshotId} does not belong to island ${islandId}`);
  const snapshot = await db
    .selectFrom('island_state_snapshots')
    .selectAll()
    .where('id', '=', snapshotId)
    .where('island_id', '=', islandId)
    .executeTakeFirst();
  if (!snapshot) throw new IslandUnavailableError(`snapshot ${snapshotId} does not belong to island ${islandId}`);
  const current = await loadIslandState(db, islandId);
  const kept = new Set(extensionKeys(snapshot.document));
  const registered = await listIslandModules(db, islandId);
  const known = new Set(registered.map((m) => `${m.mx},${m.my}`));
  return {
    current: {
      stateVersion: current.stateVersion,
      modules: moduleKeys(current.document),
      objects: objectCount(current.document),
    },
    point: {
      id: snapshot.id,
      reason: snapshot.reason,
      createdAt: new Date(snapshot.created_at),
      stateVersion: Number(snapshot.state_version),
      modules: moduleKeys(snapshot.document),
      objects: objectCount(snapshot.document),
    },
    dropped: registered.filter((m) => !kept.has(`${m.mx},${m.my}`)),
    regained: [...kept].filter((key) => !known.has(key)).sort(),
  };
}

/**
 * Support operation: puts an island back to a restore point. The island must be unloaded: the restore
 * takes its lease (which also fences any room that might still believe it owns it), saves the current
 * state as a "before_restore" point, writes the snapshot under a NEW state version (versions never go
 * back) and records who did it. Character inventories are deliberately untouched (data model §9):
 * compensations, if any, are separate traced operations.
 */
export async function restoreIsland(
  db: Db,
  input: {
    islandId: string;
    snapshotId: string;
    operator: string;
    reason: string;
    holderId: string;
    leaseTtlMs: number;
  },
): Promise<{ fromVersion: number; toVersion: number; beforeRestoreSnapshotId: string }> {
  if (!SNAPSHOT_ID.test(input.snapshotId))
    throw new IslandUnavailableError(`snapshot ${input.snapshotId} does not belong to island ${input.islandId}`);
  const epoch = await acquireIslandLease(db, input.islandId, input.holderId, input.leaseTtlMs);
  if (epoch === null)
    throw new IslandUnavailableError(`island ${input.islandId} is loaded: unload it before restoring`);
  try {
    return await db.transaction().execute(async (trx) => {
      await assertIslandLease(trx, input.islandId, input.holderId, epoch);
      const snapshot = await trx
        .selectFrom('island_state_snapshots')
        .selectAll()
        .where('id', '=', input.snapshotId)
        .where('island_id', '=', input.islandId)
        .executeTakeFirst();
      if (!snapshot)
        throw new IslandUnavailableError(`snapshot ${input.snapshotId} does not belong to island ${input.islandId}`);
      const current = await loadIslandState(trx, input.islandId);
      const beforeRestoreSnapshotId = await createSnapshot(trx, input.islandId, 'before_restore');
      const updated = await trx
        .updateTable('island_state')
        .set({
          document: JSON.stringify(snapshot.document),
          state_version: sql`state_version + 1`,
          schema_version: snapshot.schema_version,
          content_version: snapshot.content_version,
          saved_at: sql<Date>`now()`,
        })
        .where('island_id', '=', input.islandId)
        .returning('state_version')
        .executeTakeFirstOrThrow();
      const toVersion = Number(updated.state_version);
      // The registry follows the restored document: modules it no longer holds leave the registry (their
      // rows, with who paid what, go to the audit for a refund decision); modules it holds and the
      // registry lacks are registered without a payer.
      const restoredKeys = new Set(extensionKeys(snapshot.document));
      const dropped = (await listIslandModules(trx, input.islandId)).filter(
        (m) => !restoredKeys.has(`${m.mx},${m.my}`),
      );
      for (const m of dropped)
        await trx
          .deleteFrom('island_modules')
          .where('island_id', '=', input.islandId)
          .where('mx', '=', m.mx)
          .where('my', '=', m.my)
          .execute();
      const registered = await registerModulesOf(trx, input.islandId, snapshot.document);
      await trx
        .insertInto('audit_log')
        .values({
          island_id: input.islandId,
          actor: input.operator,
          action: 'island_restored',
          details: JSON.stringify({
            reason: input.reason,
            snapshotId: input.snapshotId,
            snapshotStateVersion: Number(snapshot.state_version),
            fromVersion: current.stateVersion,
            toVersion,
            beforeRestoreSnapshotId,
            modulesDropped: dropped,
            modulesRegistered: registered,
          }),
        })
        .execute();
      return { fromVersion: current.stateVersion, toVersion, beforeRestoreSnapshotId };
    });
  } finally {
    await releaseIslandLease(db, input.islandId, input.holderId, epoch);
  }
}
