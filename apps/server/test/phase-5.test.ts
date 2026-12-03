// Validation of phase 5 (lot 5.9), with the real game server in a process of its own, the real Colyseus SDK
// and PostgreSQL: eight players on one island wear looks and titles at once, the server refusing what is not
// earned, and every player sees every other's as the server accepted it; a letter's reward claimed many
// times at once is given once; the looks are saved with each character.
import { randomUUID } from 'node:crypto';
import { Client, type Room } from '@colyseus/sdk';
import { loadContent } from '@cozy/content';
import {
  createDatabase,
  createInvite,
  createIsland,
  type Db,
  issueConnectionTicket,
  loadInventory,
  migrateToLatest,
  redeemInvite,
} from '@cozy/persistence';
import {
  CHARACTER_DOCUMENT_VERSION,
  CLAIM_MESSAGE,
  createIslandDocument,
  encodeLook,
  INVENTORY_MESSAGE,
  INVENTORY_SLOTS,
  type InventoryMessage,
  ISLAND_ROOM,
  ISLAND_SCHEMA_VERSION,
  type Look,
  LOOK_MESSAGE,
  migrateCharacterDocument,
  type Progress,
  ROLE_PERMISSIONS,
  type Slot,
  TITLE_MESSAGE,
  totals,
} from '@cozy/shared';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RoomTimings } from '../src/game/game-server.ts';
import { Hosts } from './support/hosts.ts';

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
const TIMINGS: RoomTimings = { checkpointMs: 200, leaseTtlMs: 1500, graceMs: 400, reconnectSeconds: 1 };

interface Player {
  readonly accountId: string;
  readonly characterId: string;
  readonly islandId: string;
}

interface Seat {
  readonly room: Room;
  slots(): readonly Slot[];
  progress(): Progress | undefined;
  /** What this player sees of every seat: its look and title, as the shared state says. */
  seen(): Map<string, { look: string; title: string }>;
}

describe.skipIf(!DATABASE_URL)('validation of phase 5, with a game server process', { timeout: 90_000 }, () => {
  let db: Db;
  let admin: Db;
  let hosts: Hosts;

  async function newPlayer(name: string): Promise<Player> {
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

  const giveProgress = async (player: Player, progress: Progress): Promise<void> => {
    const slots: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => null);
    await db
      .updateTable('character_state')
      .set({ inventory: JSON.stringify({ v: CHARACTER_DOCUMENT_VERSION, slots, recent: [], progress }) })
      .where('character_id', '=', player.characterId)
      .execute();
  };

  async function enter(endpoint: string, player: Player): Promise<Seat> {
    const ticket = await issueConnectionTicket(db, { accountId: player.accountId, islandId: player.islandId });
    const room = await new Client(endpoint).joinOrCreate(ISLAND_ROOM, {
      islandId: player.islandId,
      ticket: ticket.token,
    });
    let slots: readonly Slot[] = [];
    let progress: Progress | undefined;
    room.onMessage(INVENTORY_MESSAGE, (m: InventoryMessage) => {
      slots = m.slots;
      progress = m.progress;
    });
    room.onMessage('*', () => undefined);
    await until('the inventory', () => slots.length > 0);
    const players = () => (room.state as { players?: Map<string, { look: string; title: string }> }).players;
    return {
      room,
      slots: () => slots,
      progress: () => progress,
      seen: () => new Map([...(players() ?? [])].map(([id, p]) => [id, { look: p.look, title: p.title }])),
    };
  }

  beforeAll(async () => {
    const schema = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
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

  it('shows eight players each other’s earned looks and titles, refuses the rest, and rewards a letter once', async () => {
    const owner = await newPlayer('Rose');
    const players: Player[] = [owner];
    for (let i = 1; i < 8; i++) players.push(await invite(owner, await newPlayer(`Voisin ${i}`)));
    // Even seats have reached farming level 5 (peach fur, the first achievement); odd seats nothing.
    const farmer = content.skills.get('skill.farming')?.levels[4] ?? 0;
    for (const [i, p] of players.entries())
      await giveProgress(p, {
        xp: i % 2 === 0 ? { 'skill.farming': farmer } : {},
        found: [],
        // The owner's first wood letter is ready: its tree is felled.
        ...(i === 0 ? { quests: { done: [], counts: { 'quest.wood.fell': 1 } } } : {}),
      });
    const host = await hosts.start('host-neighbours');
    const seats = await Promise.all(players.map((p) => enter(host.endpoint, p)));

    // All at once: each asks for the peach fur and a collar of its own, and the first achievement's title.
    const collars: Look['collar'][] = ['red', 'purple'];
    const asked = seats.map((_, i): Look => ({ fur: 'peach', collar: collars[i % 2] ?? 'red', hat: 'none' }));
    seats.forEach((seat, i) => {
      seat.room.send(LOOK_MESSAGE, asked[i]);
      seat.room.send(TITLE_MESSAGE, { title: 'achievement.green-thumb' });
    });
    // The owner claims its letter's reward eight times at once, the same request sent again among them.
    const claim = { id: `claim-${randomUUID()}`, quest: 'quest.wood.fell' };
    for (let n = 0; n < 8; n++)
      seats[0]?.room.send(CLAIM_MESSAGE, n % 2 === 0 ? claim : { id: `claim-${randomUUID()}`, quest: claim.quest });

    // What each seat should wear: the earned look and title for even seats; nothing for odd ones.
    const expected = seats.map((seat, i) => ({
      seat: seat.room.sessionId,
      look: i % 2 === 0 ? encodeLook(asked[i]!) : '',
      title: i % 2 === 0 ? 'achievement.green-thumb' : '',
    }));
    for (const viewer of seats)
      await until('every look and title seen by every player', () =>
        expected.every((e) => {
          const seen = viewer.seen().get(e.seat);
          return seen?.look === e.look && seen.title === e.title;
        }),
      );
    // The planks of the letter, once.
    await until('the letter rewarded', () => seats[0]?.progress()?.quests?.done.includes('quest.wood.fell'));
    await wait(500);
    expect(totals(seats[0]?.slots() ?? []).get('item.plank')).toBe(4);

    // Saved with each character: the even seats keep their look.
    await Promise.all(seats.map((s) => s.room.leave()));
    await until('every look saved', async () => {
      const docs = await Promise.all(
        players.map(
          async (p) => migrateCharacterDocument(await loadInventory(db, p.characterId), [], () => 99).document,
        ),
      );
      return docs.every((d, i) => (i % 2 === 0 ? d.progress.look?.fur === 'peach' : d.progress.look === undefined));
    });
  });
});
