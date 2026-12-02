// Integration tests on a real PostgreSQL (DATABASE_URL): schema constraints, migrations, leases,
// fenced atomic checkpoints, restore points and island restores.
import { randomUUID } from 'node:crypto';
import { NO_MIGRATIONS, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acquireCharacterSession,
  acquireIslandLease,
  checkpoint,
  createPlayer,
  createSnapshot,
  type Db,
  FencedError,
  IslandUnavailableError,
  listChestTransfers,
  listExtensionRecords,
  listIslandModules,
  listSnapshots,
  loadInventory,
  loadIslandState,
  migrateToLatest,
  migrator,
  renewCharacterSessions,
  restoreIsland,
  restorePreview,
} from '../src/index.ts';
import { DATABASE_URL, freshDatabase, freshSchema, VERSIONS, wait } from './helpers.ts';

describe.skipIf(!DATABASE_URL)('persistence on PostgreSQL', () => {
  let db: Db;
  let drop: () => Promise<void>;
  let schema: string;
  const newPlayer = (name = 'Alice') =>
    createPlayer(db, {
      displayName: name,
      islandName: `Île de ${name}`,
      document: { crops: { '1,1': 'carrot' } },
      versions: VERSIONS,
    });

  beforeAll(async () => {
    ({ db, drop, schema } = await freshSchema());
  });
  afterAll(async () => {
    await drop();
  });

  describe('schema and migrations', () => {
    it('creates an account with its character and island, at state version 0', async () => {
      const { accountId, characterId, islandId } = await newPlayer();
      const state = await loadIslandState(db, islandId);
      expect(state).toMatchObject({ stateVersion: 0, schemaVersion: 1, contentVersion: '0.1.0' });
      expect(await loadInventory(db, characterId)).toEqual({});
      const island = await db
        .selectFrom('islands')
        .select('owner_account_id')
        .where('id', '=', islandId)
        .executeTakeFirstOrThrow();
      expect(island.owner_account_id).toBe(accountId);
    });

    it('allows one island per account (database constraint, not only application code)', async () => {
      const { accountId } = await newPlayer('Bob');
      const second = sql`INSERT INTO islands (id, owner_account_id, name, seed, status)
        VALUES (gen_random_uuid(), ${accountId}, 'Second', 1, 'active')`.execute(db);
      await expect(second).rejects.toThrow(/islands_owner_account_id_key/);
    });

    it('re-running migrations is a no-op, and every migration rolls back cleanly', async () => {
      expect(await migrateToLatest(db, schema)).toEqual([]);
      // A database of its own: dropping tables here must not race with the other files' migrations.
      const scratch = await freshDatabase();
      const { error } = await migrator(scratch.db).migrateTo(NO_MIGRATIONS);
      expect(error).toBeUndefined();
      const { rows } = await sql<{ n: string }>`SELECT count(*) AS n FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name NOT LIKE 'kysely_%'`.execute(scratch.db);
      expect(Number(rows[0]?.n)).toBe(0);
      await scratch.drop();
    }, 30_000); // a database of its own, created then migrated up and down: slow under a full parallel run
  });

  describe('fenced atomic checkpoints', () => {
    it('writes the island and several inventories in one transaction', async () => {
      const alice = await newPlayer('Carol');
      const bob = await newPlayer('Dan');
      const epoch = (await acquireIslandLease(db, alice.islandId, 'room-1', 10_000)) ?? 0;
      const aliceSession =
        (await acquireCharacterSession(db, alice.characterId, alice.islandId, 'room-1', 10_000)) ?? 0;
      const bobSession = (await acquireCharacterSession(db, bob.characterId, alice.islandId, 'room-1', 10_000)) ?? 0;
      const version = await checkpoint(db, {
        ...VERSIONS,
        islandId: alice.islandId,
        holderId: 'room-1',
        epoch,
        document: { crops: {} },
        characters: [
          { id: alice.characterId, sessionEpoch: aliceSession, inventory: { 'item.carrot': 1 } },
          { id: bob.characterId, sessionEpoch: bobSession, inventory: { 'item.log': 2 } },
        ],
      });
      expect(version).toBe(1);
      expect(await loadInventory(db, alice.characterId)).toEqual({ 'item.carrot': 1 });
      expect(await loadInventory(db, bob.characterId)).toEqual({ 'item.log': 2 });
    });

    it('rolls back everything when the transaction fails half-way', async () => {
      const p = await newPlayer('Eve');
      const epoch = (await acquireIslandLease(db, p.islandId, 'room-1', 10_000)) ?? 0;
      const session = (await acquireCharacterSession(db, p.characterId, p.islandId, 'room-1', 10_000)) ?? 0;
      const attempt = checkpoint(
        db,
        {
          ...VERSIONS,
          islandId: p.islandId,
          holderId: 'room-1',
          epoch,
          document: { crops: {} },
          characters: [{ id: p.characterId, sessionEpoch: session, inventory: { 'item.carrot': 1 } }],
        },
        { afterIslandWrite: () => Promise.reject(new Error('simulated crash')) },
      );
      await expect(attempt).rejects.toThrow('simulated crash');
      expect((await loadIslandState(db, p.islandId)).stateVersion).toBe(0);
      expect(await loadInventory(db, p.characterId)).toEqual({});
    });

    it('writes the chest transfers with the island, and none when the save fails', async () => {
      const p = await newPlayer('Fay');
      const epoch = (await acquireIslandLease(db, p.islandId, 'room-1', 10_000)) ?? 0;
      const session = (await acquireCharacterSession(db, p.characterId, p.islandId, 'room-1', 10_000)) ?? 0;
      const save = (requestId: string, hooks = {}) =>
        checkpoint(
          db,
          {
            ...VERSIONS,
            islandId: p.islandId,
            holderId: 'room-1',
            epoch,
            document: { crops: {} },
            characters: [{ id: p.characterId, sessionEpoch: session, inventory: {} }],
            transfers: [
              {
                chestId: 'chest-1',
                characterId: p.characterId,
                item: 'item.log',
                qty: 5,
                requestId,
                occurredAt: new Date(1_000),
              },
              {
                chestId: 'chest-1',
                characterId: p.characterId,
                item: 'item.stone',
                qty: -2,
                requestId,
                occurredAt: new Date(1_000),
              },
            ],
          },
          hooks,
        );
      await expect(save('request-a', { afterIslandWrite: () => Promise.reject(new Error('crash')) })).rejects.toThrow();
      expect(await listChestTransfers(db, p.islandId)).toEqual([]);
      await save('request-a');
      expect((await listChestTransfers(db, p.islandId)).map((t) => [t.item, t.qty, t.requestId])).toEqual([
        ['item.stone', -2, 'request-a'],
        ['item.log', 5, 'request-a'],
      ]);
      await expect(save('request-a')).rejects.toThrow(); // the same request twice: refused by the database
      expect(await listChestTransfers(db, p.islandId)).toHaveLength(2);
    });

    it('rejects a writer whose island lease or character session was taken over', async () => {
      const p = await newPlayer('Fay');
      const stale = (await acquireIslandLease(db, p.islandId, 'room-old', 100)) ?? 0;
      const staleSession = (await acquireCharacterSession(db, p.characterId, p.islandId, 'room-old', 100)) ?? 0;
      await wait(200);
      const fresh = (await acquireIslandLease(db, p.islandId, 'room-new', 10_000)) ?? 0;
      expect(fresh).toBe(stale + 1);
      const write = (holderId: string, epoch: number) =>
        checkpoint(db, {
          ...VERSIONS,
          islandId: p.islandId,
          holderId,
          epoch,
          document: {},
          characters: [{ id: p.characterId, sessionEpoch: staleSession, inventory: { x: 1 } }],
        });
      await expect(write('room-old', stale)).rejects.toBeInstanceOf(FencedError); // island lease lost
      await expect(write('room-new', fresh)).rejects.toBeInstanceOf(FencedError); // character session still the old room's
      expect(await renewCharacterSessions(db, 'room-new', new Map([[p.characterId, staleSession]]), 10_000)).toEqual([
        p.characterId,
      ]);
    });
  });

  describe('restore points and island restores', () => {
    it('restores an unloaded island under a new version, keeping a before-restore point and an audit entry', async () => {
      const p = await newPlayer('Gus');
      const good = await createSnapshot(db, p.islandId, 'manual');
      const epoch = (await acquireIslandLease(db, p.islandId, 'room-1', 10_000)) ?? 0;
      const session = (await acquireCharacterSession(db, p.characterId, p.islandId, 'room-1', 10_000)) ?? 0;
      await checkpoint(db, {
        ...VERSIONS,
        islandId: p.islandId,
        holderId: 'room-1',
        epoch,
        document: { crops: {}, griefed: true },
        characters: [{ id: p.characterId, sessionEpoch: session, inventory: { 'item.carrot': 3 } }],
      });

      // Refused while a room holds the island.
      const busy = restoreIsland(db, {
        islandId: p.islandId,
        snapshotId: good,
        operator: 'operator:test',
        reason: 'griefing',
        holderId: 'support',
        leaseTtlMs: 5_000,
      });
      await expect(busy).rejects.toBeInstanceOf(IslandUnavailableError);

      await sql`UPDATE island_leases SET expires_at = now() - interval '1 second' WHERE island_id = ${p.islandId}`.execute(
        db,
      );
      const result = await restoreIsland(db, {
        islandId: p.islandId,
        snapshotId: good,
        operator: 'operator:test',
        reason: 'griefing',
        holderId: 'support',
        leaseTtlMs: 5_000,
      });
      expect(result).toMatchObject({ fromVersion: 1, toVersion: 2 });

      const state = await loadIslandState(db, p.islandId);
      expect(state.stateVersion).toBe(2); // versions only move forward
      expect(state.document).toEqual({ crops: { '1,1': 'carrot' } });
      expect(await loadInventory(db, p.characterId)).toEqual({ 'item.carrot': 3 }); // inventories untouched
      expect((await listSnapshots(db, p.islandId)).map((s) => s.reason)).toEqual(['before_restore', 'manual']);
      const audit = await db
        .selectFrom('audit_log')
        .selectAll()
        .where('island_id', '=', p.islandId)
        .where('action', '=', 'island_restored') // the creation is audited too
        .executeTakeFirstOrThrow();
      expect(audit).toMatchObject({ actor: 'operator:test', action: 'island_restored' });
      expect(audit.details).toMatchObject({ reason: 'griefing', fromVersion: 1, toVersion: 2 });

      // The room that owned the island before the restore can never write over it.
      await expect(
        checkpoint(db, {
          ...VERSIONS,
          islandId: p.islandId,
          holderId: 'room-1',
          epoch,
          document: { stale: true },
          characters: [],
        }),
      ).rejects.toBeInstanceOf(FencedError);
    });

    it('registers extensions with the island they change, never alone, and never twice', async () => {
      const p = await newPlayer('Lou');
      const epoch = (await acquireIslandLease(db, p.islandId, 'room-1', 10_000)) ?? 0;
      const session = (await acquireCharacterSession(db, p.characterId, p.islandId, 'room-1', 10_000)) ?? 0;
      const unlock = {
        mx: 0,
        my: -1,
        templateId: 'module.meadow',
        characterId: p.characterId,
        cost: [{ item: 'item.log', qty: 20 }],
        requestId: 'request-x',
        unlockedAt: new Date(5_000),
      };
      const save = (hooks = {}) =>
        checkpoint(
          db,
          {
            ...VERSIONS,
            islandId: p.islandId,
            holderId: 'room-1',
            epoch,
            document: { modules: { '0,0': {}, '0,-1': { templateId: 'module.meadow' } } },
            characters: [{ id: p.characterId, sessionEpoch: session, inventory: {} }],
            unlocks: [unlock],
          },
          hooks,
        );
      await expect(save({ afterIslandWrite: () => Promise.reject(new Error('crash')) })).rejects.toThrow();
      expect(await listIslandModules(db, p.islandId)).toEqual([]);
      await save();
      expect(await listIslandModules(db, p.islandId)).toEqual([
        {
          mx: 0,
          my: -1,
          templateId: 'module.meadow',
          unlockedAt: new Date(5_000),
          unlockedBy: p.characterId,
          cost: [{ item: 'item.log', qty: 20 }],
          requestId: 'request-x',
        },
      ]);
      await expect(save()).rejects.toThrow(); // the same module twice: refused, with the whole save
      expect(await listIslandModules(db, p.islandId)).toHaveLength(1);
      // The register the members read (lot 4.7): who paid, by name.
      expect(await listExtensionRecords(db, p.islandId)).toEqual([
        {
          mx: 0,
          my: -1,
          templateId: 'module.meadow',
          unlockedAt: new Date(5_000),
          unlockedBy: 'Lou',
          cost: [{ item: 'item.log', qty: 20 }],
        },
      ]);
    });

    it('registers the extension modules of a new island, and follows a restore, keeping what it drops', async () => {
      const p = await createPlayer(db, {
        displayName: 'Mia',
        islandName: 'Île de Mia',
        document: { modules: { '0,0': {}, '-1,0': { templateId: 'module.pond' } } },
        versions: VERSIONS,
      });
      expect((await listIslandModules(db, p.islandId)).map((m) => [m.mx, m.my, m.templateId, m.unlockedBy])).toEqual([
        [-1, 0, 'module.pond', null],
      ]);
      expect((await listExtensionRecords(db, p.islandId)).map((r) => r.unlockedBy)).toEqual([null]); // no payer
      const before = await createSnapshot(db, p.islandId, 'manual');
      const epoch = (await acquireIslandLease(db, p.islandId, 'room-1', 10_000)) ?? 0;
      const session = (await acquireCharacterSession(db, p.characterId, p.islandId, 'room-1', 10_000)) ?? 0;
      await checkpoint(db, {
        ...VERSIONS,
        islandId: p.islandId,
        holderId: 'room-1',
        epoch,
        document: {
          modules: { '0,0': {}, '-1,0': { templateId: 'module.pond' }, '0,1': { templateId: 'module.grove' } },
        },
        characters: [{ id: p.characterId, sessionEpoch: session, inventory: {} }],
        unlocks: [
          {
            mx: 0,
            my: 1,
            templateId: 'module.grove',
            characterId: p.characterId,
            cost: [{ item: 'item.log', qty: 30 }],
            requestId: 'request-y',
            unlockedAt: new Date(),
          },
        ],
      });
      await sql`UPDATE island_leases SET expires_at = now() - interval '1 second' WHERE island_id = ${p.islandId}`.execute(
        db,
      );
      // What support is shown first (lot 4.8): the extension the restore would undo, with who paid what.
      const preview = await restorePreview(db, p.islandId, before);
      expect(preview).toMatchObject({
        current: { stateVersion: 1, modules: ['-1,0', '0,0', '0,1'], objects: 0 },
        point: { id: before, reason: 'manual', stateVersion: 0, modules: ['-1,0', '0,0'] },
        dropped: [{ mx: 0, my: 1, unlockedBy: p.characterId, cost: [{ item: 'item.log', qty: 30 }] }],
        regained: [],
      });
      for (const wrong of ['999999999', 'abc', randomUUID(), "1'; DROP TABLE islands; --"])
        await expect(restorePreview(db, p.islandId, wrong)).rejects.toThrow(/does not belong/);
      expect((await loadIslandState(db, p.islandId)).stateVersion).toBe(1); // the preview changed nothing
      await restoreIsland(db, {
        islandId: p.islandId,
        snapshotId: before,
        operator: 'operator:test',
        reason: 'test',
        holderId: 'support',
        leaseTtlMs: 5_000,
      });
      // The registry follows the document; the dropped extension, with its payer and cost, is in the audit.
      expect((await listIslandModules(db, p.islandId)).map((m) => `${m.mx},${m.my}`)).toEqual(['-1,0']);
      const audit = await db
        .selectFrom('audit_log')
        .select('details')
        .where('island_id', '=', p.islandId)
        .where('action', '=', 'island_restored')
        .executeTakeFirstOrThrow();
      expect(audit.details).toMatchObject({
        modulesDropped: [{ mx: 0, my: 1, unlockedBy: p.characterId, cost: [{ item: 'item.log', qty: 30 }] }],
        modulesRegistered: [],
      });
    });

    it('refuses a snapshot that belongs to another island', async () => {
      const a = await newPlayer('Hana');
      const b = await newPlayer('Ivo');
      const foreign = await createSnapshot(db, b.islandId, 'manual');
      const attempt = restoreIsland(db, {
        islandId: a.islandId,
        snapshotId: foreign,
        operator: 'operator:test',
        reason: 'test',
        holderId: 'support',
        leaseTtlMs: 5_000,
      });
      await expect(attempt).rejects.toThrow(/does not belong/);
      expect((await loadIslandState(db, a.islandId)).stateVersion).toBe(0);
    });
  });
});
