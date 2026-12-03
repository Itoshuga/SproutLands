// The island room core on a real PostgreSQL: exclusive lease, capacity, sessions, fencing after a crash,
// refusal of a corrupt island, the wake time, and authoritative movement (speed hacks gain nothing).
import { randomUUID } from 'node:crypto';
import { extensionCostOf, extensionSolinsOf, loadContent } from '@cozy/content';
import {
  createDatabase,
  createIsland,
  type Db,
  FencedError,
  listChestTransfers,
  listIslandModules,
  listSnapshots,
  loadInventory,
  loadIslandState,
  migrateToLatest,
  auditLedger,
} from '@cozy/persistence';
import {
  collides,
  countItem,
  CHARACTER_DOCUMENT_VERSION,
  createIslandDocument,
  INVENTORY_SLOTS,
  ISLAND_SCHEMA_VERSION,
  migrateCharacterDocument,
  PICKUP_PRIORITY_MS,
  ROLE_PERMISSIONS,
  MOVEMENT,
  type MoveMessage,
  type Slot,
  SUBPIXELS,
  totals,
  validateIslandDocument,
} from '@cozy/shared';
import { summarize } from '@cozy/telemetry';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IslandCore, IslandUnavailableError, MAX_PLAYERS } from '../src/game/island-core.ts';
import { grantSolins } from './support/solins.ts';

