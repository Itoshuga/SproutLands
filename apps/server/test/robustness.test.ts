// Robustness of the vertical slice (lot 3.9, GDD §5.3, criteria 3 and 4), with the real game server in
// processes of its own and the real Colyseus SDK, on PostgreSQL:
// - a crash in the middle of a checkpoint: the process dies while its save transaction is open; nothing of
//   that save remains, what was saved before stays, and the requests sent again are applied once;
// - the owner leaves or drops: the island stays with its members, who may also enter it while the owner
//   is away, and the owner comes back to their work;
// - a dropped player back on a new connection: it takes its character over at once, where it stood, and the
//   old connection's window closing later never takes the character from it (it used to leave a ghost);
// - a restart and a cold island: the server stops cleanly, the island unloads, a new process wakes it hours
//   later (its clock runs ahead): everything is as it was, and the crops grew by the server's clock.
import { type ChildProcess, fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client, type Room } from '@colyseus/sdk';
import { loadContent } from '@cozy/content';
import {
  createDatabase,
  createInvite,
  createIsland,
  type Db,
  issueConnectionTicket,
  loadInventory,
  loadIslandState,
  migrateToLatest,
  redeemInvite,
} from '@cozy/persistence';
import {
  countItem,
  createIslandDocument,
  INVENTORY_MESSAGE,
  type InventoryMessage,
  isPresent,
  ISLAND_MESSAGE,
  ISLAND_ROOM,
  ISLAND_SCHEMA_VERSION,
  type IslandDocument,
  migrateCharacterDocument,
  MOVE_MESSAGE,
  RESULT_MESSAGE,
  type ResultMessage,
  ROLE_PERMISSIONS,
  type Slot,
  USE_MESSAGE,
} from '@cozy/shared';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RoomTimings } from '../src/game/game-server.ts';
import type { ProcessReply, ProcessRequest } from './support/game-process.ts';

const DATABASE_URL = process.env['DATABASE_URL'];
const content = loadContent();
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async <T>(what: string, probe: () => T | undefined | Promise<T | undefined>, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await wait(25);
  }
};

/** Short timings: a checkpoint every 200 ms, a lease of 1.5 s (a dead process lets go of it quickly). */
const TIMINGS: RoomTimings = { checkpointMs: 200, leaseTtlMs: 1500, graceMs: 400, reconnectSeconds: 1 };

interface Host {
  readonly endpoint: string;
  /** What the process wrote to its error output, line by line. */
  readonly logs: string[];
  rooms(): Promise<number>;
  /** A clean stop: final checkpoints, leases released. */
  close(): Promise<void>;
  /** A crash: the process is killed outright. */
  kill(): Promise<void>;
}

interface ResourceView {
  readonly def: string;
  readonly x: number;
  readonly y: number;
  readonly present: boolean;
}

interface Visit {
  readonly room: Room;
  readonly island: IslandDocument;
  slots(): readonly Slot[];
  /** Sends a use request (a new one, or one sent again with its id) and waits for its result. */
  use(x: number, y: number, slot: number, id?: string): Promise<ResultMessage & { id: string }>;
  resources(): Map<string, ResourceView>;
  soil(): Map<string, boolean>;
  crops(): Map<string, { def: string; stage: number; ripe: boolean }>;
}

