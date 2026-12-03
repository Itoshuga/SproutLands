// Island access API (lot 3.7): invitation codes, members and roles (data model §2.3). Every call needs a
// session; each checks the caller's own permissions on the island (invite, manage), never the client's word.
// A change of members reaches the room holding the island at once (PostgreSQL notification).
//   POST   /api/islands/:island/invites            { role }       invite permission → { code, expiresAt }
//   GET    /api/islands/:island/invites                           invite permission → active invitations
//   DELETE /api/islands/:island/invites/:invite                   invite permission
//   GET    /api/islands/:island/members                           any member
//   PATCH  /api/islands/:island/members/:account   { role?, permissions? }
//                                                                 manage permission (never the owner; only the
//                                                                 owner entrusts management or changes a manager)
//   DELETE /api/islands/:island/members/:account                  manage permission (only the owner removes a
//                                                                 manager), or oneself (leaving)
//   GET    /api/islands/:island/extensions                        any member → the register of extensions
//   POST   /api/invites/redeem                     { code }       → { islandId, role }
// A change decided on a membership that changed meanwhile is refused (409 `changed`): read again, then retry.
import type { AuthService } from '@cozy/auth';
import {
  createInvite,
  type Db,
  findMembership,
  listExtensionRecords,
  listInvites,
  listMembers,
  redeemInvite,
  removeMember,
  revokeInvite,
  setMemberRole,
} from '@cozy/persistence';
import {
  can,
  type Membership,
  type Permission,
  permissionChangeRefusal,
  removalRefusal,
  ROLE_PERMISSIONS,
} from '@cozy/shared';
import { jsonResponse } from './http.ts';

export interface AccessRoutesDependencies {
  readonly db: Db;
  readonly auth: AuthService;
  readonly now?: () => number;
}

/** How long a code lasts. */
const INVITE_LIFETIME_MS = 7 * 24 * 3_600_000;
/** Attempts at redeeming a code per account, per window (codes are long; this stops a script). */
const REDEEM_ATTEMPTS = 10;
const REDEEM_WINDOW_MS = 10 * 60_000;

const ISLAND = /^\/api\/islands\/([0-9a-f-]{36})\/(invites|members|extensions)(?:\/([0-9a-f-]{36}))?$/i;
/** What a refused change of membership answers. */
const REFUSED = {
  'not-allowed': [403, 'not_allowed'],
  owner: [403, 'owner'],
  'owner-only': [403, 'owner_only'],
  invalid: [400, 'invalid_permissions'],
} as const;
const REDEEM_PATH = '/api/invites/redeem';

