// The island room core on a real PostgreSQL: exclusive lease, capacity, sessions, fencing after a crash,
// refusal of a corrupt island, the wake time, and authoritative movement (speed hacks gain nothing).
import { randomUUID } from 'node:crypto';
import { loadContent } from '@cozy/content';
import { createDatabase, createIsland, type Db, FencedError, migrateToLatest } from '@cozy/persistence';
import { collides, createIslandDocument, MOVEMENT, type MoveMessage, SUBPIXELS } from '@cozy/shared';
import { summarize } from '@cozy/telemetry';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IslandCore, IslandUnavailableError, MAX_PLAYERS } from '../src/game/island-core.ts';

const DATABASE_URL = process.env['DATABASE_URL'];
const content = loadContent();
const start = content.modules.get('module.start');
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!DATABASE_URL)('island room core on PostgreSQL', () => {
  let db: Db;
  let admin: Db;
  const options = (holderId: string, leaseTtlMs = 10_000) => ({ holderId, leaseTtlMs, content });

  /** A new account with its character and its starting island. */
  async function newPlayer(name = 'Zoé'): Promise<{ characterId: string; islandId: string }> {
    const accountId = randomUUID();
    await db.insertInto('accounts').values({ id: accountId, status: 'active', deleted_at: null }).execute();
    if (!start) throw new Error('content lacks module.start');
    const created = await createIsland(db, {
      accountId,
      characterName: name,
      islandName: `Île de ${name}`,
      document: createIslandDocument(start, content.contentVersion, () => randomUUID()),
      versions: { schemaVersion: 1, contentVersion: content.contentVersion },
    });
    return { characterId: created.characterId, islandId: created.islandId };
  }

  beforeAll(async () => {
    const schema = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`; // dropped after the run
    admin = createDatabase(DATABASE_URL ?? '');
    await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
    db = createDatabase(DATABASE_URL ?? '', schema);
    await migrateToLatest(db, schema);
  });
  afterAll(async () => {
    await db.destroy();
    await admin.destroy();
  });

  it('holds the island exclusively, and hands it over once closed', async () => {
    const { islandId } = await newPlayer();
    const a = await IslandCore.open(db, islandId, options('a'));
    expect(a.document.modules['0,0']?.templateId).toBe('module.start');
    await expect(IslandCore.open(db, islandId, options('b'))).rejects.toBeInstanceOf(IslandUnavailableError);
    await a.close();
    const b = await IslandCore.open(db, islandId, options('b'));
    expect(b.epoch).toBe(a.epoch + 1);
    await b.close();
  });

  it('seats eight players at the spawn, refuses a ninth, and keeps one presence per character', async () => {
    const owner = await newPlayer('Ana');
    const guests = await Promise.all(Array.from({ length: MAX_PLAYERS }, (_, i) => newPlayer(`Invité ${i}`)));
    const core = await IslandCore.open(db, owner.islandId, options('room'));
    const first = await core.join(owner.characterId, 'Ana');
    expect(first).toMatchObject({
      x: (core.document.spawn.x * 16 + 8) * SUBPIXELS,
      y: (core.document.spawn.y * 16 + 14) * SUBPIXELS,
      facing: 'down',
      motion: 'idle',
    });
    expect(await core.join(owner.characterId, 'Ana')).toBe(first); // a second tab: still one presence
    for (const guest of guests.slice(0, MAX_PLAYERS - 1)) await core.join(guest.characterId, 'Invité');
    expect(core.players.size).toBe(MAX_PLAYERS);
    const last = guests.at(-1);
    await expect(core.join(last?.characterId ?? '', 'Invité')).rejects.toThrow(/full/);
    await core.close();
  });

  it('moves characters from their inputs, at most one step per fixed step', async () => {
    const zoe = await newPlayer('Zoé');
    const core = await IslandCore.open(db, zoe.islandId, options('room'));
    const me = await core.join(zoe.characterId, 'Zoé');
    const spawn = { x: me.x, y: me.y };
    const step = (seq: number, dx: -1 | 0 | 1, dy: -1 | 0 | 1 = 0): MoveMessage => ({ seq, dx, dy, run: false });
    const walk = (MOVEMENT.walkSpeed * MOVEMENT.stepMs * SUBPIXELS) / 1000;

    // A steady client: one input per 50 ms, every one applied.
    let now = 1_000;
    for (let seq = 1; seq <= 20; seq++, now += MOVEMENT.stepMs)
      expect(core.move(zoe.characterId, step(seq, 0, -1), now)).toBe('moved');
    expect(me).toMatchObject({ x: spawn.x, y: spawn.y - 20 * walk, facing: 'up', motion: 'walk', seq: 20 });

    // A speed hack: 200 inputs at once. Only the burst passes; the rest are dropped but acknowledged.
    const before = me.y;
    const outcomes = Array.from({ length: 200 }, (_, i) => core.move(zoe.characterId, step(21 + i, 0, 1), now));
    expect(outcomes.filter((o) => o === 'moved').length).toBeLessThanOrEqual(MOVEMENT.burstSteps + 1);
    expect(me.y - before).toBeLessThanOrEqual((MOVEMENT.burstSteps + 1) * walk);
    expect(me.seq).toBe(220);
    // Over one second, never more than the steady rate (plus the burst): 20 steps per second.
    let moved = 0;
    for (let i = 0; i < 400; i++) if (core.move(zoe.characterId, step(221 + i, 1), now + i * 2.5) === 'moved') moved++;
    expect(moved).toBeLessThanOrEqual(1000 / MOVEMENT.stepMs + 1);

    // Replayed or out-of-order inputs are ignored; a stop shows the character idle where it stands.
    expect(core.move(zoe.characterId, step(5, -1), now + 2_000)).toBe('ignored');
    const stopped = { x: me.x, y: me.y };
    expect(core.move(zoe.characterId, step(1_000, 0), now + 2_000)).toBe('moved');
    expect(me).toMatchObject({ ...stopped, motion: 'idle' });
    await core.close();
  });

  it('never lets a character into the sea, however long it walks', async () => {
    const zoe = await newPlayer('Zoé');
    const core = await IslandCore.open(db, zoe.islandId, options('room'));
    const me = await core.join(zoe.characterId, 'Zoé');
    let seq = 0;
    let now = 0;
    for (const [dx, dy] of [
      [-1, 0],
      [0, 1],
      [1, 0],
      [0, -1],
      [1, 1],
      [-1, -1],
    ] as const) {
      for (let i = 0; i < 400; i++)
        core.move(zoe.characterId, { seq: ++seq, dx, dy, run: true }, (now += MOVEMENT.stepMs));
      expect(collides(core.collisions, me.x, me.y)).toBe(false);
    }
    await core.close();
  });

  it('lets a character play on one island at a time', async () => {
    const zoe = await newPlayer('Zoé');
    const other = await newPlayer('Max');
    const here = await IslandCore.open(db, zoe.islandId, options('room-1'));
    const there = await IslandCore.open(db, other.islandId, options('room-2'));
    await here.join(zoe.characterId, 'Zoé');
    await expect(there.join(zoe.characterId, 'Zoé')).rejects.toThrow(/elsewhere/);
    await here.leave(zoe.characterId); // released on leaving
    await expect(there.join(zoe.characterId, 'Zoé')).resolves.toMatchObject({ characterName: 'Zoé' });
    await Promise.all([here.close(), there.close()]);
  });

  it('fences a crashed room: the new room takes over, the old one can never write again', async () => {
    const { islandId } = await newPlayer();
    const crashed = await IslandCore.open(db, islandId, options('crashed', 300));
    crashed.markIslandDirty(); // unsaved changes when the process freezes
    await expect(IslandCore.open(db, islandId, options('recovery', 300))).rejects.toBeInstanceOf(
      IslandUnavailableError,
    );
    await wait(450); // the lease expires: nobody renewed it
    const recovery = await IslandCore.open(db, islandId, options('recovery'));
    expect(recovery.epoch).toBe(crashed.epoch + 1);
    await expect(crashed.checkpoint()).rejects.toBeInstanceOf(FencedError); // woken up too late
    expect(crashed.isClosed).toBe(true);
    expect(await crashed.renew()).toBe(false);
    recovery.markIslandDirty();
    await recovery.checkpoint();
    expect(recovery.stateVersion).toBe(1); // the crashed room's write never landed
    await recovery.close();
  });

  it('refuses a corrupt island without keeping it locked', async () => {
    const { islandId } = await newPlayer();
    await db
      .updateTable('island_state')
      .set({ document: JSON.stringify({ schemaVersion: 1, modules: {} }) })
      .where('island_id', '=', islandId)
      .execute();
    await expect(IslandCore.open(db, islandId, options('a'))).rejects.toThrow(/failed validation|starting module/);
    // The lease was released: support can repair the island and it opens again.
    await db
      .updateTable('island_state')
      .set({ document: JSON.stringify(createIslandDocument(start!, content.contentVersion, () => randomUUID())) })
      .where('island_id', '=', islandId)
      .execute();
    await (await IslandCore.open(db, islandId, options('b'))).close();
  });

  it('wakes an island well within 1.5 s (p95 of 20 cold opens)', async () => {
    const { islandId, characterId } = await newPlayer();
    const durations: number[] = [];
    for (let i = 0; i < 20; i++) {
      const started = performance.now();
      const core = await IslandCore.open(db, islandId, options(`wake-${i}`));
      await core.join(characterId, 'Zoé');
      durations.push(performance.now() - started);
      await core.close();
    }
    const { p95 } = summarize(durations);
    console.log(`island wake: p95 ${p95.toFixed(1)} ms over 20 cold opens (lease, load, validation, first join)`);
    expect(p95).toBeLessThan(1500);
  });
});
