// Integration tests on a real PostgreSQL (DATABASE_URL), each run in a throwaway schema.
// They exercise the ADR 0004 invariants: single writer, fencing, atomic checkpoints, idempotency.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db, migrate } from '../src/db.ts';
import { acquireIslandLease } from '../src/leases.ts';
import { IslandRoom, MAX_PLAYERS, RoomUnavailableError } from '../src/room.ts';
import { createIsland, FencedError, loadInventory, loadIsland } from '../src/store.ts';

const url = process.env['DATABASE_URL'];

class FakeClock {
  t = Date.now();
  now(): number {
    return this.t;
  }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!url)('island room on PostgreSQL', () => {
  const schema = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`; // dropped after the run
  let db: Db;
  const clock = new FakeClock();
  const options = (holderId: string, leaseTtlMs = 10_000) => ({ holderId, clock, leaseTtlMs });
  const newIsland = (): Promise<string> => createIsland(db, randomUUID(), clock.now());

  beforeAll(async () => {
    db = createDb(url ?? '', schema);
    await migrate(db, schema);
  });

  afterAll(async () => {
    await db.end(); // the schema is dropped after the whole run (vitest.global-setup.ts)
  });

  it('lets exactly one of two players harvest the same crop', async () => {
    const room = await IslandRoom.open(db, await newIsland(), options('server-a'));
    const [alice, bob] = [randomUUID(), randomUUID()];
    await room.join(alice);
    await room.join(bob);
    const results = [room.harvest(alice, 'r1', 3, 3), room.harvest(bob, 'r1', 3, 3)];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results[1]).toEqual({ ok: false, reason: 'empty' });
    await room.close();
  });

  it('applies a retried request only once', async () => {
    const room = await IslandRoom.open(db, await newIsland(), options('server-a'));
    const alice = randomUUID();
    await room.join(alice);
    const first = room.harvest(alice, 'same-id', 1, 1);
    const retry = room.harvest(alice, 'same-id', 1, 1);
    expect(retry).toBe(first);
    expect(first).toMatchObject({ ok: true, inventoryCount: 1 });
    await room.close();
    expect(await loadInventory(db, alice)).toEqual({ 'crop.carrot': 1 });
  });

  it('writes the island and the inventories atomically', async () => {
    const islandId = await newIsland();
    const room = await IslandRoom.open(db, islandId, options('server-a'));
    const alice = randomUUID();
    await room.join(alice);
    room.harvest(alice, 'r1', 0, 0);

    // Crash between the island write and the inventory write: nothing must be persisted.
    const crash = room.checkpoint({ afterIslandWrite: () => Promise.reject(new Error('simulated crash')) });
    await expect(crash).rejects.toThrow('simulated crash');
    const afterCrash = await loadIsland(db, islandId);
    expect(afterCrash.stateVersion).toBe(0);
    expect(afterCrash.document.crops['0,0']).toBeDefined(); // the crop is still on the island...
    expect(await loadInventory(db, alice)).toEqual({}); // ...and not in the inventory: no duplication, no loss

    // The changes stayed pending: the next checkpoint persists both sides together.
    await room.checkpoint();
    const saved = await loadIsland(db, islandId);
    expect(saved.stateVersion).toBe(1);
    expect(saved.document.crops['0,0']).toBeUndefined();
    expect(await loadInventory(db, alice)).toEqual({ 'crop.carrot': 1 });
    await room.close();
  });

  it('refuses to open an island whose lease is held, and a character playing elsewhere', async () => {
    const islandId = await newIsland();
    const room = await IslandRoom.open(db, islandId, options('server-a'));
    await expect(IslandRoom.open(db, islandId, options('server-b'))).rejects.toBeInstanceOf(RoomUnavailableError);

    const other = await IslandRoom.open(db, await newIsland(), options('server-b'));
    const alice = randomUUID();
    await room.join(alice);
    await expect(other.join(alice)).rejects.toThrow(/playing elsewhere/);
    await room.close();
    await other.close();
  });

  it('fences a room that lost its lease: its late writes are rejected', async () => {
    const islandId = await newIsland();
    const stale = await IslandRoom.open(db, islandId, options('server-a', 300));
    const alice = randomUUID();
    await stale.join(alice);
    stale.harvest(alice, 'r1', 5, 5);
    await stale.checkpoint(); // version 1 written while the lease was valid

    await wait(450); // server-a freezes past its lease (GC pause, partition...)
    const fresh = await IslandRoom.open(db, islandId, options('server-b'));
    expect(fresh.epoch).toBe(stale.epoch + 1);
    expect(fresh.stateVersion).toBe(1); // resumes from the last checkpoint

    stale.harvest(alice, 'r2', 6, 6); // server-a wakes up and keeps playing in memory
    await expect(stale.checkpoint()).rejects.toBeInstanceOf(FencedError);
    expect(stale.isClosed).toBe(true);
    const persisted = await loadIsland(db, islandId);
    expect(persisted.stateVersion).toBe(1);
    expect(persisted.document.crops['6,6']).toBeDefined(); // the stale harvest never reached the database
    expect(await loadInventory(db, alice)).toEqual({ 'crop.carrot': 1 });
    await fresh.close();
  });

  it('catches up on growth after the island was unloaded, from server time only', async () => {
    const islandId = await newIsland();
    const room = await IslandRoom.open(db, islandId, options('server-a'));
    const alice = randomUUID();
    await room.join(alice);
    room.harvest(alice, 'h', 2, 2);
    room.plant(alice, 'p', 2, 2, 60_000);
    await room.close(); // island unloaded: nothing simulates it from now on

    clock.t += 59_000;
    const early = await IslandRoom.open(db, islandId, options('server-b'));
    expect(early.isRipe(2, 2)).toBe(false);
    await early.close();
    clock.t += 1_000;
    const later = await IslandRoom.open(db, islandId, options('server-c'));
    expect(later.isRipe(2, 2)).toBe(true);
    await later.close();
  });

  it(`accepts at most ${MAX_PLAYERS} players`, async () => {
    const room = await IslandRoom.open(db, await newIsland(), options('server-a'));
    for (let i = 0; i < MAX_PLAYERS; i++) await room.join(randomUUID());
    await expect(room.join(randomUUID())).rejects.toThrow(/full/);
    await room.close();
  });

  it("writes a departing player's inventory and frees the character", async () => {
    const islandId = await newIsland();
    const room = await IslandRoom.open(db, islandId, options('server-a'));
    const alice = randomUUID();
    await room.join(alice);
    room.harvest(alice, 'r1', 9, 9);
    await room.leave(alice);
    expect(await loadInventory(db, alice)).toEqual({ 'crop.carrot': 1 });
    const elsewhere = await IslandRoom.open(db, await newIsland(), options('server-b'));
    await expect(elsewhere.join(alice)).resolves.toEqual({ 'crop.carrot': 1 });
    await elsewhere.close();
    await room.close();
  });

  it('increments the epoch at every takeover of an expired lease', async () => {
    const islandId = await newIsland();
    const first = await acquireIslandLease(db, islandId, 'a', 50);
    await wait(120);
    const second = await acquireIslandLease(db, islandId, 'b', 50);
    expect(second).toBe((first ?? 0) + 1);
  });
});
