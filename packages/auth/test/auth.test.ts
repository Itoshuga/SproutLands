// End-to-end tests of the identity domain on a real PostgreSQL, through the HTTP handler: magic-link
// sign-in, session, game ticket, sign-out, and the abuse cases (replayed link, foreign origin, rate limit).
import { randomUUID } from 'node:crypto';
import { consumeConnectionTicket, createDatabase, type Db, migrateToLatest } from '@cozy/persistence';
import { getMigrations } from 'better-auth/db/migration';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authOptions, type AuthService, createAuthService, type MagicLinkMail } from '../src/auth.ts';

const DATABASE_URL = process.env['DATABASE_URL'];
const ORIGIN = 'http://127.0.0.1:5200';

describe.skipIf(!DATABASE_URL)('authentication on PostgreSQL', () => {
  let db: Db;
  let admin: Db;
  let schema: string;
  let service: AuthService;
  const mails: MagicLinkMail[] = [];
  const config = () => ({
    db,
    baseURL: ORIGIN,
    secret: 'test-secret-'.padEnd(48, 'x'),
    mailer: { sendMagicLink: (mail: MagicLinkMail) => Promise.resolve(void mails.push(mail)) },
  });

  /** A request as the browser would send it, from a given client IP (rate limiting is per IP). */
  const call = (
    path: string,
    init: { method?: string; body?: unknown; cookie?: string; origin?: string; ip?: string } = {},
  ) =>
    service.handle(
      new Request(`${ORIGIN}${path}`, {
        method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
        headers: {
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(init.cookie ? { cookie: init.cookie } : {}),
          origin: init.origin ?? ORIGIN,
          'x-forwarded-for': init.ip ?? '203.0.113.1',
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        redirect: 'manual',
      }),
    );
  const cookiesOf = (response: Response): string =>
    response.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');

  /** Requests a link for `email`, follows it, and returns the session cookies and the link. */
  async function signIn(email: string, ip?: string): Promise<{ cookie: string; url: string }> {
    const before = mails.length;
    const requested = await call('/api/auth/sign-in/magic-link', {
      body: { email, callbackURL: '/' },
      ...(ip ? { ip } : {}),
    });
    expect(requested.status).toBe(200);
    const mail = mails[before];
    if (!mail) throw new Error('no magic link sent');
    const url = new URL(mail.url);
    const verified = await call(`${url.pathname}${url.search}`, ip ? { ip } : {});
    return { cookie: cookiesOf(verified), url: mail.url };
  }

  beforeAll(async () => {
    schema = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`; // dropped after the run
    admin = createDatabase(DATABASE_URL ?? '');
    await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
    db = createDatabase(DATABASE_URL ?? '', schema);
    await migrateToLatest(db, schema);
    service = createAuthService(config());
  });
  afterAll(async () => {
    await db.destroy();
    await admin.destroy();
  });

  it('matches the schema the library expects (catches drift on upgrades)', async () => {
    const { toBeCreated, toBeAdded } = await getMigrations(authOptions(config()));
    expect([...toBeCreated, ...toBeAdded].map((t) => t.table)).toEqual([]);
  });

  it('signs in with a magic link, opens a session and creates the game account', async () => {
    const { cookie } = await signIn('Alice@Example.com');
    expect(cookie).toContain('cozy.session_token=');
    const session = await call('/api/auth/get-session', { cookie });
    const body = (await session.json()) as { user: { id: string; email: string } } | null;
    expect(body?.user.email).toBe('alice@example.com');
    const account = await db
      .selectFrom('accounts')
      .select('status')
      .where('id', '=', body?.user.id ?? '')
      .executeTakeFirst();
    expect(account?.status).toBe('active');
  });

  it('stores only a hash of the link token, and a link opens one session only', async () => {
    const requested = await call('/api/auth/sign-in/magic-link', {
      body: { email: 'bob@example.com' },
      ip: '203.0.113.2',
    });
    expect(requested.status).toBe(200);
    const url = new URL(mails.at(-1)?.url ?? '');
    const token = url.searchParams.get('token') ?? '';
    expect(token.length).toBeGreaterThan(16);
    const { rows } = await sql<{
      identifier: string;
      value: string;
    }>`SELECT identifier, value FROM auth_verifications`.execute(db);
    expect(rows.some((r) => r.identifier.includes(token) || r.value.includes(token))).toBe(false);

    const first = await call(`${url.pathname}${url.search}`, { ip: '203.0.113.2' });
    expect(cookiesOf(first)).toContain('cozy.session_token=');
    const replay = await call(`${url.pathname}${url.search}`, { ip: '203.0.113.2' });
    expect(cookiesOf(replay)).not.toContain('cozy.session_token=');
  });

  it('turns a session into a game ticket for an island it is a member of only, then signs out', async () => {
    const { cookie } = await signIn('carol@example.com', '203.0.113.3');
    const me = (await (await call('/api/auth/get-session', { cookie })).json()) as { user: { id: string } };
    const islandId = randomUUID();
    await sql`INSERT INTO islands (id, owner_account_id, name, seed, status)
      VALUES (${islandId}, ${me.user.id}, 'Île de Carol', 1, 'active')`.execute(db);
    await sql`INSERT INTO island_members (island_id, account_id, role, permissions)
      VALUES (${islandId}, ${me.user.id}, 'owner', 31)`.execute(db);

    const issued = await call('/api/game/ticket', { body: { islandId }, cookie });
    expect(issued.status).toBe(200);
    const { ticket } = (await issued.json()) as { ticket: string };
    expect(await consumeConnectionTicket(db, ticket, islandId)).toEqual({ accountId: me.user.id });

    expect((await call('/api/game/ticket', { body: { islandId } })).status).toBe(401); // no session
    expect(
      (await call('/api/game/ticket', { body: { islandId }, cookie, origin: 'https://evil.example' })).status,
    ).toBe(403);
    expect((await call('/api/game/ticket', { body: { islandId: randomUUID() }, cookie })).status).toBe(403);
    expect((await call('/api/game/ticket', { body: { islandId: 'nope' }, cookie })).status).toBe(400);
    expect((await call('/api/game/ticket', { cookie })).status).toBe(405);

    const out = await call('/api/auth/sign-out', { body: {}, cookie });
    expect(out.status).toBe(200);
    expect(await (await call('/api/auth/get-session', { cookie })).json()).toBeNull();
    expect((await call('/api/game/ticket', { body: { islandId }, cookie })).status).toBe(401);
  });

  it('limits magic-link requests per address, and answers 404 elsewhere', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const response = await call('/api/auth/sign-in/magic-link', {
        body: { email: `spam${i}@example.com` },
        ip: '198.51.100.9',
      });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 5).every((s) => s === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    expect((await call('/api/other')).status).toBe(404);
  });
});
