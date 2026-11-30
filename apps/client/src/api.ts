// Calls to the HTTP API (same origin: the session cookie is HttpOnly and never touched by scripts).

export type MagicLinkResult = 'sent' | 'invalid' | 'rate-limited' | 'not-sent' | 'unavailable';

export interface Player {
  readonly characterId: string;
  readonly characterName: string;
  readonly islandId: string;
  readonly islandName: string;
}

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
export async function fetchMe(): Promise<{ readonly email: string; readonly player: Player | null } | null> {
  const response = await fetch('/api/me', { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`me: HTTP ${response.status}`);
  const body = (await response.json()) as { signedIn: boolean; email?: string; player?: Player | null };
  return body.signedIn ? { email: body.email ?? '', player: body.player ?? null } : null;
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
