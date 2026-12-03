// The game server end to end with the real Colyseus SDK on PostgreSQL: admission by ticket, refusals
// that load nothing, reconnection after a drop, and an empty island unloaded after the grace period.
import { randomUUID } from 'node:crypto';
import { Client, type Room } from '@colyseus/sdk';
import { loadContent } from '@cozy/content';
import {
  createDatabase,
  createInvite,
  createIsland,
  type Db,
  issueConnectionTicket,
  listenAccessChanges,
  migrateToLatest,
  redeemInvite,
  removeMember,
  setMemberRole,
} from '@cozy/persistence';
import {
  CHARACTER_DOCUMENT_VERSION,
  BUILD_MESSAGE,
  CHEST_CLOSE_MESSAGE,
  CHEST_CONTENTS_MESSAGE,
  CHEST_MOVE_MESSAGE,
  CHEST_OPEN_MESSAGE,
  type ChestContentsMessage,
  createIslandDocument,
  countItem,
  DIRECTIONS,
  EXTEND_MESSAGE,
  GAME_CODES,
  ISLAND_SHAPE_MESSAGE,
  type IslandShapeMessage,
  INVENTORY_MESSAGE,
  INVENTORY_SLOTS,
  ISLAND_SCHEMA_VERSION,
  type InventoryMessage,
  ISLAND_MESSAGE,
  ISLAND_ROOM,
  type IslandDocument,
  MOTIONS,
  MOVE_MESSAGE,
  MOVEMENT,
  PICKED_MESSAGE,
  type PickedMessage,
  SUBPIXELS,
  TREE_FALL_MS,
  USE_MESSAGE,
  RESULT_MESSAGE,
  type ResultMessage,
  ROLE_MESSAGE,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  type RoleMessage,
} from '@cozy/shared';
import { createIslandRoomMetrics, type IslandRoomMetrics, MetricsRegistry } from '@cozy/telemetry';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type GameServer, startGameServer } from '../src/game/game-server.ts';
import { grantSolins } from './support/solins.ts';

const DATABASE_URL = process.env['DATABASE_URL'];
const content = loadContent();
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (what: string, probe: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!(await probe())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await wait(25);
  }
};

interface Players {
  get(id: string): { name: string; x: number; y: number; facing: number; motion: number; seq: number } | undefined;
  readonly size: number;
}

