// HTTP application: health, identity (/api/auth/*), the player's island (/api/me, /api/island), access to
// islands (/api/islands/:id/invites|members, /api/invites/redeem) and game tickets (/api/game/ticket). The island game server joins this same HTTP server in lot 2.4. Failures
// never leak internals to the client.
import { createServer, type Server } from 'node:http';
import { createAuthService, type Mailer } from '@cozy/auth';
import type { Content } from '@cozy/content';
import type { Db } from '@cozy/persistence';
import { sql } from 'kysely';
import type { ServerConfig } from './config.ts';
import { PayloadTooLargeError, sendFetchResponse, toFetchRequest } from './http.ts';
import { createAccessRoutes } from './access-routes.ts';
import { createIslandRoutes } from './island-routes.ts';

export interface AppDependencies {
  readonly db: Db;
  readonly mailer: Mailer;
  /** Validated game content (loaded at startup: invalid content stops the server). */
  readonly content: Content;
  readonly log?: (message: string) => void;
}

const BASE_HEADERS = {
  'content-type': 'application/json',
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
};

export function createApp(config: ServerConfig, deps: AppDependencies): Server {
  const log = deps.log ?? ((message: string) => console.error(message));
  const auth = createAuthService({
    db: deps.db,
    baseURL: config.publicOrigin,
    secret: config.authSecret,
    mailer: deps.mailer,
  });
  const islandRoutes = createIslandRoutes({ db: deps.db, auth, content: deps.content, log });
  const accessRoutes = createAccessRoutes({ db: deps.db, auth });

  const server = createServer((request, response) => {
    const reply = (status: number, body: unknown): void => {
      response.writeHead(status, BASE_HEADERS).end(JSON.stringify(body));
    };
    void (async () => {
      const { pathname } = new URL(request.url ?? '/', 'http://localhost');
      if (pathname === '/api/health') {
        // Ready only when the database answers: a load balancer must not send players to a broken server.
        const ok = await sql`SELECT 1`.execute(deps.db).then(
          () => true,
          () => false,
        );
        reply(ok ? 200 : 503, { status: ok ? 'ok' : 'database_unavailable' });
        return;
      }
      if (!pathname.startsWith('/api/')) {
        reply(404, { error: 'not_found' });
        return;
      }
      const fetchRequest = await toFetchRequest(request, config.publicOrigin);
      const answer =
        (await islandRoutes(fetchRequest)) ?? (await accessRoutes(fetchRequest)) ?? (await auth.handle(fetchRequest));
      await sendFetchResponse(answer, response);
    })().catch((error: unknown) => {
      if (response.headersSent) {
        response.destroy();
      } else if (error instanceof PayloadTooLargeError) {
        reply(413, { error: 'payload_too_large' });
      } else {
        log(
          `HTTP ${request.method ?? '?'} ${request.url ?? '?'} failed: ${error instanceof Error ? error.stack : String(error)}`,
        );
        reply(500, { error: 'internal_error' });
      }
    });
  });
  // Slow or stalled clients must not hold connections forever.
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  return server;
}
