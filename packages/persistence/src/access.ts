// Island access (lot 3.7): members, roles, permissions and invitation codes (data model §2.3). Every change
// is audited and notified (`island_access`, the island's id) in its own transaction: the room that holds
// the island applies it at once, wherever it runs (a revoked member is sent away immediately).
import { createHash, randomInt } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import pg from 'pg';
import type { Database, Db } from './database.ts';

export type IslandRole = 'owner' | 'member' | 'visitor';

export interface Membership {
  readonly role: IslandRole;
  readonly permissions: number;
}

export interface MemberSummary extends Membership {
  readonly accountId: string;
  readonly characterName: string;
}

export interface InviteSummary {
  readonly id: string;
  readonly role: 'member' | 'visitor';
  readonly uses: number;
  readonly maxUses: number | null;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

/** An island the account may enter, and as what. */
export interface VisitableIsland extends Membership {
  readonly islandId: string;
  readonly islandName: string;
  readonly ownerName: string;
}

/** The channel the rooms listen to: its payload is the island whose access changed. */
export const ACCESS_CHANNEL = 'island_access';

/** Letters and digits that cannot be mistaken for one another (no 0/O, 1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 10;

/** Normalises a code as typed (spaces, dashes, case) before it is hashed. */
export const normaliseCode = (code: string): string => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (code: string): Buffer => createHash('sha256').update(normaliseCode(code)).digest();

export async function findMembership(db: Db, islandId: string, accountId: string): Promise<Membership | null> {
  const row = await db
    .selectFrom('island_members')
    .select(['role', 'permissions'])
    .where('island_id', '=', islandId)
    .where('account_id', '=', accountId)
    .executeTakeFirst();
  return row ? { role: row.role, permissions: row.permissions } : null;
}

/** The islands an account may enter: its own, and those it was invited to. */
export async function listVisitableIslands(db: Db, accountId: string): Promise<VisitableIsland[]> {
  const rows = await db
    .selectFrom('island_members as m')
    .innerJoin('islands as i', 'i.id', 'm.island_id')
    .innerJoin('characters as c', 'c.account_id', 'i.owner_account_id')
    .select(['m.island_id', 'm.role', 'm.permissions', 'i.name', 'c.display_name'])
    .where('m.account_id', '=', accountId)
    .orderBy('m.added_at')
    .execute();
  return rows.map((r) => ({
    islandId: r.island_id,
    role: r.role,
    permissions: r.permissions,
    islandName: r.name,
    ownerName: r.display_name,
  }));
}

export async function listMembers(db: Db, islandId: string): Promise<MemberSummary[]> {
  const rows = await db
    .selectFrom('island_members as m')
    .innerJoin('characters as c', 'c.account_id', 'm.account_id')
    .select(['m.account_id', 'm.role', 'm.permissions', 'c.display_name'])
    .where('m.island_id', '=', islandId)
    .orderBy('m.added_at')
    .execute();
  return rows.map((r) => ({
    accountId: r.account_id,
    role: r.role,
    permissions: r.permissions,
    characterName: r.display_name,
  }));
}

/** Creates an invitation code; the code is returned once and only its hash is kept. */
export async function createInvite(
  db: Db,
  input: {
    readonly islandId: string;
    readonly createdBy: string;
    readonly role: 'member' | 'visitor';
    readonly permissions: number;
    readonly expiresAt: Date;
    readonly maxUses?: number;
  },
): Promise<{ readonly id: string; readonly code: string }> {
  const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return db.transaction().execute(async (trx) => {
    const row = await trx
      .insertInto('island_invites')
      .values({
        island_id: input.islandId,
        code_hash: hashCode(code),
        role: input.role,
        permissions: input.permissions,
        max_uses: input.maxUses ?? null,
        expires_at: input.expiresAt,
        created_by: input.createdBy,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('audit_log')
      .values({
        island_id: input.islandId,
        actor: input.createdBy,
        action: 'invite_created',
        details: JSON.stringify({ invite: row.id, role: input.role }),
      })
      .execute();
    return { id: row.id, code };
  });
}

/** The invitations that can still be used (not revoked, not expired, not used up), newest first. */
export async function listInvites(db: Db, islandId: string): Promise<InviteSummary[]> {
  const rows = await db
    .selectFrom('island_invites')
    .select(['id', 'role', 'uses', 'max_uses', 'expires_at', 'created_at'])
    .where('island_id', '=', islandId)
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', new Date())
    .where((eb) => eb.or([eb('max_uses', 'is', null), eb('uses', '<', eb.ref('max_uses'))]))
    .orderBy('created_at', 'desc')
    .execute();
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    uses: r.uses,
    maxUses: r.max_uses,
    expiresAt: new Date(r.expires_at),
    createdAt: new Date(r.created_at),
  }));
}

export async function revokeInvite(db: Db, islandId: string, inviteId: string, actor: string): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    const revoked = await trx
      .updateTable('island_invites')
      .set({ revoked_at: new Date() })
      .where('id', '=', inviteId)
      .where('island_id', '=', islandId)
      .where('revoked_at', 'is', null)
      .returning('id')
      .executeTakeFirst();
    if (!revoked) return false;
    await trx
      .insertInto('audit_log')
      .values({ island_id: islandId, actor, action: 'invite_revoked', details: JSON.stringify({ invite: inviteId }) })
      .execute();
    return true;
  });
}