export function createAccessRoutes(deps: AccessRoutesDependencies): (request: Request) => Promise<Response | null> {
  const { db, auth } = deps;
  const now = deps.now ?? (() => Date.now());
  const attempts = new Map<string, number[]>();

  /** The caller, and what they may do on the island; a response when they may not go on. */
  async function caller(
    request: Request,
    islandId: string,
    needs?: Permission,
  ): Promise<({ accountId: string } & Membership) | Response> {
    const account = await auth.session(request);
    if (!account) return jsonResponse(401, { error: 'unauthenticated' });
    const membership = await findMembership(db, islandId, account.accountId);
    if (!membership) return jsonResponse(403, { error: 'not_a_member' });
    if (needs && !can(membership.permissions, needs)) return jsonResponse(403, { error: 'not_allowed' });
    return { accountId: account.accountId, ...membership };
  }

  async function body(request: Request): Promise<Record<string, unknown>> {
    return ((await request.json().catch(() => null)) as Record<string, unknown> | null) ?? {};
  }

  async function invites(request: Request, islandId: string, inviteId: string | undefined): Promise<Response> {
    const who = await caller(request, islandId, 'invite');
    if (who instanceof Response) return who;
    if (request.method === 'GET' && !inviteId) {
      const list = await listInvites(db, islandId);
      return jsonResponse(200, {
        invites: list.map((i) => ({
          ...i,
          expiresAt: i.expiresAt.toISOString(),
          createdAt: i.createdAt.toISOString(),
        })),
      });
    }
    if (request.method === 'POST' && !inviteId) {
      const { role } = await body(request);
      if (role !== 'member' && role !== 'visitor') return jsonResponse(400, { error: 'invalid_role' });
      const expiresAt = new Date(now() + INVITE_LIFETIME_MS);
      const { id, code } = await createInvite(db, {
        islandId,
        createdBy: who.accountId,
        role,
        permissions: ROLE_PERMISSIONS[role],
        expiresAt,
      });
      return jsonResponse(201, { id, code, role, expiresAt: expiresAt.toISOString() });
    }
    if (request.method === 'DELETE' && inviteId) {
      const revoked = await revokeInvite(db, islandId, inviteId, who.accountId);
      return revoked ? jsonResponse(200, { revoked: true }) : jsonResponse(404, { error: 'not_found' });
    }
    return jsonResponse(405, { error: 'method_not_allowed' });
  }

  async function members(request: Request, islandId: string, accountId: string | undefined): Promise<Response> {
    const who = await caller(request, islandId);
    if (who instanceof Response) return who;
    if (request.method === 'GET' && !accountId) return jsonResponse(200, { members: await listMembers(db, islandId) });
    if (!accountId || (request.method !== 'DELETE' && request.method !== 'PATCH'))
      return jsonResponse(405, { error: 'method_not_allowed' });
    const target = await findMembership(db, islandId, accountId);
    if (!target) return jsonResponse(404, { error: 'not_found' });
    if (request.method === 'DELETE') {
      const refusal = removalRefusal(who, target, accountId === who.accountId);
      if (refusal) return jsonResponse(REFUSED[refusal][0], { error: REFUSED[refusal][1] });
      const removed = await removeMember(db, islandId, accountId, who.accountId, target);
      return removed ? jsonResponse(200, { removed: true }) : jsonResponse(409, { error: 'changed' });
    }
    // A role (its usual permissions), permissions (the role kept), or both.
    const { role, permissions } = await body(request);
    if (role !== undefined && role !== 'member' && role !== 'visitor')
      return jsonResponse(400, { error: 'invalid_role' });
    if (permissions !== undefined && typeof permissions !== 'number')
      return jsonResponse(400, { error: 'invalid_permissions' });
    if (role === undefined && permissions === undefined) return jsonResponse(400, { error: 'nothing_to_change' });
    const next: Membership = {
      role: role ?? target.role,
      permissions: permissions ?? (role ? ROLE_PERMISSIONS[role] : target.permissions),
    };
    const refusal = permissionChangeRefusal(who, target, next);
    if (refusal) return jsonResponse(REFUSED[refusal][0], { error: REFUSED[refusal][1] });
    const changed = await setMemberRole(db, {
      islandId,
      accountId,
      role: next.role === 'visitor' ? 'visitor' : 'member',
      permissions: next.permissions,
      actor: who.accountId,
      expected: target,
    });
    return changed ? jsonResponse(200, next) : jsonResponse(409, { error: 'changed' });
  }

  /**
   * The register of the island's extensions (lot 4.7): what the island cost, and who paid, for its members
   * only; a visitor does not read what the members spent (H-21, owner's decision of 2026-12-03).
   */
  async function extensions(request: Request, islandId: string, id: string | undefined): Promise<Response> {
    const who = await caller(request, islandId);
    if (who instanceof Response) return who;
    if (who.role === 'visitor') return jsonResponse(403, { error: 'members_only' });
    if (request.method !== 'GET' || id) return jsonResponse(405, { error: 'method_not_allowed' });
    const records = await listExtensionRecords(db, islandId);
    return jsonResponse(200, {
      extensions: records.map((r) => ({ ...r, unlockedAt: r.unlockedAt.toISOString() })),
    });
  }

  async function redeem(request: Request): Promise<Response> {
    if (request.method !== 'POST') return jsonResponse(405, { error: 'method_not_allowed' });
    const account = await auth.session(request);
    if (!account) return jsonResponse(401, { error: 'unauthenticated' });
    const recent = (attempts.get(account.accountId) ?? []).filter((t) => now() - t < REDEEM_WINDOW_MS);
    if (recent.length >= REDEEM_ATTEMPTS) return jsonResponse(429, { error: 'too_many_attempts' });
    attempts.set(account.accountId, [...recent, now()]);
    const { code } = await body(request);
    if (typeof code !== 'string' || code.length > 32) return jsonResponse(400, { error: 'invalid_code' });
    const result = await redeemInvite(db, code, account.accountId);
    if ('failure' in result) {
      return jsonResponse(result.failure === 'already-member' ? 409 : 404, { error: result.failure });
    }
    return jsonResponse(200, result);
  }

  return async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === REDEEM_PATH) {
      if (!auth.isTrustedOrigin(request)) return jsonResponse(403, { error: 'forbidden_origin' });
      return redeem(request);
    }
    const match = ISLAND.exec(pathname);
    if (!match) return null;
    if (request.method !== 'GET' && !auth.isTrustedOrigin(request))
      return jsonResponse(403, { error: 'forbidden_origin' });
    const [, islandId = '', kind, id] = match;
    if (kind === 'invites') return invites(request, islandId, id);
    return kind === 'members' ? members(request, islandId, id) : extensions(request, islandId, id);
  };
}
