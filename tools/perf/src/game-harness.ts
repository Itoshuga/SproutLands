// The real game server under load, for `pnpm perf` (lot 2.6): a throwaway PostgreSQL schema holding islands
// of the largest planned size (H-09, schema v1), each with its owner and seven visiting characters, and the
// game server in its own child process (game-host.ts). Tickets are issued straight from the database: the
// HTTP API and the sign-in are not what is measured here.
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { extensionCostOf, loadContent, placementCatalog } from '@cozy/content';
import { createDatabase, createIsland, type Db, issueConnectionTicket, migrateToLatest } from '@cozy/persistence';
import {
  CHARACTER_DOCUMENT_VERSION,
  createIslandDocument,
  INVENTORY_SLOTS,
  ISLAND_SCHEMA_VERSION,
  type IslandDocument,
  type Slot,
  validateIslandDocument,
} from '@cozy/shared';
import { sql } from 'kysely';
import type { HostReply, HostRequest, HostStats } from './game-host-protocol.ts';
import { maxIslandV1, PERF_PLACEABLES, withFreeSlot } from './max-island.ts';

export interface PerfAccount {
  readonly accountId: string;
  readonly characterId: string;
  readonly characterName: string;
}

export interface PerfIsland {
  readonly islandId: string;
  readonly islandName: string;
  readonly document: IslandDocument;
  readonly owner: PerfAccount;
  readonly visitors: readonly PerfAccount[];
}

export interface Harness {
  readonly db: Db;
  /** Port of the game server (the endpoint of the Colyseus clients). */
  readonly port: number;
  readonly islands: readonly PerfIsland[];
  /** The island one module short of the largest, when asked for (lot 4.3). */
  readonly growable: PerfIsland | undefined;
  ticket(accountId: string, islandId: string): Promise<string>;
  stats(): Promise<HostStats>;
  /** Leases still valid (an unloaded island holds none). */
  liveLeases(): Promise<number>;
  close(): Promise<void>;
}

