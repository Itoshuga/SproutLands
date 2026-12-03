// Selling at the merchant's crate with eight players at once (lot 6.3), with the real game server in a process
// of its own, the real Colyseus SDK and PostgreSQL: every player sells from their own bag, each sale sent
// several times at once; each is paid exactly once, the items and Solins saved together, the register
// balanced and equal to the balances.
import { randomUUID } from 'node:crypto';
import { Client, type Room } from '@colyseus/sdk';
import { loadContent } from '@cozy/content';
import {
  createDatabase,
  auditLedger,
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
  createIslandDocument,
  INVENTORY_MESSAGE,
  INVENTORY_SLOTS,
  type InventoryMessage,
  ISLAND_ROOM,
  ISLAND_SCHEMA_VERSION,
  migrateCharacterDocument,
  type Progress,
  ROLE_PERMISSIONS,
  type Slot,
  RESULT_MESSAGE,
  type ResultMessage,
  SELL_MESSAGE,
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
  solins(): number;
  results(): ResultMessage[];
}

describe.skipIf(!DATABASE_URL)(
  'selling at the crate with eight players, with a game server process',
  { timeout: 90_000 },
  () => {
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

    const giveSlots = async (player: Player, ...stacks: Slot[]): Promise<void> => {
      const slots: Slot[] = Array.from({ length: INVENTORY_SLOTS }, (_, i) => stacks[i] ?? null);
      const progress: Progress = { xp: {}, found: [] };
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
      let solins = 0;
      const results: ResultMessage[] = [];
      room.onMessage(INVENTORY_MESSAGE, (m: InventoryMessage) => {
        slots = m.slots;
        solins = m.solins;
      });
      room.onMessage(RESULT_MESSAGE, (m: ResultMessage) => results.push(m));
      room.onMessage('*', () => undefined);
      await until('the inventory', () => slots.length > 0);
      return { room, slots: () => slots, solins: () => solins, results: () => results };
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

    it('pays each of eight players once for each sale, however often it is sent, all saved and balanced', async () => {
      const owner = await newPlayer('Rose');
      const players: Player[] = [owner];
      for (let i = 1; i < 8; i++) players.push(await invite(owner, await newPlayer(`Voisin ${i}`)));
      for (const p of players) await giveSlots(p, { item: 'item.wheat', qty: 10 });
      const stored = await db
        .selectFrom('island_state')
        .select('document')
        .where('island_id', '=', owner.islandId)
        .executeTakeFirstOrThrow();
      const crate = (stored.document as { objects: { id: string; def: string }[] }).objects.find(
        (o) => o.def === 'station.crate',
      );
      if (!crate) throw new Error('the island has no crate');
      const price = content.sellPrice.get('item.wheat') ?? 0;
      expect(price).toBeGreaterThan(0);

      const host = await hosts.start('host-merchant');
      const seats = await Promise.all(players.map((p) => enter(host.endpoint, p)));
      // All at once: each sells 3 wheat with one request sent three times, then 2 more with another.
      const sales = seats.map(() => [
        { id: `sell-${randomUUID()}`, crate: crate.id, item: 'item.wheat', qty: 3 },
        { id: `sell-${randomUUID()}`, crate: crate.id, item: 'item.wheat', qty: 2 },
      ]);
      seats.forEach((seat, i) => {
        const [first, second] = sales[i]!;
        for (let n = 0; n < 3; n++) seat.room.send(SELL_MESSAGE, first);
        seat.room.send(SELL_MESSAGE, second);
      });
      for (const seat of seats) await until('every sale answered', () => seat.solins() === 5 * price);
      await wait(400);
      for (const seat of seats) {
        expect(seat.solins()).toBe(5 * price);
        expect(totals(seat.slots()).get('item.wheat')).toBe(5);
        expect(seat.results().filter((r) => r.outcome === 'sold' && !r.replayed)).toHaveLength(2);
      }

      // Saved with each character, the register balanced and equal to the balances.
      await Promise.all(seats.map((s) => s.room.leave()));
      await until('every balance saved', async () => {
        const docs = await Promise.all(
          players.map(
            async (p) => migrateCharacterDocument(await loadInventory(db, p.characterId), [], () => 99).document,
          ),
        );
        return docs.every((d) => d.solins === 5 * price && totals(d.slots).get('item.wheat') === 5);
      });
      expect(await auditLedger(db)).toEqual([]);
      const entries = await sql<{ n: number }>`SELECT count(*)::int AS n FROM ledger_entries`.execute(db);
      expect(entries.rows[0]?.n).toBe(16);
    });
  },
);
