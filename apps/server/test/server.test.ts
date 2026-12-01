import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { MagicLinkMail } from '@cozy/auth';
import { loadContent } from '@cozy/content';
import { createDatabase, type Db, loadIslandState, migrateToLatest } from '@cozy/persistence';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { sendFetchResponse, toFetchRequest } from '../src/http.ts';

const listen = (server: Server): Promise<string> =>
  new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)),
  );
const close = (server: Server): Promise<void> => new Promise((resolve) => server.close(() => resolve()));
const SECRET = 'a-test-secret-that-is-long-enough-1234';

describe('readConfig', () => {
  it('reports every problem at once', () => {
    expect(() => readConfig({ PORT: 'x', PUBLIC_ORIGIN: 'not a url' })).toThrow(
      /PORT must be a TCP port[\s\S]*PUBLIC_ORIGIN must be the origin[\s\S]*DATABASE_URL is required[\s\S]*AUTH_SECRET/,
    );
  });

  it('defaults to a loopback development server, and demands https in production', () => {
    expect(readConfig({ DATABASE_URL: 'postgres://x', AUTH_SECRET: SECRET })).toMatchObject({
      environment: 'development',
      host: '127.0.0.1',
      port: 2567,
      publicOrigin: 'http://127.0.0.1:5173',
    });
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://x',
      AUTH_SECRET: SECRET,
      BREVO_API_KEY: 'xkeysib-test-0123456789abcdefghij',
      MAIL_FROM: 'contact@example.org',
    };
    expect(() => readConfig({ ...production, PUBLIC_ORIGIN: 'http://play.example.org' })).toThrow(/https/);
    expect(() => readConfig({ ...production, PUBLIC_ORIGIN: 'https://play.example.org/game' })).toThrow(/without path/);
    expect(readConfig({ ...production, PUBLIC_ORIGIN: 'https://play.example.org' }).host).toBe('0.0.0.0');
  });
});

describe('Node HTTP to Fetch bridge', () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    server = createServer((request, response) => {
      void (async () => {
        const fetchRequest = await toFetchRequest(request, 'https://play.example.org', 16);
        const body = await fetchRequest.text();
        const reply = new Response(
          JSON.stringify({ url: fetchRequest.url, body, h: fetchRequest.headers.get('x-test') }),
        );
        reply.headers.append('set-cookie', 'a=1; Path=/');
        reply.headers.append('set-cookie', 'b=2; Path=/');
        await sendFetchResponse(reply, response);
      })().catch(() => response.writeHead(413).end());
    });
    base = await listen(server);
  });
  afterAll(() => close(server));

  it('rebuilds the request on the public origin and keeps every cookie separate', async () => {
    const response = await fetch(`${base}/api/x?y=1`, { method: 'POST', body: 'hello', headers: { 'x-test': 'ok' } });
    expect(await response.json()).toEqual({ url: 'https://play.example.org/api/x?y=1', body: 'hello', h: 'ok' });
    expect(response.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
  });

  it('refuses a body above the limit', async () => {
    const response = await fetch(`${base}/`, { method: 'POST', body: 'x'.repeat(17) });
    expect(response.status).toBe(413);
  });
});

const DATABASE_URL = process.env['DATABASE_URL'];

