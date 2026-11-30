import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { MagicLinkMail } from '@cozy/auth';
import { createDatabase, type Db, migrateToLatest } from '@cozy/persistence';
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
    const production = { NODE_ENV: 'production', DATABASE_URL: 'postgres://x', AUTH_SECRET: SECRET };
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
    const server = createApp(config, { db, mailer: { sendMagicLink: () => Promise.resolve() }, log: () => undefined });
    const base = await listen(server);
    const health = await fetch(`${base}/api/health`);
    expect([health.status, await health.json()]).toEqual([503, { status: 'database_unavailable' }]);
    await close(server);
    await db.destroy();
  });
});