const DATABASE_URL = process.env['DATABASE_URL'];
const content = loadContent();
const start = content.modules.get('module.start');
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!DATABASE_URL)('island room core on PostgreSQL', () => {
  let db: Db;
  let admin: Db;
  const options = (holderId: string, leaseTtlMs = 10_000) => ({ holderId, leaseTtlMs, content });

  /** A new account with its character and its starting island (in the schema version given). */
  async function newPlayer(name = 'Zoé', schemaVersion = 2): Promise<{ characterId: string; islandId: string }> {
    const accountId = randomUUID();
    await db.insertInto('accounts').values({ id: accountId, status: 'active', deleted_at: null }).execute();
    if (!start) throw new Error('content lacks module.start');
    const created = await createIsland(db, {
      accountId,
      characterName: name,
      islandName: `Île de ${name}`,
      document: { ...createIslandDocument(start, content.contentVersion, () => randomUUID()), schemaVersion },
      versions: { schemaVersion, contentVersion: content.contentVersion },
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

  it('moves Solins with their entry, loses neither in a crash, and refuses a balance below zero (lot 6.1)', async () => {
    const zoe = await newPlayer('Zoé');
    const crashed = await IslandCore.open(db, zoe.islandId, options('crashed', 300));
    await crashed.join(zoe.characterId, 'Zoé');
    const sale = { key: 'request-sale-crash', kind: 'sale', system: 'source.merchant', delta: 50, details: {} };
    expect(crashed.transact(zoe.characterId, sale)).toBe(true);
    expect(crashed.solinsOf(zoe.characterId)).toBe(50);
    await wait(450); // the process froze before its checkpoint: neither the Solins nor their entry were saved
    const core = await IslandCore.open(db, zoe.islandId, options('recovery'));
    await core.join(zoe.characterId, 'Zoé');
    expect(core.solinsOf(zoe.characterId)).toBe(0);
    expect(core.transact(zoe.characterId, sale)).toBe(true);
    expect(
      core.transact(zoe.characterId, {
        ...sale,
        key: 'request-buy',
        kind: 'purchase',
        system: 'sink.counter',
        delta: -60,
      }),
    ).toBe(false);
    expect(
      core.transact(zoe.characterId, {
        ...sale,
        key: 'request-buy',
        kind: 'purchase',
        system: 'sink.counter',
        delta: -20,
      }),
    ).toBe(true);
    await core.close();
    expect(migrateCharacterDocument(await loadInventory(db, zoe.characterId), [], () => 99).document.solins).toBe(30);
    expect(await auditLedger(db)).toEqual([]);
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

  it('keeps a restore point of the island at its wake, then one per period while it is played (lot 4.8)', async () => {
    // In the current version: an island migrated at its wake gets its "before migration" point instead.
    const { islandId } = await newPlayer('Zoé', ISLAND_SCHEMA_VERSION);
    const points = async () => (await listSnapshots(db, islandId)).map((s) => `${s.reason} ${s.state_version}`);
    const every = { ...options('points'), restorePointMs: 300 };
    const core = await IslandCore.open(db, islandId, every);
    expect(await points()).toEqual(['periodic 0']); // the island as it was stored, at its wake
    core.markIslandDirty();
    await core.checkpoint();
    expect(await points()).toEqual(['periodic 0']); // saved, no point due yet
    await wait(350);
    core.markIslandDirty();
    await core.checkpoint(); // a period of play later: a point of what was just saved
    expect(await points()).toEqual(['periodic 2', 'periodic 0']);
    await core.close();
    await (await IslandCore.open(db, islandId, every)).close(); // woken again at once: none due
    await wait(350);
    await (await IslandCore.open(db, islandId, every)).close(); // due, but unchanged since its last point
    expect(await points()).toEqual(['periodic 2', 'periodic 0']);
  });

  describe('actions', () => {
    const T0 = 1_900_000_000_000;
    /** Puts a present character with their feet on a tile (tests only: players otherwise walk). */
    const standOn = (core: IslandCore, characterId: string, tx: number, ty: number): void => {
      const player = core.players.get(characterId);
      if (!player) throw new Error('not present');
      player.x = (tx * 16 + 8) * SUBPIXELS;
      player.y = (ty * 16 + 14) * SUBPIXELS;
    };
    /** Walks onto each thing lying on the ground in turn, once it has landed: picks it all up (lot 4.9). */
    const pickUpAll = (core: IslandCore, characterId: string, at: number): void => {
      const player = core.players.get(characterId);
      if (!player) throw new Error('not present');
      for (const drop of [...core.document.drops]) {
        player.x = drop.x * SUBPIXELS;
        player.y = drop.y * SUBPIXELS;
        core.collect(at);
      }
    };
    const resourceAtTile = (core: IslandCore, def: string) => core.document.resources.find((r) => r.def === def);
    let seq = 0;
    const request = (x: number, y: number, slot = 0, id?: string) => ({
      id: id ?? `request-${++seq}-${randomUUID().slice(0, 8)}`,
      x,
      y,
      slot,
    });

    it('gives a new character the starting kit, saved in the current version of its document', async () => {
      const zoe = await newPlayer('Zoé');
      const core = await IslandCore.open(db, zoe.islandId, options('room'));
      await core.join(zoe.characterId, 'Zoé');
      expect(
        core
          .slotsOf(zoe.characterId)
          ?.slice(0, content.starterKit.length)
          .map((s) => s?.item),
      ).toEqual(content.starterKit.map((s) => s.item));
      await core.close();
      const saved = await loadInventory(db, zoe.characterId);
      expect(saved['v']).toBe(3);
      expect(migrateCharacterDocument(saved, [], () => 99).document.slots).toHaveLength(32);
    });

    it('picks a flower once; it grows back at server time, even across an unloaded island', async () => {
      const zoe = await newPlayer('Zoé');
      let now = T0;
      const clock = () => now;
      let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock });
      await core.join(zoe.characterId, 'Zoé');
      const flower = resourceAtTile(core, 'resource.flower.white');
      standOn(core, zoe.characterId, 6, 7);
      const report = core.act(zoe.characterId, request(6, 6));
      expect(report).toMatchObject({
        outcome: 'gathered',
        replayed: false,
        changed: flower?.id,
        inventoryChanged: true,
      });
      expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.flower.white')).toBe(1);
      expect(resourceAtTile(core, 'resource.flower.white')?.regrowAt).toBe(T0 + 600_000);
      await core.close();

      now = T0 + 600_000; // ten minutes later, the island unloaded all along
      core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock });
      expect(core.regrow()).toEqual([flower?.id]);
      expect(resourceAtTile(core, 'resource.flower.white')).toEqual(flower);
      await core.close();
    });

    it('applies a request sent again only once, even after the island was saved and reopened', async () => {
      const zoe = await newPlayer('Zoé');
      let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => T0 });
      await core.join(zoe.characterId, 'Zoé');
      standOn(core, zoe.characterId, 7, 7);
      const once = request(7, 8);
      expect(core.act(zoe.characterId, once).outcome).toBe('gathered');
      expect(core.act(zoe.characterId, once)).toMatchObject({
        outcome: 'gathered',
        replayed: true,
        inventoryChanged: false,
      });
      await core.close(); // saved with its recorded outcome

      core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => T0 + 1_000 });
      await core.join(zoe.characterId, 'Zoé');
      standOn(core, zoe.characterId, 7, 7);
      expect(core.act(zoe.characterId, once)).toMatchObject({ outcome: 'gathered', replayed: true });
      expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.stone')).toBe(1);
      await core.close();
    });

    /** Gives a character these first slots, as if saved so (tests only: players otherwise gather). */
    const giveSlots = async (characterId: string, ...stacks: Slot[]): Promise<void> => {
      const slots: Slot[] = Array.from({ length: INVENTORY_SLOTS }, (_, i) => stacks[i] ?? null);
      await db
        .updateTable('character_state')
        .set({
          inventory: JSON.stringify({
            v: CHARACTER_DOCUMENT_VERSION,
            slots,
            recent: [],
            progress: { xp: {}, found: [] },
          }),
        })
        .where('character_id', '=', characterId)
        .execute();
    };

    it('gives an island made before the workbench and the crate both when it wakes, once', async () => {
      const zoe = await newPlayer('Zoé');
      const before: Record<string, unknown> = {
        ...createIslandDocument(start!, content.contentVersion, () => randomUUID()),
        schemaVersion: 3,
      };
      delete before['objects'];
      await db
        .updateTable('island_state')
        .set({ document: JSON.stringify(before) })
        .where('island_id', '=', zoe.islandId)
        .execute();
      let core = await IslandCore.open(db, zoe.islandId, options('room'));
      const bench = core.document.objects.find((o) => o.def === 'station.workbench');
      expect(bench).toMatchObject({ x: 3, y: 8 }); // its place in the starting module, free
      const crate = core.document.objects.find((o) => o.def === 'station.crate');
      expect(crate).toMatchObject({ x: 9, y: 8 }); // the merchant's crate by the dock (lot 6.3), likewise
      await core.close(); // saved with them
      core = await IslandCore.open(db, zoe.islandId, options('room-2'));
      expect(core.document.objects).toEqual([bench, crate]);
      await core.close();
    });

    it('sells at the crate for Solins, once, never a tool, never from afar, all saved together (lot 6.3)', async () => {
      const zoe = await newPlayer('Zoé');
      await giveSlots(zoe.characterId, { item: 'item.axe', qty: 1 }, { item: 'item.wheat', qty: 5 });
      let now = T0;
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      const crate = core.document.objects.find((o) => o.def === 'station.crate');
      if (!crate) throw new Error('no crate');
      const sale = { id: 'request-sell-0001', crate: crate.id, item: 'item.wheat', qty: 3 };
      const price = content.sellPrice.get('item.wheat') ?? 0;
      expect(core.sell(zoe.characterId, sale)).toMatchObject({ outcome: 'sold', earned: 3 * price });
      now += 1000;
      expect(core.sell(zoe.characterId, sale)).toMatchObject({ outcome: 'sold', replayed: true });
      expect(core.solinsOf(zoe.characterId)).toBe(3 * price);
      now += 1000;
      expect(core.sell(zoe.characterId, { ...sale, id: 'request-sell-0002', item: 'item.axe', qty: 1 }).outcome).toBe(
        'unsellable',
      );
      now += 1000;
      expect(core.sell(zoe.characterId, { ...sale, id: 'request-sell-0003', qty: 9 }).outcome).toBe('missing-inputs');
      now += 1000;
      expect(core.sell(zoe.characterId, { ...sale, id: 'request-sell-0004', crate: 'nowhere' }).outcome).toBe(
        'invalid',
      );
      // Walked away from the crate, to the far side of the island: out of reach.
      const me = core.players.get(zoe.characterId);
      if (me) Object.assign(me, { x: 2 * 16 * 16, y: 4 * 16 * 16 });
      now += 1000;
      expect(core.sell(zoe.characterId, { ...sale, id: 'request-sell-0005', qty: 1 }).outcome).toBe('out-of-reach');
      await core.close();
      const saved = migrateCharacterDocument(await loadInventory(db, zoe.characterId), [], () => 99).document;
      expect(saved.solins).toBe(3 * price);
      expect(totals(saved.slots).get('item.wheat')).toBe(2);
      expect(totals(saved.slots).get('item.axe')).toBe(1);
      expect(await auditLedger(db)).toEqual([]);
    });

    it('buys at the counter with Solins earned, refused whole without enough or without room (lot 6.4)', async () => {
      const zoe = await newPlayer('Zoé');
      await giveSlots(zoe.characterId, { item: 'item.pumpkin', qty: 2 });
      let now = T0;
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      const crate = core.document.objects.find((o) => o.def === 'station.crate');
      if (!crate) throw new Error('no crate');
      const cost = content.buyPrice.get('item.wheat.seeds') ?? 0;
      const ask = { id: 'request-buy-0001', crate: crate.id, item: 'item.wheat.seeds', qty: 1 };
      // Nothing earned yet: refused, nothing debited nor given.
      expect(core.buy(zoe.characterId, ask).outcome).toBe('too-poor');
      now += 1000;
      expect(
        core.sell(zoe.characterId, { ...ask, id: 'request-sell-0001', item: 'item.pumpkin', qty: 2 }).outcome,
      ).toBe('sold');
      const earned = core.solinsOf(zoe.characterId) ?? 0;
      now += 1000;
      expect(core.buy(zoe.characterId, { ...ask, id: 'request-buy-0002', qty: 2 }).outcome).toBe('bought');
      now += 1000;
      expect(core.buy(zoe.characterId, { ...ask, id: 'request-buy-0002', qty: 2 })).toMatchObject({ replayed: true });
      expect(core.solinsOf(zoe.characterId)).toBe(earned - 2 * cost);
      now += 1000;
      expect(core.buy(zoe.characterId, { ...ask, id: 'request-buy-0003', item: 'item.house' }).outcome).toBe(
        'not-sold',
      );
      now += 1000;
      expect(core.buy(zoe.characterId, { ...ask, id: 'request-buy-0004', qty: 999 }).outcome).toBe('too-poor');
      await core.close();
      const saved = migrateCharacterDocument(await loadInventory(db, zoe.characterId), [], () => 99).document;
      expect(saved.solins).toBe(earned - 2 * cost);
      expect(totals(saved.slots).get('item.wheat.seeds')).toBe(2);
      expect(await auditLedger(db)).toEqual([]);
    });

    it('gives a letter its Solins with its reward, once (lot 6.5)', async () => {
      const zoe = await newPlayer('Zoé');
      await db
        .updateTable('character_state')
        .set({
          inventory: JSON.stringify({
            v: CHARACTER_DOCUMENT_VERSION,
            slots: Array.from({ length: INVENTORY_SLOTS }, () => null),
            recent: [],
            progress: { xp: {}, found: [], quests: { done: [], counts: { 'quest.wood.fell': 1 } } },
          }),
        })
        .where('character_id', '=', zoe.characterId)
        .execute();
      let now = T0;
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      const claim = { id: 'request-claim-0001', quest: 'quest.wood.fell' };
      expect(core.claim(zoe.characterId, claim).outcome).toBe('claimed');
      now += 1000;
      expect(core.claim(zoe.characterId, claim)).toMatchObject({ replayed: true });
      now += 1000;
      expect(core.claim(zoe.characterId, { ...claim, id: 'request-claim-0002' }).outcome).toBe('invalid');
      const given = content.quests.get('quest.wood.fell')?.solins ?? 0;
      expect(given).toBeGreaterThan(0);
      expect(core.solinsOf(zoe.characterId)).toBe(given);
      await core.close();
      expect(await auditLedger(db)).toEqual([]);
    });

    it('wears only a title reached, sees it after a reload, and takes it off (lot 5.6)', async () => {
      const zoe = await newPlayer('Zoé');
      let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => T0 });
      await core.join(zoe.characterId, 'Zoé');
      expect(core.setTitle(zoe.characterId, { title: 'achievement.green-thumb' })).toBe(false); // not reached
      expect(core.setTitle(zoe.characterId, { title: 'achievement.nowhere' })).toBe(false);
      expect(core.players.get(zoe.characterId)?.title).toBeUndefined();
      await core.close();
      const farming = content.skills.get('skill.farming');
      await db
        .updateTable('character_state')
        .set({
          inventory: sql`jsonb_set(inventory, '{progress,xp}', ${JSON.stringify({ 'skill.farming': farming?.levels[0] ?? 0 })}::jsonb)`,
        })
        .where('character_id', '=', zoe.characterId)
        .execute();
      core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => T0 });
      await core.join(zoe.characterId, 'Zoé');
      expect(core.setTitle(zoe.characterId, { title: 'achievement.green-thumb' })).toBe(true);
      expect(core.setTitle(zoe.characterId, { title: 'achievement.green-thumb' })).toBe(false); // unchanged
      await core.close();
      core = await IslandCore.open(db, zoe.islandId, { ...options('room-3'), clock: () => T0 });
      await core.join(zoe.characterId, 'Zoé');
      expect(core.players.get(zoe.characterId)?.title).toBe('achievement.green-thumb');
      expect(core.setTitle(zoe.characterId, { title: null })).toBe(true);
      expect(core.progressOf(zoe.characterId)?.title).toBeUndefined();
      await core.close();
    });

    it('wears only cosmetics earned, keeps the look after a reload, and shows a lost one as the first (lot 5.8b)', async () => {
      const zoe = await newPlayer('Zoé');
      let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => T0 });
      await core.join(zoe.characterId, 'Zoé');
      expect(core.players.get(zoe.characterId)?.look).toEqual({ fur: 'cream', collar: 'purple', hat: 'none' });
      expect(core.setLook(zoe.characterId, { fur: 'peach', collar: 'purple', hat: 'none' })).toBe(false); // not earned
      expect(core.setLook(zoe.characterId, { fur: 'cream', collar: 'red', hat: 'none' })).toBe(true); // free
      expect(core.setLook(zoe.characterId, { fur: 'cream', collar: 'red', hat: 'none' })).toBe(false); // unchanged
      await core.close();
      const farming = content.skills.get('skill.farming');
      await db
        .updateTable('character_state')
        .set({
          inventory: sql`jsonb_set(inventory, '{progress,xp}', ${JSON.stringify({ 'skill.farming': farming?.levels[4] ?? 0 })}::jsonb)`,
        })
        .where('character_id', '=', zoe.characterId)
        .execute();
      core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => T0 });
      await core.join(zoe.characterId, 'Zoé');
      expect(core.players.get(zoe.characterId)?.look.collar).toBe('red');
      expect(core.setLook(zoe.characterId, { fur: 'peach', collar: 'red', hat: 'none' })).toBe(true);
      await core.close();
      // Its skill taken away (a restored save, a content change): the fur is shown as the first, kept as chosen.
      await db
        .updateTable('character_state')
        .set({ inventory: sql`jsonb_set(inventory, '{progress,xp}', '{}'::jsonb)` })
        .where('character_id', '=', zoe.characterId)
        .execute();
      core = await IslandCore.open(db, zoe.islandId, { ...options('room-3'), clock: () => T0 });
      await core.join(zoe.characterId, 'Zoé');
      expect(core.players.get(zoe.characterId)?.look).toEqual({ fur: 'cream', collar: 'red', hat: 'none' });
      expect(core.progressOf(zoe.characterId)?.look?.fur).toBe('peach');
      await core.close();
    });

    it('counts a letter from tilling, gives its reward once, opens the next one, all saved (lot 5.5)', async () => {
      const zoe = await newPlayer('Zoé');
      let now = T0;
      let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      const goal = content.quests.get('quest.farm.till')?.goal.count ?? 0;
      // Grass to till around (4, 6), tried until the letter's count is reached.
      let tilled = 0;
      let ready: readonly string[] | undefined;
      for (const [x, y] of [
        [4, 6],
        [3, 6],
        [5, 6],
        [4, 5],
        [3, 5],
        [5, 5],
        [2, 6],
        [6, 6],
      ] as const) {
        if (tilled === goal) break;
        now += 1_000;
        standOn(core, zoe.characterId, x, y + 1);
        const report = core.act(zoe.characterId, request(x, y, 0));
        if (report.outcome !== 'tilled') continue;
        tilled += 1;
        ready = report.ready ?? ready;
      }
      expect(tilled).toBe(goal);
      expect(ready).toEqual(['quest.farm.till']);
      const seeds = () => countItem(core.slotsOf(zoe.characterId) ?? [], 'item.wheat.seeds');
      const before = seeds();
      const claim = { id: `request-${randomUUID()}`, quest: 'quest.farm.till' };
      now += 1_000;
      expect(core.claim(zoe.characterId, claim)).toMatchObject({ outcome: 'claimed', inventoryChanged: true });
      expect(core.claim(zoe.characterId, claim)).toMatchObject({ outcome: 'claimed', replayed: true });
      now += 1_000;
      expect(core.claim(zoe.characterId, { ...claim, id: `request-${randomUUID()}` }).outcome).toBe('invalid');
      expect(seeds()).toBe(before + 3);
      await core.close();
      core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      expect(core.progressOf(zoe.characterId)?.quests?.done).toEqual(['quest.farm.till']);
      expect(seeds()).toBe(before + 3);
      await core.close();
    });

    it('refuses a recipe not unlocked, whatever the client says, and makes it at the level asked (lot 5.4)', async () => {
      const zoe = await newPlayer('Zoé');
      await giveSlots(zoe.characterId, { item: 'item.wheat', qty: 2 });
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => T0 });
      await core.join(zoe.characterId, 'Zoé');
      standOn(core, zoe.characterId, 5, 8);
      const bench = core.document.objects[0];
      const seeds = () => ({ id: `request-${randomUUID()}`, station: bench?.id ?? '', recipe: 'recipe.seeds.wheat' });
      expect(core.craft(zoe.characterId, seeds())).toMatchObject({ outcome: 'locked', inventoryChanged: false });
      expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.wheat')).toBe(2);
      await core.close();
      // Farming level 1 reached (as if harvested): the recipe is made.
      const farming = content.skills.get('skill.farming');
      await db
        .updateTable('character_state')
        .set({
          inventory: sql`jsonb_set(inventory, '{progress,xp}', ${JSON.stringify({ 'skill.farming': farming?.levels[0] ?? 0 })}::jsonb)`,
        })
        .where('character_id', '=', zoe.characterId)
        .execute();
      const again = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => T0 + 1_000 });
      await again.join(zoe.characterId, 'Zoé');
      standOn(again, zoe.characterId, 5, 8);
      expect(again.craft(zoe.characterId, seeds())).toMatchObject({ outcome: 'crafted' });
      expect(countItem(again.slotsOf(zoe.characterId) ?? [], 'item.wheat.seeds')).toBe(2);
      await again.close();
    });

    it('draws a skill bonus on the server: a crafter of level 5 makes one more, a beginner none (lot 5.3)', async () => {
      const zoe = await newPlayer('Zoé');
      const max = await newPlayer('Max');
      await giveSlots(zoe.characterId, { item: 'item.log', qty: 3 });
      await giveSlots(max.characterId, { item: 'item.log', qty: 3 });
      const crafting = content.skills.get('skill.crafting');
      const level5 = crafting?.levels[4] ?? 0;
      await db
        .updateTable('character_state')
        .set({
          inventory: sql`jsonb_set(inventory, '{progress,xp}', ${JSON.stringify({ 'skill.crafting': level5 })}::jsonb)`,
        })
        .where('character_id', '=', zoe.characterId)
        .execute();
      // A draw of 0 is below any chance: the bonus is given whenever a level reached it.
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => T0, random: () => 0 });
      await core.join(zoe.characterId, 'Zoé');
      await core.join(max.characterId, 'Max');
      standOn(core, zoe.characterId, 5, 8);
      standOn(core, max.characterId, 5, 9);
      const bench = core.document.objects[0];
      const make = (who: string) =>
        core.craft(who, { id: `request-${randomUUID()}`, station: bench?.id ?? '', recipe: 'recipe.planks' });
      expect(make(zoe.characterId)).toMatchObject({ outcome: 'crafted', bonus: 1 });
      expect(make(max.characterId).bonus).toBeUndefined();
      expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.plank')).toBe(3);
      expect(countItem(core.slotsOf(max.characterId) ?? [], 'item.plank')).toBe(2);
      await core.close();
    });

    it('crafts at the workbench once and whole, across a crash and a request sent again', async () => {
      const zoe = await newPlayer('Zoé');
      await giveSlots(zoe.characterId, { item: 'item.log', qty: 3 });
      const crashed = await IslandCore.open(db, zoe.islandId, { ...options('crashed', 300), clock: () => T0 });
      await crashed.join(zoe.characterId, 'Zoé');
      standOn(crashed, zoe.characterId, 5, 8); // beside the workbench's right tile (4, 8)
      const bench = crashed.document.objects[0];
      if (!bench) throw new Error('no workbench');
      const planks = { id: `request-${randomUUID()}`, station: bench.id, recipe: 'recipe.planks' };
      expect(crashed.craft(zoe.characterId, planks)).toMatchObject({ outcome: 'crafted', inventoryChanged: true });
      // The process freezes before its checkpoint: nothing of it was saved, the request is sent again.
      await wait(450);
      let core = await IslandCore.open(db, zoe.islandId, { ...options('recovery'), clock: () => T0 + 1_000 });
      await core.join(zoe.characterId, 'Zoé');
      standOn(core, zoe.characterId, 5, 8);
      expect(core.craft(zoe.characterId, planks)).toMatchObject({ outcome: 'crafted', replayed: false });
      expect(core.craft(zoe.characterId, planks)).toMatchObject({ outcome: 'crafted', replayed: true });
      const counts = () =>
        ['item.log', 'item.plank'].map((item) => countItem(core.slotsOf(zoe.characterId) ?? [], item));
      expect(counts()).toEqual([2, 2]);
      await core.close(); // saved, with the request recorded
      core = await IslandCore.open(db, zoe.islandId, { ...options('room-3'), clock: () => T0 + 2_000 });
      await core.join(zoe.characterId, 'Zoé');
      standOn(core, zoe.characterId, 5, 8);
      expect(core.craft(zoe.characterId, planks)).toMatchObject({ outcome: 'crafted', replayed: true });
      expect(counts()).toEqual([2, 2]);
      // Too far, or without what it takes: refused, and nothing changes.
      standOn(core, zoe.characterId, 8, 4);
      const far = { id: `request-${randomUUID()}`, station: bench.id, recipe: 'recipe.planks' };
      expect(core.craft(zoe.characterId, far, T0 + 3_000).outcome).toBe('out-of-reach');
      standOn(core, zoe.characterId, 5, 8);
      const chest = { id: `request-${randomUUID()}`, station: bench.id, recipe: 'recipe.chest' };
      expect(core.craft(zoe.characterId, chest, T0 + 4_000).outcome).toBe('missing-inputs');
      expect(counts()).toEqual([2, 2]);
      await core.close();
    });

    it('places objects once, never on a character, takes them back with their tool, and keeps them', async () => {
      const zoe = await newPlayer('Zoé');
      const max = await newPlayer('Max');
      const kit = (): Slot[] => [
        { item: 'item.fence', qty: 3 },
        { item: 'item.path.stone', qty: 2 },
        { item: 'item.chest', qty: 1 },
        { item: 'item.axe', qty: 1 },
        { item: 'item.pickaxe', qty: 1 },
      ];
      await giveSlots(zoe.characterId, ...kit());
      await giveSlots(max.characterId, ...kit());
      let now = T0;
      let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      await core.join(max.characterId, 'Max');
      standOn(core, zoe.characterId, 8, 6);
      standOn(core, max.characterId, 8, 5);
      const act = (who: string, x: number, y: number, slot: number) => {
        now += 500;
        return core.act(who, request(x, y, slot)).outcome;
      };
      // Both place a fence on (7, 6) at the same moment: one fence, one refusal, one fence spent.
      expect([act(zoe.characterId, 7, 6, 0), act(max.characterId, 7, 6, 0)]).toEqual(['placed', 'occupied']);
      expect(core.document.objects.filter((o) => o.def === 'object.fence')).toHaveLength(1);
      const fences = (who: string) => countItem(core.slotsOf(who) ?? [], 'item.fence');
      expect([fences(zoe.characterId), fences(max.characterId)]).toEqual([2, 3]);
      // Max stands on (8, 5): no fence there, a path is fine (it blocks nothing).
      expect(act(zoe.characterId, 8, 5, 0)).toBe('occupied');
      expect(act(zoe.characterId, 8, 5, 1)).toBe('placed');
      // Taken back with the right tool only.
      expect(act(max.characterId, 7, 6, 4)).toBe('nothing'); // the pickaxe does not take wood
      expect(act(max.characterId, 7, 6, 3)).toBe('removed'); // the axe does: Max gets the fence
      expect(fences(max.characterId)).toBe(4);
      expect(act(zoe.characterId, 7, 6, 2)).toBe('placed'); // a chest
      await core.close(); // saved
      core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => now });
      expect(core.document.objects.map((o) => [o.def, o.x, o.y])).toEqual(
        expect.arrayContaining([
          ['object.path.stone', 8, 5],
          ['object.chest', 7, 6],
        ]),
      );
      expect(core.document.objects.find((o) => o.def === 'object.chest')?.slots).toHaveLength(24);
      await core.close();
    });

    describe('build mode', () => {
      const buildId = () => `build-${++seq}-${randomUUID().slice(0, 8)}`;

      it('moves a chest in one gesture with what it holds, once, and keeps it so after a save', async () => {
        const zoe = await newPlayer('Zoé');
        await giveSlots(zoe.characterId, { item: 'item.chest', qty: 1 }, { item: 'item.fence', qty: 5 });
        let now = T0;
        let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
        await core.join(zoe.characterId, 'Zoé');
        standOn(core, zoe.characterId, 8, 6);
        const send = (request: Parameters<IslandCore['build']>[1]) => {
          now += 500;
          return core.build(zoe.characterId, request);
        };
        // Placed from the bag (slot 0), then four fences put inside.
        const placed = send({ id: buildId(), kind: 'place', item: 'item.chest', x: 7, y: 6 });
        expect(placed).toMatchObject({
          outcome: 'placed',
          inventoryChanged: true,
          spent: [{ item: 'item.chest', qty: 1 }],
        });
        const chest = core.document.objects.find((o) => o.def === 'object.chest');
        if (!chest) throw new Error('no chest');
        now += 500;
        const stored = core.chestMove(zoe.characterId, { id: buildId(), chest: chest.id, from: 1, to: 32, qty: 4 });
        expect(stored.outcome).toBe('moved');
        const before = core.document.objects.length;
        // Moved two tiles up, in one request: the same chest, the same contents, nothing doubled.
        const move = { id: buildId(), kind: 'move', object: chest.id, from: { x: 7, y: 6 }, x: 7, y: 4 } as const;
        expect(send(move)).toMatchObject({ outcome: 'moved', replayed: false, inventoryChanged: false });
        expect(send(move)).toMatchObject({ outcome: 'moved', replayed: true }); // sent again: nothing more
        expect(core.document.objects).toHaveLength(before);
        const moved = core.document.objects.filter((o) => o.id === chest.id);
        expect(moved).toHaveLength(1);
        expect(moved[0]).toMatchObject({ x: 7, y: 4 });
        expect(moved[0]?.slots?.[0]).toEqual({ item: 'item.fence', qty: 4 });
        await core.close(); // saved with the request
        core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => now });
        await core.join(zoe.characterId, 'Zoé');
        expect(core.document.objects.find((o) => o.id === chest.id)).toMatchObject({ x: 7, y: 4 });
        expect(core.document.objects.find((o) => o.id === chest.id)?.slots?.[0]).toEqual({
          item: 'item.fence',
          qty: 4,
        });
        expect(core.build(zoe.characterId, move)).toMatchObject({ outcome: 'moved', replayed: true });
        await core.close();
      });

      it('gives an object to the first of two players moving it at once, and lets a visitor touch nothing', async () => {
        const zoe = await newPlayer('Zoé');
        const max = await newPlayer('Max');
        const lea = await newPlayer('Léa');
        await giveSlots(zoe.characterId, { item: 'item.fence', qty: 2 });
        let now = T0;
        const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
        await core.join(zoe.characterId, 'Zoé');
        await core.join(max.characterId, 'Max');
        await core.join(lea.characterId, 'Léa', ROLE_PERMISSIONS.visitor);
        standOn(core, zoe.characterId, 8, 6);
        standOn(core, max.characterId, 8, 4);
        standOn(core, lea.characterId, 6, 6);
        const send = (who: string, request: Parameters<IslandCore['build']>[1]) => {
          now += 500;
          return core.build(who, request).outcome;
        };
        expect(send(zoe.characterId, { id: buildId(), kind: 'place', item: 'item.fence', x: 7, y: 6 })).toBe('placed');
        const fence = core.document.objects.find((o) => o.def === 'object.fence');
        if (!fence) throw new Error('no fence');
        // Both lifted it from (7, 6); Zoé sets it down first, Max finds it gone.
        const lifted = { kind: 'move', object: fence.id, from: { x: 7, y: 6 } } as const;
        expect([
          send(zoe.characterId, { id: buildId(), ...lifted, x: 6, y: 7 }), // (7, 7) holds a tuft
          send(max.characterId, { id: buildId(), ...lifted, x: 8, y: 3 }),
        ]).toEqual(['moved', 'gone']);
        expect(core.document.objects.filter((o) => o.def === 'object.fence')).toEqual([{ ...fence, x: 6, y: 7 }]);
        // The visitor may neither move it, nor take it back, nor place anything: nothing changes.
        const before = JSON.stringify(core.document);
        const from = { x: 6, y: 7 };
        expect(send(lea.characterId, { id: buildId(), kind: 'move', object: fence.id, from, x: 6, y: 8 })).toBe(
          'not-allowed',
        );
        expect(send(lea.characterId, { id: buildId(), kind: 'take', object: fence.id })).toBe('not-allowed');
        expect(JSON.stringify(core.document)).toBe(before);
        // Max takes it back without a tool: one fence, in Max's bag now.
        expect(send(max.characterId, { id: buildId(), kind: 'take', object: fence.id })).toBe('removed');
        expect(core.document.objects.some((o) => o.def === 'object.fence')).toBe(false);
        expect(countItem(core.slotsOf(max.characterId) ?? [], 'item.fence')).toBe(1);
        expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.fence')).toBe(1);
        await core.close();
      });
    });

    it('shares a chest: a stack taken once by two at the same moment, every transfer journaled with the save', async () => {
      const zoe = await newPlayer('Zoé');
      const max = await newPlayer('Max');
      await giveSlots(zoe.characterId, { item: 'item.fence', qty: 5 }, { item: 'item.chest', qty: 1 });
      let now = T0;
      let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      await core.join(max.characterId, 'Max');
      standOn(core, zoe.characterId, 8, 6);
      standOn(core, max.characterId, 8, 5);
      expect(core.act(zoe.characterId, request(7, 6, 1)).outcome).toBe('placed');
      const chest = core.document.objects.find((o) => o.def === 'object.chest');
      if (!chest) throw new Error('no chest');
      const move = (who: string, from: number, to: number, qty: number, id = `request-${randomUUID()}`) => {
        now += 100;
        return { id, report: core.chestMove(who, { id, chest: chest.id, from, to, qty }) };
      };
      const put = move(zoe.characterId, 0, INVENTORY_SLOTS, 5); // bag slot 0 → chest slot 0
      expect(put.report).toMatchObject({ outcome: 'moved', inventoryChanged: true });
      // Both take the 5 fences at once: the first gets them, the second finds nothing there.
      const outcomes = [move(zoe.characterId, INVENTORY_SLOTS, 0, 5), move(max.characterId, INVENTORY_SLOTS, 0, 5)];
      expect(outcomes.map((o) => o.report.outcome)).toEqual(['moved', 'invalid']);
      // What came out of the chest is in the carnet of who took it, and of no one else (lot 5.2).
      expect(outcomes[0]?.report.found).toEqual(['item.fence']);
      expect(core.progressOf(max.characterId)?.found).not.toContain('item.fence');
      const fences = (who: string) => countItem(core.slotsOf(who) ?? [], 'item.fence');
      expect([
        fences(zoe.characterId),
        fences(max.characterId),
        countItem(core.chestSlots(chest.id) ?? [], 'item.fence'),
      ]).toEqual([5, 0, 0]);
      await core.close(); // saved: the island, both inventories and the journal together
      expect((await listChestTransfers(db, zoe.islandId)).map((t) => [t.item, t.qty, t.characterId])).toEqual([
        ['item.fence', -5, zoe.characterId],
        ['item.fence', 5, zoe.characterId],
      ]);
      // The deposit sent again after the reload: recognised, not applied twice, nothing journaled again.
      core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      standOn(core, zoe.characterId, 8, 6);
      expect(move(zoe.characterId, 0, INVENTORY_SLOTS, 5, put.id).report).toMatchObject({
        outcome: 'moved',
        replayed: true,
      });
      expect(fences(zoe.characterId)).toBe(5);
      await core.close();
      expect(await listChestTransfers(db, zoe.islandId)).toHaveLength(2);
    });

    it('lets a visitor change nothing of the island, and applies a new permission at once', async () => {
      const zoe = await newPlayer('Zoé');
      const max = await newPlayer('Max');
      await giveSlots(max.characterId, { item: 'item.hoe', qty: 1 }, { item: 'item.fence', qty: 2 });
      let now = T0;
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      await core.join(max.characterId, 'Max', ROLE_PERMISSIONS.visitor);
      standOn(core, max.characterId, 7, 7);
      const act = (x: number, y: number, slot: number) => {
        now += 500;
        return core.act(max.characterId, request(x, y, slot)).outcome;
      };
      const before = JSON.stringify(core.document);
      expect(act(7, 8, 0)).toBe('not-allowed'); // the pebble stays
      expect(act(7, 6, 0)).toBe('not-allowed'); // no tilling
      expect(act(6, 6, 1)).toBe('not-allowed'); // the flower at 6,6 stays (picking it is harvesting)
      expect(JSON.stringify(core.document)).toBe(before);
      expect(countItem(core.slotsOf(max.characterId) ?? [], 'item.stone')).toBe(0);
      core.setPermissions(max.characterId, ROLE_PERMISSIONS.member);
      expect(act(7, 8, 0)).toBe('gathered');
      expect(act(7, 6, 0)).toBe('tilled');
      await core.close();
    });

    it('writes a first find in the carnet of who found it, once, and in nobody else’s (lot 5.2)', async () => {
      const zoe = await newPlayer('Zoé');
      const max = await newPlayer('Max');
      let now = T0;
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      await core.join(max.characterId, 'Max');
      standOn(core, zoe.characterId, 7, 7);
      const report = core.act(zoe.characterId, request(7, 8));
      expect(report).toMatchObject({ outcome: 'gathered', found: ['item.stone'] });
      expect(core.progressOf(zoe.characterId)?.found.filter((f) => f === 'item.stone')).toHaveLength(1);
      expect(core.progressOf(max.characterId)?.found).not.toContain('item.stone');
      now += 1_000;
      standOn(core, zoe.characterId, 6, 7);
      expect(core.act(zoe.characterId, request(6, 6))).toMatchObject({
        outcome: 'gathered',
        found: ['item.flower.white'],
      });
      await core.close();
    });

    it('gives a resource to one player only when two use it at the same moment', async () => {
      const zoe = await newPlayer('Zoé');
      const max = await newPlayer('Max');
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => T0 });
      await core.join(zoe.characterId, 'Zoé');
      await core.join(max.characterId, 'Max');
      standOn(core, zoe.characterId, 6, 8);
      standOn(core, max.characterId, 8, 8);
      const outcomes = [core.act(zoe.characterId, request(7, 8)), core.act(max.characterId, request(7, 8))].map(
        (r) => r.outcome,
      );
      expect(outcomes).toEqual(['gathered', 'nothing']);
      const stones = [zoe, max].map((c) => countItem(core.slotsOf(c.characterId) ?? [], 'item.stone'));
      expect(stones).toEqual([1, 0]);
      await core.close();
    });

    it('refuses actions faster than the tool allows, without recording them', async () => {
      const zoe = await newPlayer('Zoé');
      let now = T0;
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      const empty = 7; // bare hands on bare sand: nothing to do, at the hand's pace
      const tooFast = request(8, 8, empty);
      expect(core.act(zoe.characterId, request(8, 8, empty)).outcome).toBe('nothing');
      expect(core.act(zoe.characterId, request(8, 8, empty)).outcome).toBe('nothing'); // a short burst is allowed
      expect(core.act(zoe.characterId, tooFast).outcome).toBe('too-fast');
      now += 250;
      expect(core.act(zoe.characterId, tooFast)).toMatchObject({ outcome: 'nothing', replayed: false }); // not recorded before
      await core.close();
    });

    it('fells a tree with the axe in several hits; its stump blocks the way until the tree grows back', async () => {
      const zoe = await newPlayer('Zoé');
      let now = T0;
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now, random: () => 0 });
      await core.join(zoe.characterId, 'Zoé');
      const oak = core.document.resources.find((r) => r.def === 'resource.tree.oak' && r.x === 7 && r.y === 5);
      const rule = core.catalog.harvest('resource.tree.oak');
      standOn(core, zoe.characterId, 8, 6);
      const axe = (core.slotsOf(zoe.characterId) ?? []).findIndex((s) => s?.item === 'item.axe');
      expect(core.act(zoe.characterId, request(7, 5, 0)).outcome).toBe('wrong-tool'); // the hoe
      const outcomes: string[] = [];
      for (let hit = 0; hit < (rule?.hits ?? 0); hit++) {
        now += 1_000;
        outcomes.push(core.act(zoe.characterId, request(7, 5, axe)).outcome);
      }
      expect(outcomes).toEqual([...Array.from({ length: (rule?.hits ?? 1) - 1 }, () => 'hit'), 'gathered']);
      // Its logs fell to the ground (lot 4.9), one by one, none in the bag yet; Zoé picks them up once landed.
      expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.log')).toBe(0);
      expect(core.document.drops.map((d) => [d.item, d.qty, d.by])).toEqual(
        Array.from({ length: rule?.drops[0]?.min ?? 0 }, () => ['item.log', 1, zoe.characterId]),
      );
      expect(core.collect(now)).toEqual([]); // still falling
      now += 2_000;
      pickUpAll(core, zoe.characterId, now);
      expect(core.document.drops).toEqual([]);
      expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.log')).toBe(rule?.drops[0]?.min);
      expect(core.players.get(zoe.characterId)).toMatchObject({ act: 'chop', acts: rule?.hits });
      // Gone, but its stump stands: nobody walks through it.
      expect(core.collisions.isBlocked(7, 5)).toBe(true);
      now += rule?.regrowMs ?? 0;
      standOn(core, zoe.characterId, 8, 7);
      expect(core.regrow()).toEqual([oak?.id]);
      expect(core.document.resources.find((r) => r.id === oak?.id)).toEqual(oak);
      await core.close();
    });

    it('gives experience for what the server applied, once despite a request sent again, saved (lot 5.1)', async () => {
      const zoe = await newPlayer('Zoé');
      let now = T0;
      let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now, random: () => 0 });
      await core.join(zoe.characterId, 'Zoé');
      const rule = core.catalog.harvest('resource.tree.oak');
      const foraging = content.skills.get('skill.foraging');
      const xpFor = (on: string) => foraging?.sources.find((s) => s.on === on && s.of === 'resource.tree.*')?.xp ?? 0;
      standOn(core, zoe.characterId, 8, 6);
      const axe = (core.slotsOf(zoe.characterId) ?? []).findIndex((s) => s?.item === 'item.axe');
      const reports = [];
      for (let hit = 0; hit < (rule?.hits ?? 0); hit++) {
        now += 1_000;
        reports.push(core.act(zoe.characterId, request(7, 5, axe, `request-oak-${hit}`)));
      }
      const expected = xpFor('hit') * ((rule?.hits ?? 1) - 1) + xpFor('gathered');
      expect(reports.at(-1)?.progressed).toEqual([
        expect.objectContaining({ skill: 'skill.foraging', xp: xpFor('gathered') }),
      ]);
      // The last hit sent again: recorded, nothing more is earned.
      const again = core.act(zoe.characterId, request(7, 5, axe, `request-oak-${(rule?.hits ?? 1) - 1}`));
      expect(again).toMatchObject({ replayed: true });
      expect(again.progressed).toBeUndefined();
      expect(core.progressOf(zoe.characterId)?.xp).toEqual({ 'skill.foraging': expected });
      // The logs picked up are found: a first time, never twice.
      now += 2_000;
      pickUpAll(core, zoe.characterId, now);
      expect(core.progressOf(zoe.characterId)?.found).toContain('item.log');
      await core.close();

      core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      expect(core.progressOf(zoe.characterId)?.xp).toEqual({ 'skill.foraging': expected });
      expect(core.progressOf(zoe.characterId)?.found.filter((f) => f === 'item.log')).toHaveLength(1);
      await core.close();
    });

    it('shakes the apple tree fruit to the ground at the first axe hit; it bears again later, saved (lot 4.10)', async () => {
      const zoe = await newPlayer('Zoé');
      let now = T0;
      let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now, random: () => 0.5 });
      await core.join(zoe.characterId, 'Zoé');
      const apple = core.document.resources.find((r) => r.def === 'resource.tree.apple');
      const fruit = core.catalog.harvest('resource.tree.apple')?.fruit;
      if (!apple || !fruit) throw new Error('no apple tree');
      standOn(core, zoe.characterId, apple.x, apple.y + 1);
      const axe = (core.slotsOf(zoe.characterId) ?? []).findIndex((s) => s?.item === 'item.axe');
      now += 1_000;
      const shaken = core.act(zoe.characterId, request(apple.x, apple.y, axe));
      expect(shaken.outcome).toBe('hit');
      expect(shaken.dropped?.map((d) => d.item)).toEqual(fruit.at.map(() => 'item.apple'));
      for (const drop of shaken.dropped ?? []) expect(shaken.springs?.[drop.id]?.afterMs).toBe(0);
      const fruitAt = now + fruit.regrowMs;
      expect(core.document.resources.find((r) => r.id === apple.id)).toMatchObject({ hits: 1, fruitAt });
      // Nothing left to shake: the next hit only hits.
      now += 1_000;
      const again = core.act(zoe.characterId, request(apple.x, apple.y, axe));
      expect([again.outcome, again.dropped]).toEqual(['hit', undefined]);
      now += 2_000;
      pickUpAll(core, zoe.characterId, now);
      expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.apple')).toBe(fruit.at.length);
      await core.close();
      // Saved: reopened, the tree still owes its fruit, and bears it again at its time, not before.
      core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => now });
      expect(core.document.resources.find((r) => r.id === apple.id)?.fruitAt).toBe(fruitAt);
      now = fruitAt - 1;
      expect(core.regrow()).toEqual([]);
      now = fruitAt;
      expect(core.regrow()).toEqual([apple.id]);
      expect(core.document.resources.find((r) => r.id === apple.id)?.fruitAt).toBeUndefined();
      await core.close();
    });

    describe('things on the ground (lot 4.9)', () => {
      /** Felled from its right with the axe in the slots: the oak at (7, 5) falls left, its logs on its left. */
      const fellOak = (core: IslandCore, characterId: string, clock: { now: number }): void => {
        standOn(core, characterId, 8, 6);
        const axe = (core.slotsOf(characterId) ?? []).findIndex((s) => s?.item === 'item.axe');
        let outcome = '';
        for (let i = 0; i < 10 && outcome !== 'gathered'; i++) {
          clock.now += 1_000;
          outcome = core.act(characterId, request(7, 5, axe)).outcome;
        }
        expect(outcome).toBe('gathered');
      };
      const feetOn = (core: IslandCore, characterId: string, x: number, y: number): void => {
        const player = core.players.get(characterId);
        if (!player) throw new Error('not present');
        player.x = x * SUBPIXELS;
        player.y = y * SUBPIXELS;
      };
      const logsOf = (core: IslandCore, characterId: string) => countItem(core.slotsOf(characterId) ?? [], 'item.log');
      const logsOnTheGround = (core: IslandCore) =>
        core.document.drops.filter((d) => d.item === 'item.log').reduce((n, d) => n + d.qty, 0);

      it('gives each thing to one character only, whoever felled it first, and loses or doubles nothing', async () => {
        const zoe = await newPlayer('Zoé');
        const max = await newPlayer('Max');
        const clock = { now: T0 };
        const core = await IslandCore.open(db, zoe.islandId, {
          ...options('room'),
          clock: () => clock.now,
          random: () => 0.99,
        });
        await core.join(zoe.characterId, 'Zoé');
        await core.join(max.characterId, 'Max'); // a member: allowed to pick things up
        fellOak(core, zoe.characterId, clock);
        const [first, second] = core.document.drops;
        if (!first || !second) throw new Error('nothing fell');
        expect(logsOnTheGround(core)).toBe(3);
        // Max right on it, Zoé far away: the logs land, and stay Zoé's for a moment.
        feetOn(core, zoe.characterId, 150, 40);
        feetOn(core, max.characterId, first.x, first.y);
        expect(core.collect(first.readyAt - 1)).toEqual([]);
        expect(core.collect(first.readyAt)).toEqual([]);
        expect(core.collect(first.readyAt + PICKUP_PRIORITY_MS - 1)).toEqual([]);
        // Then anyone near enough: both of them standing on the logs, each log goes to one of them only.
        feetOn(core, zoe.characterId, second.x, second.y);
        const picked = core.collect(first.readyAt + PICKUP_PRIORITY_MS);
        expect(new Set(picked.map((p) => p.drop)).size).toBe(picked.length);
        expect(picked.find((p) => p.drop === first.id)?.by).toBe(max.characterId);
        expect(picked.find((p) => p.drop === second.id)?.by).toBe(zoe.characterId);
        pickUpAll(core, zoe.characterId, first.readyAt + PICKUP_PRIORITY_MS);
        expect(logsOnTheGround(core)).toBe(0);
        expect(logsOf(core, zoe.characterId) + logsOf(core, max.characterId)).toBe(3);
        expect(core.collect(clock.now + 60_000)).toEqual([]); // nothing left, nothing twice
        await core.close();
      });

      it('leaves things to a visitor and to a full bag, and fells the tree all the same', async () => {
        const zoe = await newPlayer('Zoé');
        const max = await newPlayer('Max');
        const full: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'item.stone', qty: 99 }));
        full[0] = { item: 'item.axe', qty: 1 };
        await giveSlots(zoe.characterId, ...full);
        const clock = { now: T0 };
        const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => clock.now });
        await core.join(zoe.characterId, 'Zoé');
        await core.join(max.characterId, 'Max', ROLE_PERMISSIONS.visitor);
        fellOak(core, zoe.characterId, clock); // a full bag does not stop the axe
        const before = core.slotsOf(zoe.characterId);
        const drop = core.document.drops[0];
        if (!drop) throw new Error('nothing fell');
        feetOn(core, zoe.characterId, drop.x, drop.y);
        feetOn(core, max.characterId, drop.x, drop.y);
        const later = drop.readyAt + PICKUP_PRIORITY_MS;
        expect(core.collect(later)).toEqual([]); // her bag is full, he may not
        expect(core.slotsOf(zoe.characterId)).toBe(before);
        expect(core.slotsOf(max.characterId)?.some((s) => s?.item === 'item.log')).toBe(false);
        // Made a member, he may: every log in reach goes to him at once, the only one of them with room.
        core.setPermissions(max.characterId, ROLE_PERMISSIONS.member);
        const picked = core.collect(later);
        expect(picked.map((p) => p.drop)).toContain(drop.id);
        expect(new Set(picked.map((p) => p.by))).toEqual(new Set([max.characterId]));
        expect(core.slotsOf(zoe.characterId)).toBe(before);
        await core.close();
      });

      it('saves what lies on the ground with the bags, together: after a crash, nothing is in two places', async () => {
        const zoe = await newPlayer('Zoé');
        const clock = { now: T0 };
        const crashed = await IslandCore.open(db, zoe.islandId, {
          ...options('crashed', 300),
          clock: () => clock.now,
          random: () => 0,
        });
        await crashed.join(zoe.characterId, 'Zoé');
        fellOak(crashed, zoe.characterId, clock);
        await crashed.checkpoint(); // the logs lie on the ground, saved
        clock.now += 2_000;
        pickUpAll(crashed, zoe.characterId, clock.now);
        expect([logsOnTheGround(crashed), logsOf(crashed, zoe.characterId)]).toEqual([0, 2]);
        // The process freezes before its next checkpoint: the pickup was never saved, on either side.
        await wait(450);
        let core = await IslandCore.open(db, zoe.islandId, { ...options('recovery'), clock: () => clock.now });
        await core.join(zoe.characterId, 'Zoé');
        expect([logsOnTheGround(core), logsOf(core, zoe.characterId)]).toEqual([2, 0]);
        expect(validateIslandDocument(core.document, core.catalog.placement)).toEqual([]);
        pickUpAll(core, zoe.characterId, clock.now);
        await core.close();
        core = await IslandCore.open(db, zoe.islandId, { ...options('room-3'), clock: () => clock.now });
        await core.join(zoe.characterId, 'Zoé');
        expect([logsOnTheGround(core), logsOf(core, zoe.characterId)]).toEqual([0, 2]);
        await core.close();
      });
    });

    it('grows a crop from tilling to harvest at server time, across an unloaded island, harvested once', async () => {
      const zoe = await newPlayer('Zoé');
      const max = await newPlayer('Max');
      let now = T0;
      let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now, random: () => 0 });
      await core.join(zoe.characterId, 'Zoé');
      const slotOf = (item: string) => (core.slotsOf(zoe.characterId) ?? []).findIndex((s) => s?.item === item);
      standOn(core, zoe.characterId, 4, 7); // grass all around (4, 6)
      const act = (slot: number) => {
        now += 1_000;
        return core.act(zoe.characterId, request(4, 6, slot)).outcome;
      };
      expect(act(slotOf('item.hoe'))).toBe('tilled');
      expect(act(slotOf('item.carrot.seeds'))).toBe('planted');
      expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.carrot.seeds')).toBe(4);
      expect(act(slotOf('item.watering-can'))).toBe('watered');
      const crop = core.document.crops[0];
      const rule = core.catalog.crop('crop.carrot');
      if (!crop || !rule) throw new Error('no crop');
      expect(act(slotOf('item.hoe'))).toBe('nothing'); // not ripe yet
      await core.close();

      now += rule.growthMs; // the island unloaded the whole time
      core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => now, random: () => 0 });
      await core.join(zoe.characterId, 'Zoé');
      await core.join(max.characterId, 'Max');
      standOn(core, zoe.characterId, 4, 7);
      standOn(core, max.characterId, 5, 6);
      const outcomes = [core.act(zoe.characterId, request(4, 6, 0)), core.act(max.characterId, request(4, 6, 0))];
      expect(outcomes.map((o) => o.outcome)).toEqual(['gathered', 'nothing']);
      expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.carrot')).toBe(rule.produce.min);
      expect(core.document.crops).toEqual([]);
      expect(core.document.soil).toEqual([{ x: 4, y: 6, wateredUntil: T0 + 3_000 + core.catalog.waterLastsMs }]);
      await core.close();
    });

    it('moves items in the bag once, splits stacks, and refuses moves that make no sense', async () => {
      const zoe = await newPlayer('Zoé');
      let now = T0;
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
      await core.join(zoe.characterId, 'Zoé');
      const before = totals(core.slotsOf(zoe.characterId) ?? []);
      const seeds = (core.slotsOf(zoe.characterId) ?? []).findIndex((s) => s?.item === 'item.carrot.seeds');
      const move = { id: `move-${randomUUID()}`, from: seeds, to: 12, qty: 2 }; // 2 of the 5 carrot seeds
      expect(core.moveItems(zoe.characterId, move)).toMatchObject({ outcome: 'moved', inventoryChanged: true });
      expect(core.moveItems(zoe.characterId, move)).toMatchObject({
        outcome: 'moved',
        replayed: true,
        inventoryChanged: false,
      });
      const slots = core.slotsOf(zoe.characterId) ?? [];
      expect([slots[seeds], slots[12]]).toEqual([
        { item: 'item.carrot.seeds', qty: 3 },
        { item: 'item.carrot.seeds', qty: 2 },
      ]);
      expect(core.moveItems(zoe.characterId, { id: `move-${randomUUID()}`, from: 20, to: 21 }).outcome).toBe('invalid'); // empty slot
      expect(totals(core.slotsOf(zoe.characterId) ?? [])).toEqual(before);
      // A flood of moves is bounded: beyond the burst, refused until time passes.
      const outcomes = Array.from(
        { length: 20 },
        () => core.moveItems(zoe.characterId, { id: `move-${randomUUID()}`, from: 0, to: 1 }).outcome,
      );
      expect(outcomes).toContain('too-fast');
      now += 1_000;
      expect(core.moveItems(zoe.characterId, { id: `move-${randomUUID()}`, from: 0, to: 1 }).outcome).toBe('moved');
      expect(totals(core.slotsOf(zoe.characterId) ?? [])).toEqual(before);
      await core.close();
    });

    it('lets a new player complete the loop of the slice with the starting kit, at the smallest drops', async () => {
      // GDD §5.3, criterion 1, as far as rules and balance go: from a new island and the starting kit, a
      // field is tilled, sown, watered and harvested, trees are felled, a chest is made at the workbench,
      // placed and filled. Every random drop at its minimum: the loop never depends on luck. (Whether a
      // newcomer finds the way alone in under 15 minutes is for the playtest.)
      const zoe = await newPlayer('Zoé');
      let now = T0;
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now, random: () => 0 });
      await core.join(zoe.characterId, 'Zoé');
      const slots = () => core.slotsOf(zoe.characterId) ?? [];
      const slotOf = (item: string) => slots().findIndex((s) => s?.item === item);
      const act = (standX: number, standY: number, x: number, y: number, item: string) => {
        now += 1_000; // the tools' pace
        standOn(core, zoe.characterId, standX, standY);
        return core.act(zoe.characterId, request(x, y, slotOf(item))).outcome;
      };
      const actions: string[] = [];
      const record = (outcome: string) => {
        actions.push(outcome);
        return outcome;
      };

      // The field: till, sow and water the grass at (4, 6).
      expect(record(act(4, 7, 4, 6, 'item.hoe'))).toBe('tilled');
      expect(record(act(4, 7, 4, 6, 'item.carrot.seeds'))).toBe('planted');
      expect(record(act(4, 7, 4, 6, 'item.watering-can'))).toBe('watered');
      // Wood: the two oaks, felled with the axe (2 logs each at the least): 4 logs, 8 planks.
      for (const [x, y] of [
        [7, 5],
        [2, 3],
      ] as const) {
        let outcome = '';
        while (outcome !== 'gathered') outcome = record(act(x + 1, y + 1, x, y, 'item.axe'));
        now += 2_000; // the logs land, and Zoé walks over them
        pickUpAll(core, zoe.characterId, now);
      }
      expect(countItem(slots(), 'item.log')).toBeGreaterThanOrEqual(4);
      // Stone: the pebble beside the arrival, by hand.
      expect(record(act(8, 7, 7, 8, 'item.hoe'))).toBe('gathered');
      expect(countItem(slots(), 'item.stone')).toBe(1);
      // The workbench: 4 × planks, then the chest (8 planks, 1 stone).
      standOn(core, zoe.characterId, 5, 8); // beside the workbench's right tile (4, 8)
      const bench = core.document.objects.find((o) => o.def === 'station.workbench');
      if (!bench) throw new Error('no workbench');
      for (const recipe of ['recipe.planks', 'recipe.planks', 'recipe.planks', 'recipe.planks', 'recipe.chest']) {
        now += 1_000;
        const report = core.craft(zoe.characterId, { id: `request-${randomUUID()}`, station: bench.id, recipe });
        expect(report.outcome).toBe('crafted');
        actions.push('crafted');
      }
      expect(countItem(slots(), 'item.chest')).toBe(1);
      // Placed beside the felled oak's stump, then filled with the wheat seeds.
      expect(record(act(8, 6, 7, 6, 'item.chest'))).toBe('placed');
      const chest = core.document.objects.find((o) => o.def === 'object.chest');
      if (!chest) throw new Error('no chest placed');
      const seeds = slotOf('item.wheat.seeds');
      const stored = core.chestMove(zoe.characterId, {
        id: `request-${randomUUID()}`,
        chest: chest.id,
        from: seeds,
        to: INVENTORY_SLOTS,
        qty: 5,
      });
      expect(stored.outcome).toBe('moved');
      actions.push('stored');
      expect(countItem(core.chestSlots(chest.id) ?? [], 'item.wheat.seeds')).toBe(5);
      // The carrot grows within minutes, by the server's clock, and is harvested.
      const rule = core.catalog.crop('crop.carrot');
      if (!rule) throw new Error('no carrot');
      expect(rule.growthMs).toBeLessThanOrEqual(10 * 60_000);
      now += rule.growthMs;
      expect(record(act(4, 7, 4, 6, 'item.hoe'))).toBe('gathered');
      expect(countItem(slots(), 'item.carrot')).toBeGreaterThanOrEqual(rule.produce.min);
      // The whole loop: 3 for the field, 10 axe hits, a pick, 5 crafts, a placing, a move, a harvest.
      expect(actions).toHaveLength(22);
      await core.close();
    });

    describe('extensions', () => {
      const cost = (nth: number) => extensionCostOf(content, nth);
      const enough = (): Slot[] => [
        { item: 'item.log', qty: 99 },
        { item: 'item.stone', qty: 99 },
        { item: 'item.plank', qty: 99 },
      ];
      const extendRequest = (mx: number, my: number) => ({ id: `request-${randomUUID()}`, mx, my });

      it('extends the island once, paid once, saved with its registry row, and sent again in vain', async () => {
        const zoe = await newPlayer('Zoé');
        await giveSlots(zoe.characterId, ...enough());
        await grantSolins(db, zoe.characterId, zoe.islandId, 10_000);
        let now = T0;
        const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
        await core.join(zoe.characterId, 'Zoé');
        const logs = () => countItem(core.slotsOf(zoe.characterId) ?? [], 'item.log');
        const request = extendRequest(0, -1);
        expect(core.extend(zoe.characterId, request)).toMatchObject({ outcome: 'extended', inventoryChanged: true });
        expect(logs()).toBe(99 - (cost(1).find((s) => s.item === 'item.log')?.qty ?? 0));
        expect(Object.keys(core.document.modules).sort()).toEqual(['0,-1', '0,0']);
        expect(core.extend(zoe.characterId, request)).toMatchObject({ outcome: 'extended', replayed: true });
        expect(logs()).toBe(99 - (cost(1).find((s) => s.item === 'item.log')?.qty ?? 0));
        now += 1_000;
        // The second extension costs more; the same place again is refused, and costs nothing.
        expect(core.extend(zoe.characterId, extendRequest(0, -1)).outcome).toBe('exists');
        now += 1_000;
        expect(core.extend(zoe.characterId, extendRequest(1, 0)).outcome).toBe('covers-dock');
        now += 1_000;
        expect(core.extend(zoe.characterId, extendRequest(-1, 0)).outcome).toBe('extended');
        expect(logs()).toBe(
          99 -
            (cost(1).find((s) => s.item === 'item.log')?.qty ?? 0) -
            (cost(2).find((s) => s.item === 'item.log')?.qty ?? 0),
        );
        expect(validateIslandDocument(core.document, core.catalog.placement)).toEqual([]);
        await core.close();
        const registry = await listIslandModules(db, zoe.islandId);
        expect(registry.map((m) => [m.mx, m.my, m.unlockedBy, m.requestId])).toEqual([
          [0, -1, zoe.characterId, request.id],
          [-1, 0, zoe.characterId, expect.any(String)],
        ]);
        expect(registry[0]?.cost).toEqual(cost(1));
        // Saved and woken again: the same island, its registry agreeing.
        const again = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => now });
        expect(Object.keys(again.document.modules).sort()).toEqual(['-1,0', '0,-1', '0,0']);
        await again.close();
      });

      it('asks its share in Solins, refused whole without it, and names the entry that paid (lot 6.5)', async () => {
        const zoe = await newPlayer('Zoé');
        await giveSlots(zoe.characterId, ...enough());
        let now = T0;
        let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
        await core.join(zoe.characterId, 'Zoé');
        const need = extensionSolinsOf(content, 1);
        expect(need).toBeGreaterThan(0);
        expect(core.extend(zoe.characterId, extendRequest(0, -1)).outcome).toBe('too-poor');
        expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.log')).toBe(99); // nothing taken
        await core.close();
        await grantSolins(db, zoe.characterId, zoe.islandId, need + 7);
        now += 1_000;
        core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => now });
        await core.join(zoe.characterId, 'Zoé');
        const request = extendRequest(0, -1);
        expect(core.extend(zoe.characterId, request).outcome).toBe('extended');
        expect(core.solinsOf(zoe.characterId)).toBe(7);
        await core.close();
        const row = await sql<{ kind: string; details: { mx: number } }>`
          SELECT e.kind, e.details FROM island_modules m JOIN ledger_entries e ON e.id = m.ledger_entry_id
          WHERE m.island_id = ${zoe.islandId}`.execute(db);
        expect(row.rows).toEqual([{ kind: 'extension', details: { mx: 0, my: -1, nth: 1 } }]);
        expect(await auditLedger(db)).toEqual([]);
      });

      it('lets one of two players extend the same place at the same moment, and refuses who may not', async () => {
        const zoe = await newPlayer('Zoé');
        const max = await newPlayer('Max');
        const ana = await newPlayer('Ana');
        for (const p of [zoe, max, ana]) await giveSlots(p.characterId, ...enough());
        for (const p of [zoe, max, ana]) await grantSolins(db, p.characterId, p.islandId, 10_000);
        const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => T0 });
        await core.join(zoe.characterId, 'Zoé');
        await core.join(max.characterId, 'Max', ROLE_PERMISSIONS.owner); // a manager
        await core.join(ana.characterId, 'Ana', ROLE_PERMISSIONS.member); // builds, but may not extend
        const outcomes = [
          core.extend(zoe.characterId, extendRequest(0, 1)).outcome,
          core.extend(max.characterId, extendRequest(0, 1)).outcome,
          core.extend(ana.characterId, extendRequest(0, -1)).outcome,
        ];
        expect(outcomes).toEqual(['extended', 'exists', 'not-allowed']);
        const logs = (who: string) => countItem(core.slotsOf(who) ?? [], 'item.log');
        expect([logs(max.characterId), logs(ana.characterId)]).toEqual([99, 99]); // the refused paid nothing
        await core.close();
      });

      it('builds one house on new land, walks in through its door, and keeps it furnished after a save (lot 4.6)', async () => {
        const zoe = await newPlayer('Zoé');
        await giveSlots(
          zoe.characterId,
          ...enough(),
          { item: 'item.house', qty: 1 },
          { item: 'item.house', qty: 1 },
          { item: 'item.table', qty: 1 },
        );
        await grantSolins(db, zoe.characterId, zoe.islandId, 10_000);
        let now = T0;
        let core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
        const me = await core.join(zoe.characterId, 'Zoé');
        expect(core.extend(zoe.characterId, extendRequest(0, 1)).outcome).toBe('extended');
        type Request = Parameters<IslandCore['build']>[1];
        type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
        const send = (request: WithoutId<Request>) => {
          now += 500;
          return core.build(zoe.characterId, { id: `build-${randomUUID()}`, ...request });
        };
        // On the plot the new land keeps clear: walls on rows 14 to 18, columns 4 to 8, the door at (6, 18).
        standOn(core, zoe.characterId, 6, 19);
        expect(send({ kind: 'place', item: 'item.house', x: 4, y: 18 })).toMatchObject({
          outcome: 'placed',
          spent: [{ item: 'item.house', qty: 1 }],
        });
        expect(send({ kind: 'place', item: 'item.house', x: 1, y: 18 }).outcome).toBe('limit'); // one per island
        expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.house')).toBe(1);
        // Up through the door, until the back wall stops the feet on the first row inside.
        let seq = 0;
        for (let i = 0; i < 200; i++)
          core.move(zoe.characterId, { seq: ++seq, dx: 0, dy: -1, run: false }, (now += MOVEMENT.stepMs));
        expect(Math.floor((me.y - 1) / (16 * SUBPIXELS))).toBe(15);
        expect(Math.floor(me.x / (16 * SUBPIXELS))).toBe(6);
        expect(collides(core.collisions, me.x, me.y)).toBe(false);
        expect(send({ kind: 'place', item: 'item.table', x: 4, y: 16 }).outcome).toBe('placed');
        const house = core.document.objects.find((o) => o.def === 'object.house');
        await core.close(); // saved with the requests
        core = await IslandCore.open(db, zoe.islandId, { ...options('room-2'), clock: () => now });
        await core.join(zoe.characterId, 'Zoé');
        expect(core.document.objects.find((o) => o.def === 'object.house')).toEqual(house);
        expect(core.document.objects.find((o) => o.def === 'object.table')).toMatchObject({ x: 4, y: 16 });
        expect(core.collisions.isBlocked(4, 14)).toBe(true); // the back wall
        expect(core.collisions.isBlocked(6, 18)).toBe(false); // the door
        expect(core.collisions.isBlocked(5, 16)).toBe(false); // the floor inside
        await core.close();
      });

      it('lets eight players share the house, some inside and some out, each walking freely (lot 4.6)', async () => {
        const zoe = await newPlayer('Zoé');
        await giveSlots(zoe.characterId, ...enough(), { item: 'item.house', qty: 1 });
        await grantSolins(db, zoe.characterId, zoe.islandId, 10_000);
        let now = T0;
        const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now });
        const bodies = [await core.join(zoe.characterId, 'Zoé')];
        expect(core.extend(zoe.characterId, extendRequest(0, 1)).outcome).toBe('extended');
        standOn(core, zoe.characterId, 6, 19);
        now += 500;
        const placed = core.build(zoe.characterId, {
          id: `build-${randomUUID()}`,
          kind: 'place',
          item: 'item.house',
          x: 4,
          y: 18,
        });
        expect(placed.outcome).toBe('placed');
        const ids = [zoe.characterId];
        for (let i = 1; i < MAX_PLAYERS; i++) {
          const friend = await newPlayer(`Ami ${i}`);
          bodies.push(await core.join(friend.characterId, `Ami ${i}`, ROLE_PERMISSIONS.member));
          ids.push(friend.characterId);
        }
        let seq = 0;
        const walk = (who: string, dx: -1 | 0 | 1, dy: -1 | 0 | 1, steps: number): void => {
          for (let i = 0; i < steps; i++) core.move(who, { seq: ++seq, dx, dy, run: false }, (now += MOVEMENT.stepMs));
        };
        const tile = (body: { x: number; y: number }) => ({
          x: Math.floor(body.x / (16 * SUBPIXELS)),
          y: Math.floor((body.y - 1) / (16 * SUBPIXELS)),
        });
        // All eight in through the door, one after the other; then four walk out again, two of those inside
        // go to the left wall, two to the right.
        for (const id of ids) {
          standOn(core, id, 6, 19);
          walk(id, 0, -1, 200);
        }
        expect(bodies.map((b) => tile(b))).toEqual(Array.from({ length: MAX_PLAYERS }, () => ({ x: 6, y: 15 })));
        ids.slice(4).forEach((id) => walk(id, 0, 1, 200));
        ids.slice(0, 2).forEach((id) => walk(id, -1, 0, 200));
        ids.slice(2, 4).forEach((id) => walk(id, 1, 0, 200));
        expect(bodies.map((b) => tile(b))).toEqual([
          { x: 4, y: 15 },
          { x: 4, y: 15 },
          { x: 8, y: 15 },
          { x: 8, y: 15 },
          ...Array.from({ length: 4 }, () => ({ x: 6, y: 19 })), // out on the doorstep, stopped by the shore
        ]);
        for (const body of bodies) expect(collides(core.collisions, body.x, body.y)).toBe(false);
        expect(core.players.size).toBe(MAX_PLAYERS); // nobody left the room going in or out
        await core.close();
      });

      it('refuses an extension the bag cannot pay, taking nothing', async () => {
        const zoe = await newPlayer('Zoé');
        await giveSlots(zoe.characterId, { item: 'item.log', qty: 3 });
        const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => T0 });
        await core.join(zoe.characterId, 'Zoé');
        expect(core.extend(zoe.characterId, extendRequest(0, -1)).outcome).toBe('missing-inputs');
        expect(countItem(core.slotsOf(zoe.characterId) ?? [], 'item.log')).toBe(3);
        expect(Object.keys(core.document.modules)).toEqual(['0,0']);
        await core.close();
      });

      it('applies an extension once across a crash before its save, and the request sent again', async () => {
        const zoe = await newPlayer('Zoé');
        await giveSlots(zoe.characterId, ...enough());
        await grantSolins(db, zoe.characterId, zoe.islandId, 10_000);
        const crashed = await IslandCore.open(db, zoe.islandId, { ...options('crashed', 300), clock: () => T0 });
        await crashed.join(zoe.characterId, 'Zoé');
        const request = extendRequest(0, -1);
        expect(crashed.extend(zoe.characterId, request).outcome).toBe('extended');
        const resources = crashed.document.resources.map((r) => r.id);
        await wait(450); // the process froze before saving: nothing of it was written
        const core = await IslandCore.open(db, zoe.islandId, { ...options('recovery'), clock: () => T0 + 1_000 });
        await core.join(zoe.characterId, 'Zoé');
        expect(Object.keys(core.document.modules)).toEqual(['0,0']);
        expect(await listIslandModules(db, zoe.islandId)).toEqual([]);
        expect(core.extend(zoe.characterId, request)).toMatchObject({ outcome: 'extended', replayed: false });
        expect(core.extend(zoe.characterId, request)).toMatchObject({ outcome: 'extended', replayed: true });
        // The same module, the same things (identifiers from the island and the place).
        expect(core.document.resources.map((r) => r.id)).toEqual(resources);
        await core.close();
        expect(await listIslandModules(db, zoe.islandId)).toHaveLength(1);
        expect(
          countItem(
            migrateCharacterDocument(await loadInventory(db, zoe.characterId), [], () => 99).document.slots,
            'item.log',
          ),
        ).toBe(99 - (cost(1).find((s) => s.item === 'item.log')?.qty ?? 0));
      });

      it('refuses to open an island whose registry and document disagree, without keeping it locked', async () => {
        const zoe = await newPlayer('Zoé');
        await sql`INSERT INTO island_modules (island_id, mx, my, template_id) VALUES (${zoe.islandId}, 0, -1, 'module.meadow')`.execute(
          db,
        );
        await expect(IslandCore.open(db, zoe.islandId, options('room'))).rejects.toThrow(
          /registry and the document disagree/,
        );
        await sql`DELETE FROM island_modules WHERE island_id = ${zoe.islandId}`.execute(db);
        const core = await IslandCore.open(db, zoe.islandId, options('room-2')); // not locked by the refusal
        await core.close();
      });
    });

    it('migrates a version 1 island when it wakes, keeping a snapshot of the stored version', async () => {
      const zoe = await newPlayer('Zoé', 1);
      const core = await IslandCore.open(db, zoe.islandId, options('room'));
      expect(core.document.schemaVersion).toBe(ISLAND_SCHEMA_VERSION);
      expect((await listSnapshots(db, zoe.islandId)).map((s) => s.reason)).toEqual(['before_migration']);
      await core.close();
      const saved = await loadIslandState(db, zoe.islandId);
      expect([saved.schemaVersion, (saved.document as { schemaVersion: number }).schemaVersion]).toEqual([
        ISLAND_SCHEMA_VERSION,
        ISLAND_SCHEMA_VERSION,
      ]);
    });

    it('conserves every item over 800 random actions and crafts of two players', async () => {
      const zoe = await newPlayer('Zoé');
      const max = await newPlayer('Max');
      let now = T0;
      let state = 7;
      const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
      const core = await IslandCore.open(db, zoe.islandId, { ...options('room'), clock: () => now, random });
      const players = [zoe, max];
      for (const p of players) await core.join(p.characterId, 'P');
      const before = players.map((p) => totals(core.slotsOf(p.characterId) ?? []));
      const outcomes = new Set<string>();
      const balance = new Map<string, number>();
      const count = (stacks: readonly { item: string; qty: number }[] | undefined, sign: number) => {
        for (const s of stacks ?? []) balance.set(s.item, (balance.get(s.item) ?? 0) + sign * s.qty);
      };
      for (let i = 0; i < 800; i++) {
        now += 100 + Math.floor(random() * 400);
        if (i % 50 === 0) core.regrow(now);
        const actor = players[i % 2];
        if (!actor) continue;
        const [tx, ty] = [1 + Math.floor(random() * 8), 1 + Math.floor(random() * 8)];
        const bench = core.document.objects[0];
        // One action in five is a recipe at the workbench, chosen at random (made or refused, never in part).
        const crafting = i % 5 === 4 && bench !== undefined;
        if (crafting) standOn(core, actor.characterId, 5, 8);
        else standOn(core, actor.characterId, tx, Math.min(8, ty + 1));
        const recipes = [...content.recipes.keys()];
        const report = crafting
          ? core.craft(actor.characterId, {
              id: `request-${++seq}-${randomUUID().slice(0, 8)}`,
              station: bench.id,
              recipe: recipes[Math.floor(random() * recipes.length)] ?? '',
            })
          : core.act(actor.characterId, request(tx, ty, Math.floor(random() * 8)));
        count(report.gained, 1);
        count(report.spent, -1);
        if (report.outcome !== 'nothing' && report.outcome !== 'too-fast') outcomes.add(report.outcome);
      }
      const after = players.map((p) => totals(core.slotsOf(p.characterId) ?? []));
      const items = new Set([
        ...after.flatMap((m) => [...m.keys()]),
        ...before.flatMap((m) => [...m.keys()]),
        ...balance.keys(),
      ]);
      for (const item of items) {
        const held = after.reduce((n, m) => n + (m.get(item) ?? 0), 0);
        const had = before.reduce((n, m) => n + (m.get(item) ?? 0), 0);
        expect(held - had).toBe(balance.get(item) ?? 0);
      }
      // Picking, felling, tilling, sowing, watering and crafting all happened, and crafts were refused too.
      expect([...outcomes].sort()).toEqual(
        expect.arrayContaining(['crafted', 'gathered', 'hit', 'missing-inputs', 'planted', 'tilled', 'watered']),
      );
      await core.close();
    });
  });
});