describe.skipIf(!DATABASE_URL)('server application on PostgreSQL', () => {
  let db: Db;
  let admin: Db;
  let server: Server;
  let base: string;
  const mails: MagicLinkMail[] = [];

  beforeAll(async () => {
    const schema = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`; // dropped after the run
    admin = createDatabase(DATABASE_URL ?? '');
    await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
    db = createDatabase(DATABASE_URL ?? '', schema);
    await migrateToLatest(db, schema);
    // The public origin is the test server itself, as when the API is served from the game's origin.
    server = createServer();
    base = await listen(server);
    await close(server);
    const config = readConfig({ DATABASE_URL, AUTH_SECRET: SECRET, PUBLIC_ORIGIN: base, PORT: base.split(':')[2] });
    server = createApp(config, {
      db,
      mailer: { sendMagicLink: (mail) => Promise.resolve(void mails.push(mail)) },
      content: loadContent(),
      log: () => undefined,
    });
    await new Promise<void>((resolve) => server.listen(config.port, '127.0.0.1', () => resolve()));
  });
  afterAll(async () => {
    await close(server);
    await db.destroy();
    await admin.destroy();
  });

  it('reports its health, and answers 404 outside the API', async () => {
    const health = await fetch(`${base}/api/health`);
    expect([health.status, await health.json()]).toEqual([200, { status: 'ok' }]);
    expect(health.headers.get('cache-control')).toBe('no-store');
    expect((await fetch(`${base}/index.html`)).status).toBe(404);
  });

  it('signs in through real HTTP: magic link, session cookie, sign-out', async () => {
    const requested = await fetch(`${base}/api/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ email: 'dana@example.com', callbackURL: '/' }),
    });
    expect(requested.status).toBe(200);
    const link = mails.at(-1)?.url ?? '';
    expect(link.startsWith(`${base}/api/auth/magic-link/verify?token=`)).toBe(true);

    const verified = await fetch(link, { redirect: 'manual' });
    expect(verified.status).toBe(302);
    const cookie = verified.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    const session = (await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie } })).json()) as {
      user: { email: string };
    };
    expect(session.user.email).toBe('dana@example.com');

    const out = await fetch(`${base}/api/auth/sign-out`, {
      method: 'POST',
      headers: { cookie, origin: base, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(out.status).toBe(200);
    expect(await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie } })).json()).toBeNull();
  });

  /** Signs in through the magic link and returns the session cookie. */
  async function signIn(email: string): Promise<string> {
    await fetch(`${base}/api/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base, 'x-forwarded-for': `198.51.100.${mails.length}` },
      body: JSON.stringify({ email, callbackURL: '/' }),
    });
    const verified = await fetch(mails.at(-1)?.url ?? '', { redirect: 'manual' });
    return verified.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
  }
  const post = (path: string, cookie: string, body: unknown, origin = base) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('creates the unique island once, validates names, and returns it on every later request', async () => {
    const cookie = await signIn('eve@example.com');
    const me = (await (await fetch(`${base}/api/me`, { headers: { cookie } })).json()) as {
      email: string;
      player: unknown;
    };
    expect(me).toEqual({ signedIn: true, email: 'eve@example.com', player: null });

    const invalid = await post('/api/island', cookie, { characterName: 'E', islandName: 'Île@home' });
    expect([invalid.status, await invalid.json()]).toEqual([
      400,
      { error: 'invalid_names', fields: { characterName: 'too-short', islandName: 'characters' } },
    ]);

    const created = await post('/api/island', cookie, { characterName: '  Ève ', islandName: 'L’Île   aux Pins' });
    const first = (await created.json()) as {
      created: boolean;
      player: { islandId: string; islandName: string; characterName: string };
    };
    expect(created.status).toBe(201);
    expect(first.player).toMatchObject({ characterName: 'Ève', islandName: "L'Île aux Pins" }); // normalized
    const repeat = await post('/api/island', cookie, { characterName: 'Autre', islandName: 'Autre île' });
    expect([repeat.status, ((await repeat.json()) as { player: unknown }).player]).toEqual([200, first.player]);

    // The stored document is the validated starting island, and the owner can now get a game ticket.
    const state = await loadIslandState(db, first.player.islandId);
    expect(state.document).toMatchObject({ schemaVersion: 2, modules: { '0,0': { templateId: 'module.start' } } });
    expect((await post('/api/game/ticket', cookie, { islandId: first.player.islandId })).status).toBe(200);
  });

  it('creates exactly one island when the button is clicked twice at once', async () => {
    const cookie = await signIn('finn@example.com');
    const names = { characterName: 'Finn', islandName: 'Île du Phare' };
    const [a, b] = await Promise.all([post('/api/island', cookie, names), post('/api/island', cookie, names)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const [ja, jb] = (await Promise.all([a.json(), b.json()])) as { player: { islandId: string } }[];
    expect(ja?.player.islandId).toBe(jb?.player.islandId);
  });

  it('refuses island creation without a session or from a foreign origin', async () => {
    const names = { characterName: 'Gus', islandName: 'Île Verte' };
    expect((await post('/api/island', '', names)).status).toBe(401);
    expect(await (await fetch(`${base}/api/me`)).json()).toEqual({ signedIn: false });
    const cookie = await signIn('gus@example.com');
    expect((await post('/api/island', cookie, names, 'https://evil.example')).status).toBe(403);
  });

  it('refuses oversized bodies before parsing them', async () => {
    const response = await fetch(`${base}/api/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ email: `${'x'.repeat(70_000)}@example.com` }),
    });
    expect([response.status, await response.json()]).toEqual([413, { error: 'payload_too_large' }]);
  });
});

describe('health without a database', () => {
  it('reports the database as unavailable (503) instead of claiming to be ready', async () => {
    const db = createDatabase('postgres://nobody:nothing@127.0.0.1:1/none');
    const config = readConfig({ DATABASE_URL: 'postgres://x', AUTH_SECRET: SECRET });
    const server = createApp(config, {
      db,
      mailer: { sendMagicLink: () => Promise.resolve() },
      content: loadContent(),
      log: () => undefined,
    });
    const base = await listen(server);
    const health = await fetch(`${base}/api/health`);
    expect([health.status, await health.json()]).toEqual([503, { status: 'database_unavailable' }]);
    await close(server);
    await db.destroy();
  });
});
