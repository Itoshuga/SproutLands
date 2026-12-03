// Validation of phase 4 (lot 4.8), with the real game server in processes of its own, the real Colyseus SDK
// and PostgreSQL:
// - eight players build at the same time on an extended island: they walk to the plot of the house, two race
//   to set the island's only house down, all furnish it, then place, move and take back objects at random,
//   on the same tiles and the same objects, sending some requests again. Nothing is lost or made twice: every
//   item is in a bag, set down, or in a chest, once; the saved island is valid and is what the players saw;
// - an extended, furnished island is saved, its server crashes after a further extension, and the island is
//   put back to its restore point: refused while the dead server's lease holds, done once it expires, and
//   woken by a new server as it was, its register of extensions following it.
import { randomUUID } from 'node:crypto';
import { Client, type Room } from '@colyseus/sdk';
import { extensionCostOf, loadContent, placementCatalog } from '@cozy/content';
import {
  createDatabase,
  createInvite,
  createIsland,
  createSnapshot,
  type Db,
  issueConnectionTicket,
  listIslandModules,
  listSnapshots,
  loadInventory,
  loadIslandState,
  migrateToLatest,
  redeemInvite,
  restoreIsland,
} from '@cozy/persistence';
import {
  BUILD_MESSAGE,
  BUILD_REACH,
  type BuildRequest,
  CHARACTER_DOCUMENT_VERSION,
  createIslandDocument,
  EXTEND_MESSAGE,
  extendIsland,
  feetTile,
  INVENTORY_MESSAGE,
  INVENTORY_SLOTS,
  type InventoryMessage,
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
  type Stack,
  totals,
  validateIslandDocument,
} from '@cozy/shared';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RoomTimings } from '../src/game/game-server.ts';
import { type Host, Hosts } from './support/hosts.ts';
import { grantSolins } from './support/solins.ts';

const DATABASE_URL = process.env['DATABASE_URL'];
const content = loadContent();
const catalog = placementCatalog(content);
const TILE_SUB = 16 * 16; // a tile, in the units of positions (pixels × subpixels)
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

/** The house of the tests: on the plot every extension leaves clear, here on the module south of the arrival. */
const HOUSE = { x: 4, y: 18 } as const;
/** Its interior (5 × 3 inside the walls, the door in the front wall at x 6). */
const INSIDE = { left: 4, right: 8, top: 15, bottom: 17 } as const;
/** From the arrival (8, 7) to the plot: down to the sand, along it, then down column 5 (clear on every template). */
const TO_THE_PLOT = [
  { x: 8, y: 9 },
  { x: 5, y: 9 },
  { x: 5, y: 12 },
] as const;

interface Seen {
  readonly def: string;
  readonly x: number;
  readonly y: number;
}

interface Player {
  readonly accountId: string;
  readonly characterId: string;
  readonly islandId: string;
}

interface Builder {
  readonly room: Room;
  readonly island: IslandDocument;
  slots(): readonly Slot[];
  feet(): { x: number; y: number } | undefined;
  objects(): Map<string, Seen>;
  /** Sends a build request (a new one, or one sent again) and waits for its result. */
  build(request: BuildRequest): Promise<ResultMessage>;
  extend(mx: number, my: number): Promise<ResultMessage>;
  walk(path: readonly { x: number; y: number }[]): Promise<void>;
}

/** Small deterministic generator (mulberry32): a failing run can be replayed with its seed. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stacks laid in a bag, each within its item's stack size. */
function bag(stacks: readonly Stack[]): Slot[] {
  const slots: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => null);
  let at = 0;
  for (const stack of stacks) {
    const size = content.items.get(stack.item)?.stackSize ?? 1;
    for (let left = stack.qty; left > 0; left -= size) slots[at++] = { item: stack.item, qty: Math.min(size, left) };
  }
  return slots;
}

/** Every item of an island and of its characters: in the bags, set down as objects, kept in chests, or on the ground. */
function everyItem(island: IslandDocument, bags: readonly (readonly Slot[])[]): Map<string, number> {
  const all = new Map<string, number>();
  const add = (item: string, qty: number): void => void all.set(item, (all.get(item) ?? 0) + qty);
  for (const slots of bags) for (const [item, qty] of totals(slots)) add(item, qty);
  for (const thing of island.objects) {
    const item = content.objects.get(thing.def)?.item; // a station (the workbench) is no item
    if (item) add(item, 1);
    for (const stack of thing.slots ?? []) if (stack) add(stack.item, stack.qty);
  }
  for (const drop of island.drops) add(drop.item, drop.qty); // lying on the ground (lot 4.9)
  return all;
}