export async function startHarness(options: {
  readonly islands: number;
  readonly visitorsPerIsland: number;
  /** Grace period of an empty room before it unloads. */
  readonly graceMs: number;
  /** Parts of the largest island left out, to tell their cost (profile-client.ts, lot 3.9). */
  readonly without?: readonly ('crops' | 'objects' | 'drops')[];
  /** Also an island one module short of the largest, its owner able to pay for that module (lot 4.3). */
  readonly growable?: boolean;
}): Promise<Harness> {
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL is required (see .env.example)');
  const schema = `perf_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const admin = createDatabase(url);
  await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
  const db = createDatabase(url, schema);
  const content = loadContent();
  const catalog = placementCatalog(content);
  const defs = [...content.resources.keys()];
  const start = content.modules.get('module.start');
  if (!start) throw new Error('content lacks module.start');
  const versions = { schemaVersion: ISLAND_SCHEMA_VERSION, contentVersion: content.contentVersion } as const;

  const account = async (name: string, document: IslandDocument): Promise<PerfAccount & { islandId: string }> => {
    const accountId = randomUUID();
    await db.insertInto('accounts').values({ id: accountId, status: 'active', deleted_at: null }).execute();
    const created = await createIsland(db, {
      accountId,
      characterName: name,
      islandName: `Île ${name}`,
      document,
      versions,
    });
    return { accountId, characterId: created.characterId, characterName: name, islandId: created.islandId };
  };
  const setBag = async (characterId: string, slots: readonly Slot[]): Promise<void> => {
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
  // The bags of those on the measured islands are full (of wheat, which never lies on the ground): 400 things
  // stay on an island's ground only when nobody has room left to take them (lot 4.9). The probes then
  // measure the ground as it lies, the same from one run to the next, and not a pickup spree that empties
  // it as the bots walk (a passing burst, which would also count its messages in the bandwidth).
  const wheat = content.items.get('item.wheat');
  if (!wheat) throw new Error('content lacks item.wheat');
  const fullBag: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: wheat.id, qty: wheat.stackSize }));

  let child: ReturnType<typeof fork> | undefined;
  try {
    await migrateToLatest(db, schema);
    const islands: PerfIsland[] = [];
    for (let i = 0; i < options.islands; i++) {
      const full = maxIslandV1(catalog, defs, i + 1, [...content.crops.keys()], PERF_PLACEABLES);
      const without = new Set(options.without ?? []);
      const document = {
        ...full,
        ...(without.has('crops') ? { crops: [], soil: [] } : {}),
        ...(without.has('objects') ? { objects: [] } : {}),
        ...(without.has('drops') ? { drops: [] } : {}),
        contentVersion: content.contentVersion,
      };
      const owner = await account(`Hôte ${i + 1}`, document);
      await setBag(owner.characterId, fullBag);
      const visitors: PerfAccount[] = [];
      for (let v = 0; v < options.visitorsPerIsland; v++) {
        const visitor = await account(
          `Bot ${i + 1}-${v + 1}`,
          createIslandDocument(start, content.contentVersion, randomUUID),
        );
        await setBag(visitor.characterId, fullBag);
        visitors.push(visitor);
      }
      islands.push({ islandId: owner.islandId, islandName: `Île Hôte ${i + 1}`, document, owner, visitors });
    }
    let growable: PerfIsland | undefined;
    if (options.growable) {
      const full = maxIslandV1(catalog, defs, 99, [...content.crops.keys()], PERF_PLACEABLES);
      // The free place: (2, 1), diagonally next to the start module (3, 0, on the east edge by the dock). Part
      // of it is in view from the arrival, and it is the heaviest case: eight neighbours join it.
      const document = { ...withFreeSlot(full, catalog, 2, 1), contentVersion: content.contentVersion };
      const problems = validateIslandDocument(document, catalog);
      if (problems.length > 0) throw new Error(`growable island: ${problems.slice(0, 3).join('; ')}`);
      const owner = await account('Bâtisseuse', document);
      // Its owner holds the price of the next module, in stacks.
      const slots: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => null);
      let at = 0;
      for (const stack of extensionCostOf(content, Object.keys(document.modules).length)) {
        const size = content.items.get(stack.item)?.stackSize ?? 1;
        for (let left = stack.qty; left > 0; left -= size)
          slots[at++] = { item: stack.item, qty: Math.min(size, left) };
      }
      await setBag(owner.characterId, slots);
      growable = { islandId: owner.islandId, islandName: 'Île Bâtisseuse', document, owner, visitors: [] };
    }

    child = fork(fileURLToPath(new URL('./game-host.ts', import.meta.url)), {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      execArgv: ['--expose-gc'], // memory read after a full collection
    });
    const host = child;
    const exited = new Promise<never>((_, reject) =>
      host.on('exit', (code) => reject(new Error(`game host exited with ${code}`))),
    );
    exited.catch(() => undefined);
    const ask = (request: HostRequest, expected: HostReply['type']): Promise<HostReply> =>
      Promise.race([
        new Promise<HostReply>((resolve, reject) => {
          const listener = (message: HostReply): void => {
            if (message.type !== expected && message.type !== 'error') return;
            host.off('message', listener);
            if (message.type === 'error') reject(new Error(`game host: ${message.message}`));
            else resolve(message);
          };
          host.on('message', listener);
          host.send(request);
        }),
        exited,
      ]);
    const started = await ask({ type: 'start', databaseUrl: url, schema, graceMs: options.graceMs }, 'started');
    if (started.type !== 'started') throw new Error('game host did not start');

    return {
      db,
      port: started.port,
      islands,
      growable,
      ticket: async (accountId, islandId) => (await issueConnectionTicket(db, { accountId, islandId })).token,
      async stats() {
        const reply = await ask({ type: 'stats' }, 'stats');
        if (reply.type !== 'stats') throw new Error('game host: no stats');
        return reply.stats;
      },
      async liveLeases() {
        const { rows } = await sql<{
          n: string;
        }>`SELECT count(*) AS n FROM island_leases WHERE expires_at > now()`.execute(db);
        return Number(rows[0]?.n ?? 0);
      },
      async close() {
        await ask({ type: 'close' }, 'closed').catch(() => undefined);
        host.kill();
        await db.destroy();
        await sql`DROP SCHEMA IF EXISTS ${sql.id(schema)} CASCADE`.execute(admin);
        await admin.destroy();
      },
    };
  } catch (error) {
    child?.kill();
    await db.destroy();
    await sql`DROP SCHEMA IF EXISTS ${sql.id(schema)} CASCADE`.execute(admin);
    await admin.destroy();
    throw error;
  }
}
