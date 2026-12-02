// Calls to the HTTP API (same origin: the session cookie is HttpOnly and never touched by scripts).

export type MagicLinkResult = 'sent' | 'invalid' | 'rate-limited' | 'not-sent' | 'unavailable';

export interface Player {
  readonly characterId: string;
  readonly characterName: string;
  readonly islandId: string;
  readonly islandName: string;
}

/** An island the player may enter, and as what (lot 3.7). */
export interface VisitableIsland {
  readonly islandId: string;
  readonly islandName: string;
  readonly ownerName: string;
  readonly role: 'owner' | 'member' | 'visitor';
  readonly permissions: number;
}

export interface InviteSummary {
  readonly id: string;
  readonly role: 'member' | 'visitor';
  readonly uses: number;
  readonly expiresAt: string;
}

export interface MemberSummary {
  readonly accountId: string;
  readonly characterName: string;
  readonly role: 'owner' | 'member' | 'visitor';
  readonly permissions: number;
}

/** What the server answered a change of member (lot 4.7). */
export type MemberChange =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'owner-only' | 'not-allowed' | 'changed' | 'unavailable' };

/** An extension of the island, as its register shows it (lot 4.7). */
export interface ExtensionRecord {
  readonly mx: number;
  readonly my: number;
  readonly templateId: string;
  readonly unlockedAt: string;
  /** Who paid; null for a module registered without a payer. */
  readonly unlockedBy: string | null;
  readonly cost: readonly { readonly item: string; readonly qty: number }[];
}

export type RedeemResult =
  | { readonly ok: true; readonly islandId: string; readonly role: 'member' | 'visitor' }
  | {
      readonly ok: false;
      readonly reason: 'unknown' | 'expired' | 'revoked' | 'used-up' | 'already-member' | 'too-many' | 'unavailable';
    };

export type CreateIslandResult =
  | { readonly ok: true; readonly player: Player }
  | { readonly ok: false; readonly reason: 'invalid'; readonly fields: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly reason: 'signed-out' | 'unavailable' };

const post = (path: string, body: unknown): Promise<Response> =>
  fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });

export const looksLikeEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export async function requestMagicLink(email: string): Promise<MagicLinkResult> {
  try {
    const response = await post('/api/auth/sign-in/magic-link', { email, callbackURL: '/' });
    if (response.ok) return 'sent';
    if (response.status === 429) return 'rate-limited';
    if (response.status === 400) return 'invalid';
    // The server answered but could not send the e-mail (provider refusal or outage).
    if (response.status >= 500) return 'not-sent';
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}

/** The signed-in account's player (null before its island exists), or null when signed out. */
export async function fetchMe(): Promise<{
  readonly email: string;
  readonly player: Player | null;
  readonly islands: readonly VisitableIsland[];
} | null> {
  const response = await fetch('/api/me', { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`me: HTTP ${response.status}`);
  const body = (await response.json()) as {
    signedIn: boolean;
    email?: string;
    player?: Player | null;
    islands?: VisitableIsland[];
  };
  return body.signedIn ? { email: body.email ?? '', player: body.player ?? null, islands: body.islands ?? [] } : null;
}

/** Joins an island with an invitation code (lot 3.7). */
export async function redeemCode(code: string): Promise<RedeemResult> {
  try {
    const response = await post('/api/invites/redeem', { code });
    if (response.ok) {
      const body = (await response.json()) as { islandId: string; role: 'member' | 'visitor' };
      return { ok: true, islandId: body.islandId, role: body.role };
    }
    if (response.status === 429) return { ok: false, reason: 'too-many' };
    const { error } = (await response.json().catch(() => ({}))) as { error?: string };
    const known = ['unknown', 'expired', 'revoked', 'used-up', 'already-member'] as const;
    const reason = known.find((k) => k === error);
    return { ok: false, reason: reason ?? 'unavailable' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

const islandPath = (islandId: string, rest: string): string => `/api/islands/${islandId}/${rest}`;
const send = (method: string, path: string, body?: unknown): Promise<Response> =>
  fetch(path, {
    method,
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** A new invitation code for an island (shown once: only its hash is kept). */
export async function createInviteCode(
  islandId: string,
  role: 'member' | 'visitor',
): Promise<{ readonly code: string; readonly expiresAt: string } | null> {
  const response = await send('POST', islandPath(islandId, 'invites'), { role }).catch(() => null);
  return response?.ok ? ((await response.json()) as { code: string; expiresAt: string }) : null;
}

export async function listInviteCodes(islandId: string): Promise<readonly InviteSummary[]> {
  const response = await send('GET', islandPath(islandId, 'invites')).catch(() => null);
  return response?.ok ? ((await response.json()) as { invites: InviteSummary[] }).invites : [];
}

export async function revokeInviteCode(islandId: string, inviteId: string): Promise<boolean> {
  const response = await send('DELETE', islandPath(islandId, `invites/${inviteId}`)).catch(() => null);
  return response?.ok ?? false;
}

/** The island's members, or null when the server could not be asked. */
export async function listIslandMembers(islandId: string): Promise<readonly MemberSummary[] | null> {
  const response = await send('GET', islandPath(islandId, 'members')).catch(() => null);
  return response?.ok ? ((await response.json()) as { members: MemberSummary[] }).members : null;
}

/** The answer to a change of member: done, or why not. */
async function memberAnswer(response: Response | null): Promise<MemberChange> {
  if (response?.ok) return { ok: true };
  if (!response) return { ok: false, reason: 'unavailable' };
  const { error } = (await response.json().catch(() => ({}))) as { error?: string };
  if (error === 'owner_only') return { ok: false, reason: 'owner-only' };
  if (error === 'not_allowed' || error === 'owner') return { ok: false, reason: 'not-allowed' };
  if (error === 'changed' || response.status === 404) return { ok: false, reason: 'changed' };
  return { ok: false, reason: 'unavailable' };
}

/** Changes a member's role (with its usual permissions) or permissions (lot 4.7). */
export async function changeIslandMember(
  islandId: string,
  accountId: string,
  change: { readonly role?: 'member' | 'visitor'; readonly permissions?: number },
): Promise<MemberChange> {
  return memberAnswer(await send('PATCH', islandPath(islandId, `members/${accountId}`), change).catch(() => null));
}

export async function removeIslandMember(islandId: string, accountId: string): Promise<MemberChange> {
  return memberAnswer(await send('DELETE', islandPath(islandId, `members/${accountId}`)).catch(() => null));
}

/** The register of the island's extensions, oldest first, or null when the server could not be asked. */
export async function listIslandExtensions(islandId: string): Promise<readonly ExtensionRecord[] | null> {
  const response = await send('GET', islandPath(islandId, 'extensions')).catch(() => null);
  return response?.ok ? ((await response.json()) as { extensions: ExtensionRecord[] }).extensions : null;
}

/** Creates the account's unique island; a repeated request returns the same island. */
export async function createIsland(characterName: string, islandName: string): Promise<CreateIslandResult> {
  try {
    const response = await post('/api/island', { characterName, islandName });
    if (response.status === 401) return { ok: false, reason: 'signed-out' };
    if (response.status === 400) {
      const body = (await response.json()) as { fields?: Record<string, string> };
      return { ok: false, reason: 'invalid', fields: body.fields ?? {} };
    }
    if (!response.ok) return { ok: false, reason: 'unavailable' };
    return { ok: true, player: ((await response.json()) as { player: Player }).player };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

export async function signOut(): Promise<void> {
  await post('/api/auth/sign-out', {});
}