const sorted = (map: Map<string, number>) => [...map].sort(([a], [b]) => a.localeCompare(b));
const objectsOf = (island: IslandDocument): string[] =>
  island.objects.map((o) => `${o.id} ${o.def} ${o.x},${o.y}`).sort();

describe.skipIf(!DATABASE_URL)('validation of phase 4, with game server processes', { timeout: 90_000 }, () => {
  let db: Db;
  let admin: Db;
  let hosts: Hosts;

  /** A player whose island has the starting module and the given extensions, made as the game makes them. */
  async function newPlayer(name: string, extensions: readonly [number, number, string][] = []): Promise<Player> {
    const accountId = randomUUID();
    await db.insertInto('accounts').values({ id: accountId, status: 'active', deleted_at: null }).execute();
    const start = content.modules.get('module.start');
    if (!start) throw new Error('content lacks module.start');
    let document = createIslandDocument(start, content.contentVersion, () => randomUUID());
    for (const [mx, my, template] of extensions) {
      const made = content.extensions.get(template);
      if (!made) throw new Error(`content lacks ${template}`);
      document = extendIsland(document, mx, my, made, () => randomUUID());
    }
    const created = await createIsland(db, {
      accountId,
      characterName: name,
      islandName: `Île de ${name}`,
      document,
      versions: { schemaVersion: ISLAND_SCHEMA_VERSION, contentVersion: content.contentVersion },
    });
    return { accountId, characterId: created.characterId, islandId: created.islandId };
  }

  /** Makes a player a member of another's island (the role's permissions: build, harvest, chests). */
  async function invite(owner: Player, guest: Player): Promise<Player> {
    const { code } = await createInvite(db, {
      islandId: owner.islandId,
      createdBy: owner.accountId,
      role: 'member',
      permissions: ROLE_PERMISSIONS.member,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await redeemInvite(db, code, guest.accountId);
    return { ...guest, islandId: owner.islandId };
  }

  const giveBag = async (player: Player, slots: readonly Slot[]): Promise<void> => {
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
      .where('character_id', '=', player.characterId)
      .execute();
    await grantSolins(db, player.characterId, player.islandId, 10_000); // extensions cost Solins too (lot 6.5)
  };
  const savedBag = async (player: Player): Promise<readonly Slot[]> =>
    migrateCharacterDocument(await loadInventory(db, player.characterId), [], () => 99).document.slots;
  const savedIsland = async (islandId: string) => (await loadIslandState(db, islandId)).document as IslandDocument;

  /** Enters an island with a fresh ticket; a new process takes it once a dead one's lease expires. */
  async function enter(host: Host, player: Player): Promise<Builder> {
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
    const results = new Map<string, ResultMessage[]>();
    const island = new Promise<IslandDocument>((resolve) => room.onMessage(ISLAND_MESSAGE, resolve));
    room.onMessage(INVENTORY_MESSAGE, (m: InventoryMessage) => (slots = m.slots));
    room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.set(m.id, [...(results.get(m.id) ?? []), m]));
    room.onMessage('*', () => undefined); // the island's shape and the chests: not needed here
    const state = () =>
      room.state as {
        players?: Map<string, { x: number; y: number }>;
        objects?: Map<string, Seen>;
      };
    const document = await island;
    await until('the inventory', () => slots.length > 0);
    await until('the objects', () => state().objects !== undefined);
    const answer = async (id: string, send: () => void): Promise<ResultMessage> => {
      const before = results.get(id)?.length ?? 0;
      send();
      return until(`the result of ${id}`, () => results.get(id)?.[before]);
    };
    let seq = 0;
    const move = (dx: number, dy: number): void => room.send(MOVE_MESSAGE, { seq: ++seq, dx, dy, run: true });
    const feet = () => {
      const me = state().players?.get(room.sessionId);
      return me ? feetTile(me) : undefined;
    };
    return {
      room,
      island: document,
      slots: () => slots,
      feet,
      objects: () => new Map([...(state().objects ?? [])].map(([id, o]) => [id, { def: o.def, x: o.x, y: o.y }])),
      build: (request) => answer(request.id, () => room.send(BUILD_MESSAGE, request)),
      extend: (mx, my) => {
        const id = `request-${randomUUID()}`;
        return answer(id, () => room.send(EXTEND_MESSAGE, { id, mx, my }));
      },
      // Straight lines, one axis at a time, steered by the position the server says, as a player would.
      walk: async (path) => {
        for (const to of path) {
          const target = { x: (to.x + 0.5) * TILE_SUB, y: (to.y + 0.75) * TILE_SUB };
          await until(`walking to ${to.x},${to.y}`, async () => {
            const me = state().players?.get(room.sessionId);
            if (!me) return undefined;
            const [gx, gy] = [target.x - me.x, target.y - me.y];
            if (Math.abs(gx) < 48 && Math.abs(gy) < 48) return true;
            if (Math.abs(gx) >= 48) move(Math.sign(gx), 0);
            else move(0, Math.sign(gy));
            await wait(50);
            return undefined;
          });
        }
        move(0, 0);
        await wait(100);
      },
    };
  }

  beforeAll(async () => {
    const schema = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`; // dropped after the run
    admin = createDatabase(DATABASE_URL ?? '');
    await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
    db = createDatabase(DATABASE_URL ?? '', schema);
    await migrateToLatest(db, schema);
    hosts = new Hosts(DATABASE_URL ?? '', schema, TIMINGS);
  });
  afterAll(async () => {
    hosts.killAll();
    await db.destroy();
    await admin.destroy();
  });

  it('lets eight players build at once on an extended island, and loses or doubles nothing', async () => {
    const owner = await newPlayer('Rose', [
      [0, 1, 'module.grove'],
      [-1, 0, 'module.meadow'],
      [-1, 1, 'module.quarry'],
    ]);
    const players: Player[] = [owner];
    for (let i = 1; i < 8; i++) players.push(await invite(owner, await newPlayer(`Bâtisseur ${i}`)));
    // What each brings: fences, signs, a chest, paths, furniture; the first two a house each (one may stand).
    const kit: Stack[] = [
      { item: 'item.fence', qty: 6 },
      { item: 'item.sign', qty: 3 },
      { item: 'item.chest', qty: 1 },
      { item: 'item.path.stone', qty: 6 },
      { item: 'item.chair', qty: 2 },
      { item: 'item.table', qty: 1 },
      { item: 'item.rug.blue', qty: 2 },
      { item: 'item.pot.leafy', qty: 1 },
      { item: 'item.bed.green', qty: 1 },
      { item: 'item.lamp.green', qty: 1 },
    ];
    const bags = players.map((_, i) => bag(i < 2 ? [{ item: 'item.house', qty: 1 }, ...kit] : kit));
    for (const [i, p] of players.entries()) await giveBag(p, bags[i] ?? []);
    const before = everyItem(await savedIsland(owner.islandId), bags);

    const host = await hosts.start('host-builders');
    const builders = await Promise.all(players.map((p) => enter(host, p)));
    await Promise.all(builders.map((b) => b.walk(TO_THE_PLOT)));
    const reached = builders.filter((b) => b.feet()?.y === 12).length;
    expect(reached).toBeGreaterThanOrEqual(6); // the lane is narrow: a straggler builds from where it stands

    // Two players set the house down on the same plot at the same moment: one house stands, once.
    const houses = await Promise.all(
      builders.slice(0, 2).map((b) => {
        const slot = b.slots().findIndex((s) => s?.item === 'item.house');
        expect(slot).toBeGreaterThanOrEqual(0);
        return b.build({ id: `request-${randomUUID()}`, kind: 'place', item: 'item.house', ...HOUSE });
      }),
    );
    expect(houses.map((r) => r.outcome).sort()).toEqual([expect.stringMatching(/^(limit|occupied)$/), 'placed']);
    // Everyone furnishes it at once, each choosing among the same nine tiles.
    const furnished = await Promise.all(
      builders.map((b, i) =>
        b.build({
          id: `request-${randomUUID()}`,
          kind: 'place',
          item: i % 2 === 0 ? 'item.chair' : 'item.table',
          x: INSIDE.left + 1 + (i % 3),
          y: INSIDE.top + (Math.floor(i / 3) % 3),
        }),
      ),
    );
    expect(furnished.filter((r) => r.outcome === 'placed').length).toBeGreaterThanOrEqual(4);

    // Then each builds at random within its reach, often where others do, for 30 requests.
    const outcomes = new Map<string, number>();
    const replays: string[] = [];
    await Promise.all(
      builders.map(async (b, i) => {
        const next = random(1000 + i);
        let last: { request: BuildRequest; outcome: string } | undefined;
        for (let n = 0; n < 30; n++) {
          await wait(120 + Math.floor(next() * 160));
          const feet = b.feet() ?? { x: 5, y: 12 };
          const near = (): { x: number; y: number } => ({
            x: feet.x - BUILD_REACH + Math.floor(next() * (2 * BUILD_REACH + 1)),
            y: feet.y - BUILD_REACH + Math.floor(next() * (2 * BUILD_REACH + 1)),
          });
          const others = [...b.objects()].filter(
            ([, o]) =>
              content.objects.has(o.def) &&
              Math.abs(o.x - feet.x) <= BUILD_REACH &&
              Math.abs(o.y - feet.y) <= BUILD_REACH,
          );
          const pick = others[Math.floor(next() * others.length)];
          const held = b.slots().filter((s): s is Stack => s !== null && content.items.has(s.item));
          const placeable = held.filter((s) => [...content.objects.values()].some((o) => o.item === s.item));
          const roll = next();
          let request: BuildRequest;
          if (roll < 0.05 && last) {
            request = last.request; // sent again, as after a timeout
          } else if (roll < 0.5 && placeable.length > 0) {
            const item = placeable[Math.floor(next() * placeable.length)]?.item ?? '';
            request = { id: `request-${randomUUID()}`, kind: 'place', item, ...near() };
          } else if (roll < 0.75 && pick) {
            const [object, at] = pick;
            request = { id: `request-${randomUUID()}`, kind: 'move', object, from: { x: at.x, y: at.y }, ...near() };
          } else if (pick) {
            request = { id: `request-${randomUUID()}`, kind: 'take', object: pick[0] };
          } else continue;
          const result = await b.build(request);
          if (last && request === last.request) {
            if (!result.replayed || result.outcome !== last.outcome)
              replays.push(`${result.outcome} (replayed: ${result.replayed}) after ${last.outcome}`);
            outcomes.set('replayed', (outcomes.get('replayed') ?? 0) + 1);
          } else outcomes.set(result.outcome, (outcomes.get(result.outcome) ?? 0) + 1);
          if (result.outcome !== 'too-fast') last = { request, outcome: result.outcome };
        }
      }),
    );
    expect(replays).toEqual([]); // a request sent again is answered as it was, and not applied again
    // Every kind of change happened, and players got in each other's way: taken, moved, or someone there.
    expect(outcomes.get('placed')).toBeGreaterThan(10);
    expect(outcomes.get('moved')).toBeGreaterThan(3);
    expect(outcomes.get('removed')).toBeGreaterThan(3);
    expect((outcomes.get('occupied') ?? 0) + (outcomes.get('gone') ?? 0)).toBeGreaterThan(3);
    expect(outcomes.get('replayed')).toBeGreaterThan(0);

    // What the players last saw, once every change has reached them.
    await wait(300);
    const seen = [...builders[0]!.objects()].map(([id, o]) => `${id} ${o.def} ${o.x},${o.y}`).sort();
    const lastBags = builders.map((b) => b.slots());
    await Promise.all(builders.map((b) => b.room.leave()));
    await until('the island unloaded', async () => ((await host.rooms()) === 0 ? true : undefined));

    const island = await savedIsland(owner.islandId);
    const after = await Promise.all(players.map(savedBag));
    expect(validateIslandDocument(island, catalog)).toEqual([]); // nothing overlaps, every house is whole
    expect(new Set(island.objects.map((o) => o.id)).size).toBe(island.objects.length);
    // One house at most: emptied by some, it may have been taken back by another (its item then in a bag).
    expect(island.objects.filter((o) => o.def === 'object.house').length).toBeLessThanOrEqual(1);
    expect(objectsOf(island)).toEqual(seen); // saved as the players saw it
    expect(after).toEqual(lastBags); // each bag saved as its player last saw it
    expect(sorted(everyItem(island, after))).toEqual(sorted(before)); // no item lost, none made
    expect(host.logs).toEqual([]);
    await host.close();
  });

  it('puts an extended, furnished island back to its restore point after a crash, its register following', async () => {
    const owner = await newPlayer('Iris', [[0, 1, 'module.grove']]);
    // The island as built: its house on the plot, furnished, and a chest of logs beside it.
    const island = await savedIsland(owner.islandId);
    const ids = { house: randomUUID(), chair: randomUUID(), bed: randomUUID(), chest: randomUUID() };
    const chestSlots = Array.from({ length: 24 }, (_, i): Slot => (i === 0 ? { item: 'item.log', qty: 12 } : null));
    const built: IslandDocument = {
      ...island,
      objects: [
        ...island.objects,
        { id: ids.house, def: 'object.house', ...HOUSE },
        { id: ids.chair, def: 'object.chair.right', x: 5, y: 16 },
        { id: ids.bed, def: 'object.bed.green.south', x: 7, y: 17 },
        { id: ids.chest, def: 'object.chest', x: 8, y: 12, slots: chestSlots },
      ],
    };
    expect(validateIslandDocument(built, catalog)).toEqual([]);
    await db
      .updateTable('island_state')
      .set({ document: JSON.stringify(built) })
      .where('island_id', '=', owner.islandId)
      .execute();
    // The owner holds the price of the second extension, and a fence.
    await giveBag(owner, bag([...extensionCostOf(content, 2), { item: 'item.fence', qty: 1 }]));

    // A visit: the island grows to the west, and a fence goes up by the arrival.
    const first = await hosts.start('host-first');
    const visit = await enter(first, owner);
    expect((await visit.extend(-1, 0)).outcome).toBe('extended');
    const fence = await visit.build({ id: `request-${randomUUID()}`, kind: 'place', item: 'item.fence', x: 6, y: 8 });
    expect(fence.outcome).toBe('placed');
    await visit.room.leave();
    await until('the island unloaded', async () => ((await first.rooms()) === 0 ? true : undefined));

    // The game kept a restore point of the island at its wake; support makes one of the island now.
    expect((await listSnapshots(db, owner.islandId)).map((s) => s.reason)).toEqual(['periodic']);
    const point = await createSnapshot(db, owner.islandId, 'manual');
    const saved = await savedIsland(owner.islandId);
    const register = (await listIslandModules(db, owner.islandId)).map((m) => `${m.mx},${m.my} ${m.templateId}`);
    expect(Object.keys(saved.modules).sort()).toEqual(['-1,0', '0,0', '0,1']);
    expect(register).toHaveLength(2);

    // A further extension, to the north, then the server dies with the island loaded.
    await giveBag(owner, bag(extensionCostOf(content, 3)));
    const again = await enter(first, owner);
    expect((await again.extend(0, -1)).outcome).toBe('extended'); // saved at once (level A)
    const spent = await savedBag(owner);
    await first.kill();

    // Support puts the island back: refused while the dead server's lease holds, done once it expires.
    const restore = () =>
      restoreIsland(db, {
        islandId: owner.islandId,
        snapshotId: point,
        operator: 'operator:test',
        reason: 'phase 4 validation',
        holderId: 'support',
        leaseTtlMs: 5_000,
      });
    await expect(restore()).rejects.toThrow(/is loaded/);
    const restored = await until(
      'the dead server’s lease to expire',
      async () => {
        try {
          return await restore();
        } catch {
          await wait(200);
          return undefined;
        }
      },
      6_000,
    );
    expect(restored.toVersion).toBeGreaterThan(restored.fromVersion);

    // A new server wakes the island as it was at the restore point: its shape, the house and what it holds.
    const second = await hosts.start('host-second');
    const back = await enter(second, owner);
    expect(Object.keys(back.island.modules).sort()).toEqual(['-1,0', '0,0', '0,1']);
    expect(objectsOf(back.island)).toEqual(objectsOf(saved));
    expect(back.island.objects.find((o) => o.id === ids.chest)?.slots?.[0]).toEqual({ item: 'item.log', qty: 12 });
    expect([...back.objects().keys()].sort()).toEqual(saved.objects.map((o) => o.id).sort());
    // The register follows the island; the extension undone, with who paid what, waits in the audit.
    expect((await listIslandModules(db, owner.islandId)).map((m) => `${m.mx},${m.my} ${m.templateId}`)).toEqual(
      register,
    );
    const audit = await db
      .selectFrom('audit_log')
      .select('details')
      .where('island_id', '=', owner.islandId)
      .where('action', '=', 'island_restored')
      .executeTakeFirstOrThrow();
    expect(audit.details).toMatchObject({
      modulesDropped: [{ mx: 0, my: -1, unlockedBy: owner.characterId, cost: extensionCostOf(content, 3) }],
    });
    // Bags are not restored (data model §9): the price paid stays paid, for a traced compensation.
    expect(back.slots()).toEqual(spent);
    await back.room.leave();
    await until('the island unloaded', async () => ((await second.rooms()) === 0 ? true : undefined));
    expect(second.logs.filter((line) => !line.includes('island unavailable'))).toEqual([]);
    await second.close();
  });
});
