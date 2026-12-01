// Island access API (lot 3.7): invitation codes, members and roles (data model §2.3). Every call needs a
// session; each checks the caller's own permissions on the island (invite, manage), never the client's word.
// A change of members reaches the room holding the island at once (PostgreSQL notification).
//   POST   /api/islands/:island/invites            { role }       invite permission → { code, expiresAt }
//   GET    /api/islands/:island/invites                           invite permission → active invitations
//   DELETE /api/islands/:island/invites/:invite                   invite permission
//   GET    /api/islands/:island/members                           any member
//   PATCH  /api/islands/:island/members/:account   { role }       manage permission (never the owner)
//   DELETE /api/islands/:island/members/:account                  manage permission, or oneself (leaving)
//   POST   /api/invites/redeem                     { code }       → { islandId, role }
import type { AuthService } from '@cozy/auth';
import {
  createInvite,
  type Db,
  findMembership,
  listInvites,
  listMembers,
  redeemInvite,
  removeMember,
  revokeInvite,
  setMemberRole,
} from '@cozy/persistence';
import { can, type Permission, ROLE_PERMISSIONS } from '@cozy/shared';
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

const ISLAND = /^\/api\/islands\/([0-9a-f-]{36})\/(invites|members)(?:\/([0-9a-f-]{36}))?$/i;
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
  ): Promise<{ accountId: string; permissions: number } | Response> {
    const account = await auth.session(request);
    if (!account) return jsonResponse(401, { error: 'unauthenticated' });
    const membership = await findMembership(db, islandId, account.accountId);
    if (!membership) return jsonResponse(403, { error: 'not_a_member' });
    if (needs && !can(membership.permissions, needs)) return jsonResponse(403, { error: 'not_allowed' });
    return { accountId: account.accountId, permissions: membership.permissions };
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
    if (!accountId) return jsonResponse(405, { error: 'method_not_allowed' });
    const leaving = request.method === 'DELETE' && accountId === who.accountId;
    if (!leaving && !can(who.permissions, 'manage')) return jsonResponse(403, { error: 'not_allowed' });
    if (request.method === 'DELETE') {
      const removed = await removeMember(db, islandId, accountId, who.accountId);
      return removed ? jsonResponse(200, { removed: true }) : jsonResponse(404, { error: 'not_found' });
    }
    if (request.method === 'PATCH') {
      const { role } = await body(request);
      if (role !== 'member' && role !== 'visitor') return jsonResponse(400, { error: 'invalid_role' });
      const changed = await setMemberRole(db, {
        islandId,
        accountId,
        role,
        permissions: ROLE_PERMISSIONS[role],
        actor: who.accountId,
      });
      return changed ? jsonResponse(200, { role }) : jsonResponse(404, { error: 'not_found' });
    }
    return jsonResponse(405, { error: 'method_not_allowed' });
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
    return kind === 'invites' ? invites(request, islandId, id) : members(request, islandId, id);
  };
}