// Processes start, crash and restart, leases expire: each scenario takes a few seconds.
describe.skipIf(!DATABASE_URL)('robustness of the slice, with game server processes', { timeout: 30_000 }, () => {
  let db: Db;
  let admin: Db;
  let schema = '';
  const children = new Set<ChildProcess>();

  async function newPlayer(name: string): Promise<{ accountId: string; characterId: string; islandId: string }> {
    const accountId = randomUUID();
    await db.insertInto('accounts').values({ id: accountId, status: 'active', deleted_at: null }).execute();
    const start = content.modules.get('module.start');
    if (!start) throw new Error('content lacks module.start');
    const created = await createIsland(db, {
      accountId,
      characterName: name,
      islandName: `Île de ${name}`,
      document: createIslandDocument(start, content.contentVersion, () => randomUUID()),
      versions: { schemaVersion: ISLAND_SCHEMA_VERSION, contentVersion: content.contentVersion },
    });
    return { accountId, characterId: created.characterId, islandId: created.islandId };
  }

  async function startHost(holderId: string, clockOffsetMs = 0): Promise<Host> {
    const child = fork(fileURLToPath(new URL('./support/game-process.ts', import.meta.url)), {
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    children.add(child);
    const logs: string[] = [];
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (text: string) => logs.push(...text.split(/\r?\n/).filter((line) => line.trim())));
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    const ask = <T extends ProcessReply['type']>(request: ProcessRequest, expected: T) =>
      new Promise<Extract<ProcessReply, { type: T }>>((resolve, reject) => {
        const listener = (message: ProcessReply): void => {
          if (message.type === 'error') reject(new Error(message.message));
          else if (message.type === expected) resolve(message as Extract<ProcessReply, { type: T }>);
          else return;
          child.off('message', listener);
        };
        child.on('message', listener);
        child.send(request);
      });
    const started = await ask(
      { type: 'start', databaseUrl: DATABASE_URL ?? '', schema, holderId, timings: TIMINGS, clockOffsetMs },
      'started',
    );
    return {
      endpoint: `http://127.0.0.1:${started.port}`,
      logs,
      rooms: async () => (await ask({ type: 'rooms' }, 'rooms')).count,
      close: async () => {
        await ask({ type: 'close' }, 'closed');
        await exited;
        children.delete(child);
      },
      kill: async () => {
        child.kill('SIGKILL');
        await exited;
        children.delete(child);
      },
    };
  }

  /** Enters an island with a fresh ticket; a new process takes it once a dead one's lease expires. */
  async function enter(host: Host, player: { accountId: string; islandId: string }): Promise<Visit> {
    const room = await until('a seat on the island', async () => {
      try {
        const ticket = await issueConnectionTicket(db, { accountId: player.accountId, islandId: player.islandId });
        return await new Client(host.endpoint).joinOrCreate(ISLAND_ROOM, {
          islandId: player.islandId,
          ticket: ticket.token,
        });
      } catch {
        await wait(150); // the island is still held by the previous process
        return undefined;
      }
    });
    let slots: readonly Slot[] = [];
    const results: (ResultMessage & { id: string })[] = [];
    const island = new Promise<IslandDocument>((resolve) => room.onMessage(ISLAND_MESSAGE, resolve));
    room.onMessage(INVENTORY_MESSAGE, (m: InventoryMessage) => (slots = m.slots));
    room.onMessage(RESULT_MESSAGE, (m: ResultMessage & { id: string }) => results.push(m));
    const state = () =>
      room.state as {
        resources?: Map<string, ResourceView>;
        soil?: Map<string, boolean>;
        crops?: Map<string, { def: string; stage: number; ripe: boolean }>;
      };
    const document = await island;
    await until('the starting inventory', () => slots.length > 0);
    await until('the resources', () => (state().resources?.size ?? 0) > 0);
    return {
      room,
      island: document,
      slots: () => slots,
      use: async (x, y, slot, id = `request-${randomUUID()}`) => {
        const before = results.length;
        room.send(USE_MESSAGE, { id, x, y, slot });
        return until(`the result of ${id}`, () => results.slice(before).find((r) => r.id === id));
      },
      resources: () => new Map(state().resources ?? []),
      soil: () => new Map(state().soil ?? []),
      crops: () => new Map(state().crops ?? []),
    };
  }

  /** Two things to pick by hand within reach of the spawn (the pebble and a flower beside the arrival). */
  function pickable(visit: Visit): [string, ResourceView][] {
    const { spawn } = visit.island;
    return [...visit.resources()].filter(
      ([, r]) =>
        r.present &&
        content.resources.get(r.def)?.harvest?.tool === 'hand' &&
        Math.max(Math.abs(r.x - spawn.x), Math.abs(r.y - spawn.y)) <= 1,
    );
  }

  const saved = async (player: { characterId: string; islandId: string }) => {
    const state = await loadIslandState(db, player.islandId);
    const character = migrateCharacterDocument(await loadInventory(db, player.characterId), [], () => 99).document;
    return { stateVersion: state.stateVersion, document: state.document as IslandDocument, slots: character.slots };
  };
  const presentIn = (document: IslandDocument, id: string): boolean => {
    const thing = document.resources.find((r) => r.id === id);
    return thing !== undefined && isPresent(thing);
  };

  beforeAll(async () => {
    schema = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`; // dropped after the run
    admin = createDatabase(DATABASE_URL ?? '');
    await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
    db = createDatabase(DATABASE_URL ?? '', schema);
    await migrateToLatest(db, schema);
  });
  afterAll(async () => {
    for (const child of children) child.kill('SIGKILL');
    await db.destroy();
    await admin.destroy();
  });

  it('survives a crash in the middle of a checkpoint: nothing half saved, nothing applied twice', async () => {
    const zoe = await newPlayer('Zoé');
    // A trap in the database: once armed, writing an inventory waits a minute, inside the save transaction
    // (the island is already written by then). The process is killed during that wait.
    await sql`CREATE TABLE crash_trap (armed boolean NOT NULL)`.execute(db);
    await sql`
      CREATE FUNCTION crash_wait() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM crash_trap WHERE armed) THEN PERFORM pg_sleep(60); END IF;
        RETURN NEW;
      END $$`.execute(db);
    await sql`CREATE TRIGGER crash_wait BEFORE INSERT OR UPDATE ON character_state
      FOR EACH ROW EXECUTE FUNCTION crash_wait()`.execute(db);

    const first = await startHost('host-a');
    let visit = await enter(first, zoe);
    // Saved first: the pebble beside the arrival picked, the grass above the spawn tilled.
    const [[pebbleId, pebble]] = pickable(visit) as [[string, ResourceView]];
    const pick = await visit.use(pebble.x, pebble.y, 0);
    expect(pick.outcome).toBe('gathered');
    await wait(450); // the tools' pace
    expect((await visit.use(8, 6, 0)).outcome).toBe('tilled');
    const seedsAt = (slots: readonly Slot[]) => countItem(slots, 'item.carrot.seeds');
    const cropIn = (document: IslandDocument) => document.crops.some((c) => c.x === 8 && c.y === 6);
    const before = await until('the pick and the tilling saved', async () => {
      const s = await saved(zoe);
      const tilled = s.document.soil.some((t) => t.x === 8 && t.y === 6);
      return countItem(s.slots, 'item.stone') === 1 && !presentIn(s.document, pebbleId) && tilled ? s : undefined;
    });
    const seeds = seedsAt(before.slots);

    // Then the sowing, which changes both the island (a crop) and the bag (a seed): its save is cut short.
    await sql`INSERT INTO crash_trap VALUES (true)`.execute(db);
    await wait(450);
    const sow = await visit.use(8, 6, 4);
    expect(sow.outcome).toBe('planted'); // applied in memory, and answered
    // The next checkpoint wrote the island and now waits on the inventory: the process dies there.
    const backend = await until('the save transaction waiting', async () => {
      const { rows } = await sql<{ pid: number }>`
        SELECT pid FROM pg_stat_activity
        WHERE state = 'active' AND wait_event = 'PgSleep' AND query ILIKE '%character_state%'`.execute(admin);
      return rows[0]?.pid;
    });
    await first.kill();
    // The database notices the connection is gone (here at once): the open transaction is rolled back.
    await sql`SELECT pg_terminate_backend(${backend})`.execute(admin);
    await sql`DELETE FROM crash_trap`.execute(db);

    const after = await saved(zoe);
    expect(after.stateVersion).toBe(before.stateVersion); // the interrupted save left nothing
    expect(cropIn(after.document)).toBe(false); // no crop on the island…
    expect(seedsAt(after.slots)).toBe(seeds); // …and the seed still in the bag: neither lost nor doubled
    expect(countItem(after.slots, 'item.stone')).toBe(1); // what was saved before stays

    // A new process takes the island once the dead one's lease has expired; the client sends again the
    // requests it holds: the lost one is applied (once), the saved one is recognised.
    const second = await startHost('host-b');
    visit = await enter(second, zoe);
    expect(seedsAt(visit.slots())).toBe(seeds);
    expect(visit.crops().has('8,6')).toBe(false);
    expect(await visit.use(8, 6, 4, sow.id)).toMatchObject({ outcome: 'planted', replayed: false });
    expect(await visit.use(8, 6, 4, sow.id)).toMatchObject({ outcome: 'planted', replayed: true });
    expect(await visit.use(pebble.x, pebble.y, 0, pick.id)).toMatchObject({ outcome: 'gathered', replayed: true });
    expect(seedsAt(visit.slots())).toBe(seeds - 1);
    expect(countItem(visit.slots(), 'item.stone')).toBe(1);
    await visit.room.leave();
    await second.close();
    // The new process only said it could not take the island while the dead one's lease ran.
    expect(second.logs.filter((line) => !line.includes('island unavailable'))).toEqual([]);
    const final = await saved(zoe);
    expect([seedsAt(final.slots), countItem(final.slots, 'item.stone')]).toEqual([seeds - 1, 1]);
    expect(final.document.crops.filter((c) => c.x === 8 && c.y === 6)).toHaveLength(1);
    await sql`DROP TRIGGER crash_wait ON character_state`.execute(db);
  });

  it('keeps the island with its members when the owner leaves or drops, and lets them in while the owner is away', async () => {
    const ana = await newPlayer('Ana');
    const ben = await newPlayer('Ben');
    const { code } = await createInvite(db, {
      islandId: ana.islandId,
      createdBy: ana.accountId,
      role: 'member',
      permissions: ROLE_PERMISSIONS.member,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await redeemInvite(db, code, ben.accountId);
    const benOnAna = { accountId: ben.accountId, islandId: ana.islandId };

    const host = await startHost('host-c');
    let owner = await enter(host, ana);
    let member = await enter(host, benOnAna);
    // The owner's connection drops (no goodbye): the member goes on, the island stays loaded.
    (owner.room.connection as unknown as { close(): void }).close();
    expect((await member.use(8, 6, 0)).outcome).toBe('tilled'); // the hoe on the grass above the spawn
    await wait(TIMINGS.reconnectSeconds * 1000 + 300); // the owner's place is given up
    expect(await host.rooms()).toBe(1);
    // The member leaves too: the island saves and unloads; the member comes back alone, the owner away.
    await member.room.leave();
    await until('the island unloaded', async () => ((await host.rooms()) === 0 ? true : undefined));
    member = await enter(host, benOnAna);
    expect(member.soil().has('8,6')).toBe(true);
    expect((await member.use(8, 6, 4)).outcome).toBe('planted'); // carrot seeds (slot 5 of the kit)
    // The owner comes back to the member's work.
    owner = await enter(host, ana);
    expect(owner.soil().has('8,6')).toBe(true);
    expect(owner.crops().get('8,6')).toMatchObject({ def: 'crop.carrot', ripe: false });
    await owner.room.leave();
    await member.room.leave();
    await host.close();
    expect(host.logs).toEqual([]); // the owner's place given up is no error (it used to log "onDrop error")
  });

  it('gives a dropped character to its new connection at once, and never takes it back when the old window closes', async () => {
    const zoe = await newPlayer('Zoé');
    const host = await startHost('host-d');
    const first = await enter(host, zoe);
    type Seen = Map<string, { y: number; seq: number }>;
    const me = (visit: Visit) => (visit.room.state as { players: Seen }).players.get(visit.room.sessionId);
    for (let seq = 1; seq <= 3; seq++) first.room.send(MOVE_MESSAGE, { seq, dx: 0, dy: 0, run: false });
    await until('three inputs acknowledged', () => (me(first)?.seq === 3 ? true : undefined));
    // The connection drops (no goodbye), and the same character comes back on a new one (a reloaded tab, or
    // a reconnection the client gave up): no waiting for the old place to be given up.
    (first.room.connection as unknown as { close(): void }).close();
    const started = Date.now();
    const second = await enter(host, zoe);
    expect(Date.now() - started).toBeLessThan(TIMINGS.reconnectSeconds * 1000);
    expect([...(second.room.state as { players: Seen }).players.keys()]).toEqual([second.room.sessionId]);
    // Its inputs count from one again, and are acknowledged.
    second.room.send(MOVE_MESSAGE, { seq: 1, dx: 0, dy: -1, run: false });
    await until('the new connection acknowledged', () => (me(second)?.seq === 1 ? true : undefined));
    // The old connection's window closes: the character stays with the new one, which goes on playing.
    await wait(TIMINGS.reconnectSeconds * 1000 + 300);
    second.room.send(MOVE_MESSAGE, { seq: 2, dx: 0, dy: 1, run: false });
    await until('still acknowledged', () => (me(second)?.seq === 2 ? true : undefined));
    expect((await second.use(8, 6, 0)).outcome).toBe('tilled');
    await second.room.leave();
    await until('the island unloaded', async () => ((await host.rooms()) === 0 ? true : undefined));
    expect((await saved(zoe)).document.soil.some((t) => t.x === 8 && t.y === 6)).toBe(true);
    await host.close();
    expect(host.logs).toEqual([]);
  });

  it('wakes a cold island after a restart as it was, its crops grown by the server clock', async () => {
    const lou = await newPlayer('Lou');
    const first = await startHost('host-d');
    let visit = await enter(first, lou);
    for (const [slot, outcome] of [
      [0, 'tilled'],
      [4, 'planted'],
      [1, 'watered'],
    ] as const) {
      expect((await visit.use(8, 6, slot)).outcome).toBe(outcome);
      await wait(450); // the tools' pace
    }
    const [[, pebble]] = pickable(visit) as [[string, ResourceView]];
    expect((await visit.use(pebble.x, pebble.y, 0)).outcome).toBe('gathered');
    const slotsBefore = visit.slots();
    await visit.room.leave();
    await until('the island unloaded', async () => ((await first.rooms()) === 0 ? true : undefined));
    await first.close(); // the server stops
    const stored = await saved(lou);

    // Hours later: a new process, whose clock runs ahead past the carrot's growth.
    const carrot = content.crops.get('crop.carrot');
    if (!carrot) throw new Error('no carrot');
    const second = await startHost('host-e', carrot.growthMs * 3);
    visit = await enter(second, lou);
    expect(visit.slots()).toEqual(slotsBefore);
    expect(visit.crops().get('8,6')).toMatchObject({ def: 'crop.carrot', ripe: true });
    const woken = visit.island;
    // Everything else as it was: terrain, resources, objects, the tilled soil.
    expect(woken.modules).toEqual(stored.document.modules);
    expect(woken.resources).toEqual(stored.document.resources);
    expect(woken.objects).toEqual(stored.document.objects);
    expect(visit.soil().has('8,6')).toBe(true); // the field comes with the room's state, not the arrival message
    const harvest = await visit.use(8, 6, 0);
    expect(harvest.outcome).toBe('gathered'); // a ripe crop gives its produce
    expect(countItem(visit.slots(), 'item.carrot')).toBeGreaterThanOrEqual(carrot.produce.min);
    await visit.room.leave();
    await second.close();
    expect([...first.logs, ...second.logs]).toEqual([]);
  });
});