export type RedeemFailure = 'unknown' | 'expired' | 'revoked' | 'used-up' | 'already-member';

/**
 * Joins an island with a code: the account becomes a member with the code's role, once (a member already
 * keeps their place). Codes are compared by hash; a failure says why without telling more.
 */
export async function redeemInvite(
  db: Db,
  code: string,
  accountId: string,
): Promise<{ readonly islandId: string; readonly role: IslandRole } | { readonly failure: RedeemFailure }> {
  return db.transaction().execute(async (trx) => {
    const invite = await trx
      .selectFrom('island_invites')
      .selectAll()
      .where('code_hash', '=', hashCode(code))
      .forUpdate()
      .executeTakeFirst();
    if (!invite) return { failure: 'unknown' as const };
    if (invite.revoked_at) return { failure: 'revoked' as const };
    if (new Date(invite.expires_at) <= new Date()) return { failure: 'expired' as const };
    if (invite.max_uses !== null && invite.uses >= invite.max_uses) return { failure: 'used-up' as const };
    const added = await trx
      .insertInto('island_members')
      .values({
        island_id: invite.island_id,
        account_id: accountId,
        role: invite.role,
        permissions: invite.permissions,
        added_by: invite.created_by,
      })
      .onConflict((oc) => oc.columns(['island_id', 'account_id']).doNothing())
      .returning('account_id')
      .executeTakeFirst();
    if (!added) return { failure: 'already-member' as const };
    await trx
      .updateTable('island_invites')
      .set({ uses: invite.uses + 1 })
      .where('id', '=', invite.id)
      .execute();
    await trx
      .insertInto('audit_log')
      .values({
        island_id: invite.island_id,
        actor: accountId,
        action: 'member_joined',
        details: JSON.stringify({ invite: invite.id, role: invite.role }),
      })
      .execute();
    return { islandId: invite.island_id, role: invite.role };
  });
}

/**
 * Changes a member's role and permissions (never the owner's); the room applies it at once. `expected`: the
 * membership the change was decided on (lot 4.7); when it changed meanwhile, nothing is written (false), so
 * that two managers acting at once never undo each other unseen.
 */
export async function setMemberRole(
  db: Db,
  input: {
    islandId: string;
    accountId: string;
    role: 'member' | 'visitor';
    permissions: number;
    actor: string;
    expected?: Membership;
  },
): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    let update = trx
      .updateTable('island_members')
      .set({ role: input.role, permissions: input.permissions })
      .where('island_id', '=', input.islandId)
      .where('account_id', '=', input.accountId)
      .where('role', '!=', 'owner');
    if (input.expected)
      update = update.where('role', '=', input.expected.role).where('permissions', '=', input.expected.permissions);
    const changed = await update.returning('account_id').executeTakeFirst();
    if (!changed) return false;
    await trx
      .insertInto('audit_log')
      .values({
        island_id: input.islandId,
        actor: input.actor,
        action: 'role_changed',
        details: JSON.stringify({ member: input.accountId, role: input.role, permissions: input.permissions }),
      })
      .execute();
    await notify(trx, input.islandId);
    return true;
  });
}

/**
 * Removes a member (never the owner); a member present on the island is sent away at once. `expected`: the
 * membership the removal was decided on (lot 4.7); when it changed meanwhile, nothing is removed (false).
 */
export async function removeMember(
  db: Db,
  islandId: string,
  accountId: string,
  actor: string,
  expected?: Membership,
): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    let removal = trx
      .deleteFrom('island_members')
      .where('island_id', '=', islandId)
      .where('account_id', '=', accountId)
      .where('role', '!=', 'owner');
    if (expected) removal = removal.where('role', '=', expected.role).where('permissions', '=', expected.permissions);
    const removed = await removal.returning('account_id').executeTakeFirst();
    if (!removed) return false;
    await trx
      .insertInto('audit_log')
      .values({ island_id: islandId, actor, action: 'member_removed', details: JSON.stringify({ member: accountId }) })
      .execute();
    await notify(trx, islandId);
    return true;
  });
}

/** NOTIFY in the caller's transaction: delivered when it commits, never for a change rolled back. */
const notify = (trx: Transaction<Database>, islandId: string) =>
  sql`SELECT pg_notify(${ACCESS_CHANNEL}, ${islandId})`.execute(trx);

/**
 * Listens to access changes (one connection of its own); calls `onChange` with the island's id. Returns a
 * function that stops listening.
 */
export async function listenAccessChanges(
  connectionString: string,
  onChange: (islandId: string) => void,
): Promise<() => Promise<void>> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  client.on('notification', (message) => {
    if (message.channel === ACCESS_CHANNEL && message.payload) onChange(message.payload);
  });
  await client.query(`LISTEN ${ACCESS_CHANNEL}`);
  return async () => {
    await client.end().catch(() => undefined);
  };
}
