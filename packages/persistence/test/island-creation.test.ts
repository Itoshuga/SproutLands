// One island per account, whatever the client does: repeated, concurrent or failing creations.
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountUnavailableError, createIsland, type Db, findPlayer } from '../src/index.ts';
import { DATABASE_URL, freshSchema, VERSIONS } from './helpers.ts';

describe.skipIf(!DATABASE_URL)('unique island creation on PostgreSQL', () => {
  let db: Db;
  let drop: () => Promise<void>;
  const newAccount = async (status = 'active'): Promise<string> => {
    const id = randomUUID();
    await db.insertInto('accounts').values({ id, status, deleted_at: null }).execute();
    return id;
  };
  const input = (accountId: string, islandName = 'Île des Pins') => ({
    accountId,
    characterName: 'Zoé',
    islandName,
    document: { schemaVersion: 1 },
    versions: VERSIONS,
  });
  const count = async (table: 'characters' | 'islands', column: 'account_id' | 'owner_account_id', id: string) => {
    const { rows } = await sql<{
      n: string;
    }>`SELECT count(*) AS n FROM ${sql.table(table)} WHERE ${sql.ref(column)} = ${id}`.execute(db);
    return Number(rows[0]?.n);
  };

  beforeAll(async () => {
    ({ db, drop } = await freshSchema());
  });
  afterAll(async () => {
    await drop();
  });

  it('creates the character and the island once, then returns them on every later request', async () => {
    const account = await newAccount();
    expect(await findPlayer(db, account)).toBeNull();
    const first = await createIsland(db, input(account));
    expect(first).toMatchObject({ created: true, characterName: 'Zoé', islandName: 'Île des Pins' });
    const again = await createIsland(db, input(account, 'Autre nom'));
    expect(again).toEqual({ ...first, created: false }); // the existing island, not a second one
    expect(await findPlayer(db, account)).toEqual({
      characterId: first.characterId,
      characterName: 'Zoé',
      islandId: first.islandId,
      islandName: 'Île des Pins',
    });
    const audit = await db.selectFrom('audit_log').select('action').where('island_id', '=', first.islandId).execute();
    expect(audit.map((a) => a.action)).toEqual(['island_created']);
  });

  it('creates exactly one island under ten simultaneous requests (double click, retries, tabs)', async () => {
    const account = await newAccount();
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => createIsland(db, input(account, `Île ${i}`))),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.islandId)).size).toBe(1);
    expect(await count('characters', 'account_id', account)).toBe(1);
    expect(await count('islands', 'owner_account_id', account)).toBe(1);
  });

  it('writes nothing when any part fails (atomicity)', async () => {
    const account = await newAccount();
    await expect(createIsland(db, input(account, 'x'.repeat(40)))).rejects.toThrow(); // database length check
    expect(await count('characters', 'account_id', account)).toBe(0);
    expect(await findPlayer(db, account)).toBeNull();
    expect((await createIsland(db, input(account))).created).toBe(true); // and a valid retry succeeds
  });

  it('refuses suspended and unknown accounts', async () => {
    await expect(createIsland(db, input(await newAccount('suspended')))).rejects.toBeInstanceOf(
      AccountUnavailableError,
    );
    await expect(createIsland(db, input(randomUUID()))).rejects.toBeInstanceOf(AccountUnavailableError);
  });
});
