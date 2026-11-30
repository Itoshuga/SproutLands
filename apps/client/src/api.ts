// Calls to the HTTP API (same origin: the session cookie is HttpOnly and never touched by scripts).

export interface SessionUser {
  readonly id: string;
  readonly email: string;
}

export type MagicLinkResult = 'sent' | 'invalid' | 'rate-limited' | 'unavailable';

const post = (path: string, body: unknown): Promise<Response> =>
  fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });

export async function fetchSession(): Promise<SessionUser | null> {
  const response = await fetch('/api/auth/get-session', { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`get-session: HTTP ${response.status}`);
  const body = (await response.json()) as { user?: SessionUser } | null;
  return body?.user ?? null;
}

export const looksLikeEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export async function requestMagicLink(email: string): Promise<MagicLinkResult> {
  try {
    const response = await post('/api/auth/sign-in/magic-link', { email, callbackURL: '/' });
    if (response.ok) return 'sent';
    if (response.status === 429) return 'rate-limited';
    if (response.status === 400) return 'invalid';
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export async function signOut(): Promise<void> {
  await post('/api/auth/sign-out', {});
}