describe.skipIf(!DATABASE_URL)('game server on PostgreSQL', () => {
  let db: Db;
  let admin: Db;
  let game: GameServer;
  let metrics: IslandRoomMetrics;
  let endpoint: string;
  let schemaName = '';

  async function newPlayer(name: string): Promise<{ accountId: string; islandId: string }> {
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
    return { accountId, islandId: created.islandId };
  }
  const ticketFor = async (p: { accountId: string; islandId: string }) =>
    (await issueConnectionTicket(db, { accountId: p.accountId, islandId: p.islandId })).token;
  const enter = async (
    p: { accountId: string; islandId: string },
    ticket?: string,
  ): Promise<{ room: Room; island: Promise<IslandDocument> }> => {
    const client = new Client(endpoint);
    const room = await client.joinOrCreate(ISLAND_ROOM, {
      islandId: p.islandId,
      ticket: ticket ?? (await ticketFor(p)),
    });
    const island = new Promise<IslandDocument>((resolve) => room.onMessage(ISLAND_MESSAGE, resolve));
    return { room, island };
  };
  const leaseExpired = async (islandId: string): Promise<boolean> => {
    const { rows } = await sql<{ expired: boolean }>`
      SELECT expires_at < now() AS expired FROM island_leases WHERE island_id = ${islandId}`.execute(db);
    return rows[0]?.expired ?? true;
  };

  beforeAll(async () => {
    const schema = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`; // dropped after the run
    schemaName = schema;
    admin = createDatabase(DATABASE_URL ?? '');
    await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
    db = createDatabase(DATABASE_URL ?? '', schema);
    await migrateToLatest(db, schema);
    metrics = createIslandRoomMetrics(new MetricsRegistry());
    game = await startGameServer('127.0.0.1', 0, {
      db,
      content,
      holderId: `test-${randomUUID()}`,
      metrics,
      timings: { checkpointMs: 200, leaseTtlMs: 3000, graceMs: 400, reconnectSeconds: 2 },
      log: () => undefined,
      listenAccess: (onChange) => {
        const url = new URL(DATABASE_URL ?? '');
        url.searchParams.set('options', `-c search_path=${schema}`);
        return listenAccessChanges(url.toString(), onChange);
      },
    });
    endpoint = `http://127.0.0.1:${game.port}`;
  });
  afterAll(async () => {
    await game.close();
    await db.destroy();
    await admin.destroy();
  });

  it('admits the owner with a ticket, sends the island and places the character at the spawn', async () => {
    const zoe = await newPlayer('Zoé');
    const { room, island } = await enter(zoe);
    const document = await island;
    expect(document.modules['0,0']?.templateId).toBe('module.start');
    await until('the state', () => (room.state as { players?: Players }).players?.get(room.sessionId) !== undefined);
    const me = (room.state as { players: Players }).players.get(room.sessionId);
    expect(me).toMatchObject({
      name: 'Zoé',
      x: (document.spawn.x * 16 + 8) * SUBPIXELS,
      y: (document.spawn.y * 16 + 14) * SUBPIXELS,
    });
    expect(metrics.roomsActive.value).toBeGreaterThanOrEqual(1);
    expect(metrics.wakeSeconds.count).toBeGreaterThanOrEqual(1);
    await room.leave();
  });

  it('moves the character from its inputs, and rejects positions and malformed inputs', async () => {
    const sam = await newPlayer('Sam');
    const { room } = await enter(sam);
    const mine = () => (room.state as { players?: Players }).players?.get(room.sessionId);
    await until('the state', () => mine() !== undefined);
    const start = { ...mine() };
    const rejected = metrics.rejectedMessages.value;
    room.send(MOVE_MESSAGE, { seq: 1, dx: 1, dy: 0, run: false });
    room.send(MOVE_MESSAGE, { seq: 2, dx: 1, dy: 0, run: false });
    room.send(MOVE_MESSAGE, { x: 9999, y: 9999 }); // a position declared by the client: never applied
    room.send(MOVE_MESSAGE, { seq: 3, dx: 5, dy: 0, run: false });
    await until('the moves', () => mine()?.seq === 2);
    const step = (MOVEMENT.walkSpeed * MOVEMENT.stepMs * SUBPIXELS) / 1000;
    expect(mine()).toMatchObject({
      x: (start.x ?? 0) + 2 * step,
      y: start.y,
      facing: DIRECTIONS.indexOf('right'),
      motion: MOTIONS.indexOf('walk'),
    });
    await until('the rejections', () => metrics.rejectedMessages.value >= rejected + 2);
    await room.leave();
  });

  it('gives the inventory, applies a use request once, and shows the change to everyone', async () => {
    const sam = await newPlayer('Sam');
    const client = new Client(endpoint);
    const room = await client.joinOrCreate(ISLAND_ROOM, { islandId: sam.islandId, ticket: await ticketFor(sam) });
    const inventories: InventoryMessage[] = [];
    const results: ResultMessage[] = [];
    room.onMessage(ISLAND_MESSAGE, () => undefined);
    room.onMessage(INVENTORY_MESSAGE, (m: InventoryMessage) => inventories.push(m));
    room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.push(m));
    await until('the starting inventory', () => inventories.length === 1);
    expect(inventories[0]?.slots[0]).toEqual({ item: 'item.hoe', qty: 1 });

    // The pebble lies right below the spawn: within reach on arrival.
    const resources = () => (room.state as { resources?: Map<string, { def: string; present: boolean }> }).resources;
    await until('the resources', () => (resources()?.size ?? 0) > 0);
    const pebbleId = [...(resources()?.entries() ?? [])].find(([, r]) => r.def === 'resource.pebble')?.[0];
    const id = `request-${randomUUID()}`;
    room.send(USE_MESSAGE, { id, x: 7, y: 8, slot: 0 });
    room.send(USE_MESSAGE, { id, x: 7, y: 8, slot: 0 }); // sent again: recognised, not applied twice
    room.send(USE_MESSAGE, { id: 'x', x: 7, y: 8, slot: 0 }); // malformed: rejected
    await until('both results', () => results.length === 2);
    expect(results).toEqual([
      { id, outcome: 'gathered', replayed: false },
      { id, outcome: 'gathered', replayed: true },
    ]);
    await until('the new inventory', () => inventories.length === 2);
    expect(countItem(inventories[1]?.slots ?? [], 'item.stone')).toBe(1);
    // Gone for everyone until it grows back (content 0.11.1): still listed, no longer present.
    await until(
      'the pebble gone for everyone',
      () => pebbleId !== undefined && resources()?.get(pebbleId)?.present === false,
    );
    await room.leave();
  });

  it('tills, sows and waters, and shows each change of the field to everyone with its version', async () => {
    const ana = await newPlayer('Ana');
    const client = new Client(endpoint);
    const room = await client.joinOrCreate(ISLAND_ROOM, { islandId: ana.islandId, ticket: await ticketFor(ana) });
    const results: ResultMessage[] = [];
    room.onMessage(ISLAND_MESSAGE, () => undefined);
    room.onMessage(INVENTORY_MESSAGE, () => undefined);
    room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.push(m));
    interface Field {
      farmVersion?: number;
      soil?: Map<string, boolean>;
      crops?: Map<string, { def: string; stage: number; ripe: boolean }>;
    }
    const field = () => room.state as Field;
    await until('the field version', () => field().farmVersion !== undefined);
    const versions = [field().farmVersion];
    // From the spawn (8, 7), the grass above is within reach: the hoe (slot 0), the carrot seeds (slot 4),
    // the watering can (slot 1), one after the other at the tools' pace.
    for (const [i, slot] of [0, 4, 1].entries()) {
      room.send(USE_MESSAGE, { id: `request-${randomUUID()}`, x: 8, y: 6, slot });
      await until(`result ${i + 1}`, () => results.length === i + 1);
      await until(`field version ${i + 1}`, () => field().farmVersion !== versions.at(-1));
      versions.push(field().farmVersion);
      await new Promise((resolve) => setTimeout(resolve, 450));
    }
    expect(results.map((r) => r.outcome)).toEqual(['tilled', 'planted', 'watered']);
    expect(versions).toEqual([0, 1, 2, 3]);
    expect(field().soil?.get('8,6')).toBe(true);
    expect([...(field().crops?.entries() ?? [])]).toMatchObject([
      ['8,6', { def: 'crop.carrot', stage: 0, ripe: false }],
    ]);
    await room.leave();
  });

  it('shows a placed object to everyone, and its removal', async () => {
    const eli = await newPlayer('Éli');
    const characterId = (
      await db.selectFrom('characters').select('id').where('account_id', '=', eli.accountId).executeTakeFirstOrThrow()
    ).id;
    const slots = Array.from({ length: INVENTORY_SLOTS }, (_, i) =>
      i === 0 ? { item: 'item.fence', qty: 2 } : i === 1 ? { item: 'item.axe', qty: 1 } : null,
    );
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
    const client = new Client(endpoint);
    const room = await client.joinOrCreate(ISLAND_ROOM, { islandId: eli.islandId, ticket: await ticketFor(eli) });
    const results: ResultMessage[] = [];
    room.onMessage(ISLAND_MESSAGE, () => undefined);
    room.onMessage(INVENTORY_MESSAGE, () => undefined);
    room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.push(m));
    const objects = () => (room.state as { objects?: Map<string, { def: string; x: number; y: number }> }).objects;
    await until('the objects', () => objects() !== undefined);
    const before = objects()?.size ?? 0; // the workbench
    room.send(USE_MESSAGE, { id: `request-${randomUUID()}`, x: 8, y: 6, slot: 0 }); // from the spawn (8, 7)
    await until('the fence for everyone', () => (objects()?.size ?? 0) === before + 1);
    expect([...(objects()?.values() ?? [])]).toEqual(
      expect.arrayContaining([expect.objectContaining({ def: 'object.fence', x: 8, y: 6 })]),
    );
    await new Promise((resolve) => setTimeout(resolve, 450));
    room.send(USE_MESSAGE, { id: `request-${randomUUID()}`, x: 8, y: 6, slot: 1 }); // the axe takes it back
    await until('the fence gone', () => (objects()?.size ?? 0) === before);
    expect(results.map((r) => r.outcome)).toEqual(['placed', 'removed']);
    await room.leave();
  });

  it('lays what an axe knocks out on the ground for everyone, and gives it to the one who walks near (lot 4.9)', async () => {
    const ivy = await newPlayer('Ivy');
    const characterId = (
      await db.selectFrom('characters').select('id').where('account_id', '=', ivy.accountId).executeTakeFirstOrThrow()
    ).id;
    const slots = Array.from({ length: INVENTORY_SLOTS }, (_, i) => (i === 0 ? { item: 'item.axe', qty: 1 } : null));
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
    const client = new Client(endpoint);
    const room = await client.joinOrCreate(ISLAND_ROOM, { islandId: ivy.islandId, ticket: await ticketFor(ivy) });
    const inventories: InventoryMessage[] = [];
    const results: ResultMessage[] = [];
    const picked: PickedMessage[] = [];
    room.onMessage(ISLAND_MESSAGE, () => undefined);
    room.onMessage(INVENTORY_MESSAGE, (m: InventoryMessage) => inventories.push(m));
    room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.push(m));
    room.onMessage(PICKED_MESSAGE, (m: PickedMessage) => picked.push(m));
    type Drop = { item: string; qty: number; x: number; y: number; ox: number; oy: number; delay: number };
    const state = room.state as {
      players?: Map<string, { x: number; y: number }>;
      resources?: Map<string, { def: string; x: number; y: number; present: boolean; fall: number; fruit: boolean }>;
      drops?: Map<string, Drop>;
      dropsVersion?: number;
    };
    await until('the starting inventory', () => inventories.length === 1);
    await until('the resources', () => (state.resources?.size ?? 0) > 0);
    expect(state.drops?.size).toBe(0);
    // Everyone sees which trees bear their fruit (lot 4.10): the fruit trees, not the oaks.
    const views = [...(state.resources?.values() ?? [])];
    expect(views.filter((r) => r.fruit).map((r) => r.def)).toEqual(
      views.filter((r) => r.def === 'resource.tree.apple' || r.def === 'resource.tree.pear').map((r) => r.def),
    );
    expect(views.some((r) => r.fruit)).toBe(true);
    // The ground's version moves with what lies there, and only then (clients look through it only then).
    expect(state.dropsVersion).toBe(0);
    const me = () => state.players?.get(room.sessionId);
    // Up from the spawn (8, 7) to row 6, within reach of the oak at (7, 5).
    for (let seq = 1; seq <= 8; seq++) {
      room.send(MOVE_MESSAGE, { seq, dx: 0, dy: -1, run: false });
      await wait(MOVEMENT.stepMs + 10);
    }
    await until('row 6', () => (me()?.y ?? Infinity) < 7 * 16 * SUBPIXELS);
    const oakId = [...(state.resources?.entries() ?? [])].find(
      ([, r]) => r.def === 'resource.tree.oak' && r.x === 7 && r.y === 5,
    )?.[0];
    if (!oakId) throw new Error('no oak at (7, 5)');
    while (results.at(-1)?.outcome !== 'gathered') {
      if (results.length >= 10) throw new Error(`the oak stands: ${results.map((r) => r.outcome).join(', ')}`);
      const sent = results.length;
      room.send(USE_MESSAGE, { id: `request-${randomUUID()}`, x: 7, y: 5, slot: 0 });
      await until('the hit', () => results.length > sent);
      await wait(520); // the axe's pace
    }
    // Felled away from Ivy (she stands on its right): it falls left for everyone, its wood on the ground.
    await until('the oak felled', () => state.resources?.get(oakId)?.present === false);
    expect(state.resources?.get(oakId)?.fall).toBe(-1);
    await until('the wood on the ground', () => (state.drops?.size ?? 0) >= 2);
    const lying = [...(state.drops?.values() ?? [])];
    for (const drop of lying) {
      expect(drop.x).toBeLessThan(7 * 16 + 8); // on the oak's left
      expect(drop).toMatchObject({ qty: 1, delay: TREE_FALL_MS });
    }
    expect(countItem(inventories.at(-1)?.slots ?? [], 'item.log')).toBe(0);
    const felledVersion = state.dropsVersion ?? 0;
    expect(felledVersion).toBeGreaterThan(0);
    // Ivy walks left along the trunk: everything flies to her, then is in her bag and gone from the ground.
    for (let seq = 9; seq <= 16; seq++) {
      room.send(MOVE_MESSAGE, { seq, dx: -1, dy: 0, run: false });
      await wait(MOVEMENT.stepMs + 10);
    }
    await until('nothing left on the ground', () => state.drops?.size === 0, 8000);
    const picks = picked.flatMap((m) => m.picks);
    expect(new Set(picks.map((p) => p.by))).toEqual(new Set([room.sessionId]));
    expect(picks.reduce((n, p) => n + p.qty, 0)).toBe(lying.length);
    expect(state.dropsVersion).toBeGreaterThan(felledVersion);
    await until(
      'the logs in the bag',
      () =>
        countItem(inventories.at(-1)?.slots ?? [], 'item.log') === lying.filter((d) => d.item === 'item.log').length,
    );
    await room.leave();
  });

  it('opens a chest within reach, sends what it holds on every change, and shows it open', async () => {
    const lou = await newPlayer('Lou');
    const characterId = (
      await db.selectFrom('characters').select('id').where('account_id', '=', lou.accountId).executeTakeFirstOrThrow()
    ).id;
    const slots = Array.from({ length: INVENTORY_SLOTS }, (_, i) =>
      i === 0 ? { item: 'item.chest', qty: 1 } : i === 1 ? { item: 'item.fence', qty: 4 } : null,
    );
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
    const client = new Client(endpoint);
    const room = await client.joinOrCreate(ISLAND_ROOM, { islandId: lou.islandId, ticket: await ticketFor(lou) });
    const results: ResultMessage[] = [];
    const contents: ChestContentsMessage[] = [];
    room.onMessage(ISLAND_MESSAGE, () => undefined);
    room.onMessage(INVENTORY_MESSAGE, () => undefined);
    room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.push(m));
    room.onMessage(CHEST_CONTENTS_MESSAGE, (m: ChestContentsMessage) => contents.push(m));
    type Objects = Map<string, { def: string; open: boolean }>;
    const objects = () => (room.state as { objects?: Objects }).objects;
    await until('the objects', () => objects() !== undefined);
    room.send(USE_MESSAGE, { id: `request-${randomUUID()}`, x: 8, y: 6, slot: 0 }); // the chest, from the spawn
    await until('the chest', () => [...(objects()?.values() ?? [])].some((o) => o.def === 'object.chest'));
    const chest = [...(objects()?.entries() ?? [])].find(([, o]) => o.def === 'object.chest')?.[0] ?? '';
    room.send(CHEST_OPEN_MESSAGE, { chest });
    await until('its contents', () => contents.length === 1);
    expect(contents[0]?.slots).toEqual(Array.from({ length: 24 }, () => null));
    await until('the lid up for everyone', () => objects()?.get(chest)?.open === true);
    room.send(CHEST_MOVE_MESSAGE, { id: `request-${randomUUID()}`, chest, from: 1, to: INVENTORY_SLOTS, qty: 4 });
    await until('the new contents', () => contents.length === 2);
    expect(contents[1]?.slots?.[0]).toEqual({ item: 'item.fence', qty: 4 });
    room.send(CHEST_CLOSE_MESSAGE, { chest });
    await until('the lid down', () => objects()?.get(chest)?.open === false);
    expect(results.map((r) => r.outcome)).toEqual(['placed', 'moved']);
    await room.leave();
  });

  it('moves a chest in build mode for everyone to see, closing it for whoever had it open', async () => {
    const ada = await newPlayer('Ada');
    const characterId = (
      await db.selectFrom('characters').select('id').where('account_id', '=', ada.accountId).executeTakeFirstOrThrow()
    ).id;
    // The chest beyond the toolbar (slot 12): build mode places from anywhere in the bag.
    const slots = Array.from({ length: INVENTORY_SLOTS }, (_, i) => (i === 12 ? { item: 'item.chest', qty: 1 } : null));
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
    const client = new Client(endpoint);
    const room = await client.joinOrCreate(ISLAND_ROOM, { islandId: ada.islandId, ticket: await ticketFor(ada) });
    const results: ResultMessage[] = [];
    const contents: ChestContentsMessage[] = [];
    const inventories: InventoryMessage[] = [];
    room.onMessage(ISLAND_MESSAGE, () => undefined);
    room.onMessage(INVENTORY_MESSAGE, (m: InventoryMessage) => inventories.push(m));
    room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.push(m));
    room.onMessage(CHEST_CONTENTS_MESSAGE, (m: ChestContentsMessage) => contents.push(m));
    type Objects = Map<string, { def: string; x: number; y: number; open: boolean }>;
    const objects = () => (room.state as { objects?: Objects }).objects;
    await until('the objects', () => objects() !== undefined);
    room.send(BUILD_MESSAGE, { id: `request-${randomUUID()}`, kind: 'place', item: 'item.chest', x: 7, y: 6 });
    await until('the chest', () => [...(objects()?.values() ?? [])].some((o) => o.def === 'object.chest'));
    await until('the bag without it', () => inventories.some((m) => m.slots[12] === null));
    const chest = [...(objects()?.entries() ?? [])].find(([, o]) => o.def === 'object.chest')?.[0] ?? '';
    room.send(CHEST_OPEN_MESSAGE, { chest });
    await until('the lid up', () => objects()?.get(chest)?.open === true);
    await new Promise((resolve) => setTimeout(resolve, 300)); // the pace of the hands
    const move = { id: `request-${randomUUID()}`, kind: 'move', object: chest, from: { x: 7, y: 6 }, x: 6, y: 8 };
    room.send(BUILD_MESSAGE, move);
    await until('the chest moved for everyone', () => objects()?.get(chest)?.x === 6 && objects()?.get(chest)?.y === 8);
    await until('the chest closed', () => contents.at(-1)?.slots === null);
    expect(objects()?.get(chest)?.open).toBe(false);
    room.send(BUILD_MESSAGE, move); // sent again (a reconnection): recognised, nothing moves again
    await until('the answer', () => results.length === 3);
    expect(results.map((r) => [r.outcome, r.replayed])).toEqual([
      ['placed', false],
      ['moved', false],
      ['moved', true],
    ]);
    room.send(BUILD_MESSAGE, { id: 'x', kind: 'move', object: chest, x: 1, y: 1 }); // malformed: ignored
    await room.leave();
  });

  it('extends the island for its owner, shows the new shape and its things to everyone, and answers once saved', async () => {
    const eve = await newPlayer('Eve');
    const ben = await newPlayer('Ben');
    const { code } = await createInvite(db, {
      islandId: eve.islandId,
      createdBy: eve.accountId,
      role: 'member',
      permissions: ROLE_PERMISSIONS.member,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await redeemInvite(db, code, ben.accountId);
    const characterId = (
      await db.selectFrom('characters').select('id').where('account_id', '=', eve.accountId).executeTakeFirstOrThrow()
    ).id;
    const slots = Array.from({ length: INVENTORY_SLOTS }, (_, i) =>
      i === 0 ? { item: 'item.log', qty: 50 } : i === 1 ? { item: 'item.stone', qty: 50 } : null,
    );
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
    await grantSolins(db, characterId, eve.islandId, 10_000); // the extension's share in Solins (lot 6.5)
    const owner = await enter(eve);
    const member = await enter({ accountId: ben.accountId, islandId: eve.islandId });
    await owner.island;
    await member.island;
    const shapes: IslandShapeMessage[][] = [[], []];
    owner.room.onMessage(ISLAND_SHAPE_MESSAGE, (m: IslandShapeMessage) => shapes[0]?.push(m));
    member.room.onMessage(ISLAND_SHAPE_MESSAGE, (m: IslandShapeMessage) => shapes[1]?.push(m));
    const results: ResultMessage[] = [];
    const inventories: InventoryMessage[] = [];
    owner.room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.push(m));
    owner.room.onMessage(INVENTORY_MESSAGE, (m: InventoryMessage) => inventories.push(m));
    member.room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.push(m));
    const resources = () => (owner.room.state as { resources?: Map<string, unknown> }).resources?.size ?? 0;
    await until('the resources', () => resources() > 0);
    const before = resources();

    // The member may not extend; the owner may, once.
    member.room.send(EXTEND_MESSAGE, { id: `request-${randomUUID()}`, mx: 0, my: -1 });
    await until('the refusal', () => results.length === 1);
    expect(results[0]?.outcome).toBe('not-allowed');
    const id = `request-${randomUUID()}`;
    owner.room.send(EXTEND_MESSAGE, { id, mx: 0, my: -1 });
    await until('the answer', () => results.length === 2);
    expect(results[1]).toEqual({ id, outcome: 'extended', replayed: false });
    await until('the new shape for both', () => shapes.every((list) => list.length === 1));
    expect(Object.keys(shapes[1]?.[0]?.modules ?? {}).sort()).toEqual(['0,-1', '0,0']);
    await until('the new inventory', () => countItem(inventories.at(-1)?.slots ?? [], 'item.log') < 50);
    await until('the things of the module', () => resources() > before);
    // Answered once saved: the registry holds it already.
    const registered = await db
      .selectFrom('island_modules')
      .selectAll()
      .where('island_id', '=', eve.islandId)
      .execute();
    expect(registered.map((r) => [r.mx, r.my, r.request_id])).toEqual([[0, -1, id]]);
    await owner.room.leave();
    await member.room.leave();
  });

  it('admits an invited member with their role, applies a new role at once, and sends a removed one away', async () => {
    const ana = await newPlayer('Ana');
    const ben = await newPlayer('Ben');
    const { code } = await createInvite(db, {
      islandId: ana.islandId,
      createdBy: ana.accountId,
      role: 'member',
      permissions: ROLE_PERMISSIONS.member,
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(await redeemInvite(db, code, ben.accountId)).toEqual({ islandId: ana.islandId, role: 'member' });
    const client = new Client(endpoint);
    const ticket = (await issueConnectionTicket(db, { accountId: ben.accountId, islandId: ana.islandId })).token;
    const room = await client.joinOrCreate(ISLAND_ROOM, { islandId: ana.islandId, ticket });
    const roles: RoleMessage[] = [];
    const results: ResultMessage[] = [];
    let left: number | undefined;
    room.onMessage(ISLAND_MESSAGE, () => undefined);
    room.onMessage(INVENTORY_MESSAGE, () => undefined);
    room.onMessage(ROLE_MESSAGE, (m: RoleMessage) => roles.push(m));
    room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.push(m));
    room.onLeave((code: number) => (left = code));
    await until('the role', () => roles.length === 1);
    expect(roles[0]).toEqual({ role: 'member', permissions: ROLE_PERMISSIONS.member });
    await setMemberRole(db, {
      islandId: ana.islandId,
      accountId: ben.accountId,
      role: 'visitor',
      permissions: ROLE_PERMISSIONS.visitor,
      actor: ana.accountId,
    });
    await until('the new role', () => roles.length === 2);
    expect(roles[1]).toEqual({ role: 'visitor', permissions: 0 });
    room.send(USE_MESSAGE, { id: `request-${randomUUID()}`, x: 7, y: 8, slot: 0 }); // the pebble
    await until('the refusal', () => results.length === 1);
    expect(results[0]?.outcome).toBe('not-allowed');
    // The owner is there to see the member go.
    const owner = await enter(ana);
    await owner.island;
    const present = () => (owner.room.state as { players?: Map<string, unknown> }).players?.size ?? 0;
    await until('both present', () => present() === 2);
    const token = room.reconnectionToken;
    await removeMember(db, ana.islandId, ben.accountId, ana.accountId);
    await until('sent away', () => left !== undefined);
    expect(left).toBe(GAME_CODES.accessRevoked);
    // Gone for good, at once: no place kept for a return (no lingering character, no way back to the seat).
    await until('the member gone from the island', () => present() === 1, 1000);
    await expect(new Client(endpoint).reconnect(token)).rejects.toBeDefined();
    await owner.room.leave();
  });

  it('takes one permission from a present member at once, leaving the others, and gives it back (lot 4.7)', async () => {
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
    const client = new Client(endpoint);
    const ticket = (await issueConnectionTicket(db, { accountId: ben.accountId, islandId: ana.islandId })).token;
    const room = await client.joinOrCreate(ISLAND_ROOM, { islandId: ana.islandId, ticket });
    const roles: RoleMessage[] = [];
    const results: ResultMessage[] = [];
    room.onMessage(ISLAND_MESSAGE, () => undefined);
    room.onMessage(INVENTORY_MESSAGE, () => undefined);
    room.onMessage(ROLE_MESSAGE, (m: RoleMessage) => roles.push(m));
    room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.push(m));
    type Objects = Map<string, { def: string }>;
    const objects = () => (room.state as { objects?: Objects }).objects;
    await until('the role and the objects', () => roles.length === 1 && objects() !== undefined);
    const bench = [...(objects()?.entries() ?? [])].find(([, o]) => o.def === 'station.workbench')?.[0] ?? '';
    const answer = async (what: string, send: () => void): Promise<ResultMessage | undefined> => {
      const before = results.length;
      send();
      await until(what, () => results.length === before + 1);
      return results.at(-1);
    };
    const takeBench = () => room.send(BUILD_MESSAGE, { id: `request-${randomUUID()}`, kind: 'take', object: bench });
    // Building withdrawn, the rest kept: told at once, refused at once, harvesting still allowed.
    const change = { islandId: ana.islandId, accountId: ben.accountId, role: 'member', actor: ana.accountId } as const;
    await setMemberRole(db, { ...change, permissions: PERMISSIONS.harvest | PERMISSIONS.chests });
    await until('the new permissions', () => roles.length === 2);
    expect(roles[1]).toEqual({ role: 'member', permissions: PERMISSIONS.harvest | PERMISSIONS.chests });
    expect((await answer('the refused build', takeBench))?.outcome).toBe('not-allowed');
    const pebble = () => room.send(USE_MESSAGE, { id: `request-${randomUUID()}`, x: 7, y: 8, slot: 0 });
    expect((await answer('the pebble', pebble))?.outcome).toBe('gathered');
    // Given back: the same gesture goes through to the rules (a station is never taken back into a bag).
    await setMemberRole(db, { ...change, permissions: ROLE_PERMISSIONS.member });
    await until('the permission back', () => roles.length === 3);
    await new Promise((resolve) => setTimeout(resolve, 300)); // the pace of the hands
    expect((await answer('the build allowed', takeBench))?.outcome).not.toBe('not-allowed');
    await room.leave();
  });

  it('refuses bad, replayed and foreign tickets without loading the island', async () => {
    const owner = await newPlayer('Ana');
    const stranger = await newPlayer('Max');
    const rooms = await game.roomCount();
    const codeOf = (attempt: Promise<unknown>) =>
      attempt.then(
        () => 0,
        (e: { code?: number }) => e.code ?? -1,
      );
    expect(await codeOf(enter(owner, 'A'.repeat(43)))).toBe(GAME_CODES.ticketRefused);
    expect(
      await codeOf(enter(owner, await ticketFor({ accountId: stranger.accountId, islandId: owner.islandId }))),
    ).toBe(GAME_CODES.ticketRefused); // a valid ticket for an island that is not theirs
    const ticket = await ticketFor(owner);
    const { room } = await enter(owner, ticket);
    await room.leave();
    expect(await codeOf(enter(owner, ticket))).toBe(GAME_CODES.ticketRefused); // replayed
    expect(await game.roomCount()).toBeLessThanOrEqual(rooms + 1); // only the owner's own entry loaded a room
  });

  it('refuses the same character a second time (another tab)', async () => {
    const sam = await newPlayer('Sam');
    const { room } = await enter(sam);
    const second = await enter(sam).then(
      () => 0,
      (e: { code?: number }) => e.code ?? -1,
    );
    expect(second).toBe(GAME_CODES.alreadyHere);
    await room.leave();
  });

  it('keeps the place of a dropped player who reconnects in time', async () => {
    const gus = await newPlayer('Gus');
    const client = new Client(endpoint);
    const room = await client.joinOrCreate(ISLAND_ROOM, { islandId: gus.islandId, ticket: await ticketFor(gus) });
    await until('the state', () => (room.state as { players?: Players }).players?.get(room.sessionId) !== undefined);
    const token = room.reconnectionToken;
    (room.connection as unknown as { close(code?: number): void }).close(); // network drop, no consent
    await wait(300);
    const back = await client.reconnect(token);
    expect(back.sessionId).toBe(room.sessionId);
    await until('the state', () => (back.state as { players?: Players }).players?.get(back.sessionId)?.name === 'Gus');
    await back.leave();
  });

  it('saves and unloads an empty island after the grace period, releasing its lease', async () => {
    const lea = await newPlayer('Léa');
    const { room } = await enter(lea);
    expect(await leaseExpired(lea.islandId)).toBe(false);
    await room.leave();
    await until('the unload', () => leaseExpired(lea.islandId), 3000);
    const active = metrics.roomsActive.value;
    expect(active).toBe(await game.roomCount()); // the gauge follows the rooms really loaded
    // A returning player wakes it again with a new ticket.
    const again = await enter(lea);
    expect((await again.island).modules['0,0']).toBeDefined();
    await again.room.leave();
  });
  it('shuts down cleanly with a player in their reconnection window', async () => {
    // Last: Colyseus' matchmaker is shared by the process, and this shuts it down. A server of its own,
    // closed with its database while a dropped player still holds a seat: their departure arrives after
    // the shutdown and must not crash the process (unhandled rejection).
    const own = createDatabase(DATABASE_URL ?? '', schemaName);
    const server = await startGameServer('127.0.0.1', 0, {
      db: own,
      content,
      holderId: `test-${randomUUID()}`,
      metrics: createIslandRoomMetrics(new MetricsRegistry()),
      timings: { checkpointMs: 200, leaseTtlMs: 3000, graceMs: 400, reconnectSeconds: 30 },
      log: () => undefined,
    });
    const zoe = await newPlayer('Zoé');
    const client = new Client(`http://127.0.0.1:${server.port}`);
    const room = await client.joinOrCreate(ISLAND_ROOM, { islandId: zoe.islandId, ticket: await ticketFor(zoe) });
    room.reconnection.maxRetries = 0; // the SDK would reconnect on its own: this player is gone for good
    room.connection.close(); // dropped, not left: the server keeps the seat for reconnection
    await server.close(); // the drop reaches the server while it shuts down
    await own.destroy();
    await wait(500); // the late departure runs now, against a closed database
  });
});
