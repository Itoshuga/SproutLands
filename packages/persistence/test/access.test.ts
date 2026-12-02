import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createInvite,
  createPlayer,
  type Db,
  findMembership,
  listenAccessChanges,
  listInvites,
  listMembers,
  listVisitableIslands,
  redeemInvite,
  removeMember,
  revokeInvite,
  setMemberRole,
} from '../src/index.ts';
import { DATABASE_URL, freshSchema, VERSIONS, wait } from './helpers.ts';

describe.skipIf(!DATABASE_URL)('island access on PostgreSQL', () => {
  let db: Db;
  let drop: () => Promise<void>;
  let schema: string;
  const newPlayer = (name: string) =>
    createPlayer(db, { displayName: name, islandName: `Île de ${name}`, document: {}, versions: VERSIONS });
  const inAWeek = () => new Date(Date.now() + 7 * 86_400_000);

  beforeAll(async () => {
    ({ db, drop, schema } = await freshSchema());
  });
  afterAll(async () => {
    await drop();
  });

  it('makes the owner the first member of their island, with every permission', async () => {
    const ana = await newPlayer('Ana');
    expect(await findMembership(db, ana.islandId, ana.accountId)).toEqual({ role: 'owner', permissions: 31 });
    expect(await listVisitableIslands(db, ana.accountId)).toEqual([
      { islandId: ana.islandId, role: 'owner', permissions: 31, islandName: 'Île de Ana', ownerName: 'Ana' },
    ]);
  });

  it('joins with a code kept only as a hash, once per member, however it is typed', async () => {
    const ana = await newPlayer('Ana');
    const ben = await newPlayer('Ben');
    const { code } = await createInvite(db, {
      islandId: ana.islandId,
      createdBy: ana.accountId,
      role: 'member',
      permissions: 7,
      expiresAt: inAWeek(),
    });
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);
    const stored = await db
      .selectFrom('island_invites')
      .select('code_hash')
      .where('island_id', '=', ana.islandId)
      .execute();
    expect(stored.map((r) => r.code_hash.toString('utf8'))).not.toContain(code);
    const typed = `${code.slice(0, 5).toLowerCase()}-${code.slice(5)}`;
    expect(await redeemInvite(db, typed, ben.accountId)).toEqual({ islandId: ana.islandId, role: 'member' });
    expect(await redeemInvite(db, code, ben.accountId)).toEqual({ failure: 'already-member' });
    expect(await redeemInvite(db, code, ana.accountId)).toEqual({ failure: 'already-member' }); // the owner
    expect(await redeemInvite(db, 'NOPE234567', ben.accountId)).toEqual({ failure: 'unknown' });
    expect((await listMembers(db, ana.islandId)).map((m) => [m.characterName, m.role])).toEqual([
      ['Ana', 'owner'],
      ['Ben', 'member'],
    ]);
    expect((await listVisitableIslands(db, ben.accountId)).map((i) => [i.islandName, i.role])).toEqual([
      ['Île de Ben', 'owner'],
      ['Île de Ana', 'member'],
    ]);
  });

  it('refuses a revoked, expired or used-up code, and lists only the codes still usable', async () => {
    const ana = await newPlayer('Ana');
    const [cyd, dee] = [await newPlayer('Cyd'), await newPlayer('Dee')];
    const invite = (expiresAt: Date, maxUses?: number) =>
      createInvite(db, {
        islandId: ana.islandId,
        createdBy: ana.accountId,
        role: 'visitor',
        permissions: 0,
        expiresAt,
        ...(maxUses ? { maxUses } : {}),
      });
    const revoked = await invite(inAWeek());
    expect(await revokeInvite(db, ana.islandId, revoked.id, ana.accountId)).toBe(true);
    expect(await revokeInvite(db, ana.islandId, revoked.id, ana.accountId)).toBe(false);
    expect(await redeemInvite(db, revoked.code, cyd.accountId)).toEqual({ failure: 'revoked' });
    const expired = await invite(new Date(Date.now() - 1000));
    expect(await redeemInvite(db, expired.code, cyd.accountId)).toEqual({ failure: 'expired' });
    const once = await invite(inAWeek(), 1);
    expect(await redeemInvite(db, once.code, cyd.accountId)).toEqual({ islandId: ana.islandId, role: 'visitor' });
    expect(await redeemInvite(db, once.code, dee.accountId)).toEqual({ failure: 'used-up' });
    const open = await invite(inAWeek());
    expect((await listInvites(db, ana.islandId)).map((i) => i.id)).toEqual([open.id]);
  });

  it('changes roles and removes members, never the owner, and tells the rooms at once', async () => {
    const ana = await newPlayer('Ana');
    const eve = await newPlayer('Eve');
    const { code } = await createInvite(db, {
      islandId: ana.islandId,
      createdBy: ana.accountId,
      role: 'member',
      permissions: 7,
      expiresAt: inAWeek(),
    });
    await redeemInvite(db, code, eve.accountId);
    const heard: string[] = [];
    const url = new URL(DATABASE_URL ?? '');
    url.searchParams.set('options', `-c search_path=${schema}`);
    const stop = await listenAccessChanges(url.toString(), (islandId) => heard.push(islandId));
    try {
      expect(
        await setMemberRole(db, {
          islandId: ana.islandId,
          accountId: eve.accountId,
          role: 'visitor',
          permissions: 0,
          actor: ana.accountId,
        }),
      ).toBe(true);
      expect(await findMembership(db, ana.islandId, eve.accountId)).toEqual({ role: 'visitor', permissions: 0 });
      expect(
        await setMemberRole(db, {
          islandId: ana.islandId,
          accountId: ana.accountId,
          role: 'visitor',
          permissions: 0,
          actor: ana.accountId,
        }),
      ).toBe(false); // the owner stays the owner
      // Decided on what was read: a change made meanwhile is not undone unseen (lot 4.7).
      const stale = { role: 'member', permissions: 7 } as const;
      const visitorNow = { role: 'visitor', permissions: 0 } as const;
      const change = { islandId: ana.islandId, accountId: eve.accountId, actor: ana.accountId };
      expect(await setMemberRole(db, { ...change, role: 'member', permissions: 3, expected: stale })).toBe(false);
      expect(await setMemberRole(db, { ...change, role: 'member', permissions: 3, expected: visitorNow })).toBe(true);
      expect(await findMembership(db, ana.islandId, eve.accountId)).toEqual({ role: 'member', permissions: 3 });
      expect(await removeMember(db, ana.islandId, eve.accountId, ana.accountId, stale)).toBe(false);
      expect(await removeMember(db, ana.islandId, ana.accountId, ana.accountId)).toBe(false);
      expect(
        await removeMember(db, ana.islandId, eve.accountId, ana.accountId, { role: 'member', permissions: 3 }),
      ).toBe(true);
      expect(await findMembership(db, ana.islandId, eve.accountId)).toBeNull();
      for (let i = 0; i < 50 && heard.length < 3; i++) await wait(20);
      expect(heard).toEqual([ana.islandId, ana.islandId, ana.islandId]);
    } finally {
      await stop();
    }
  });
});
