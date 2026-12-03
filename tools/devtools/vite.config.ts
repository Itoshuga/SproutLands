import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/**
 * The economy dashboard's data (lot 6.6): GET /api/economy reads the register's flows by day from the local
 * database (DATABASE_URL of the repository's .env), aggregated, nothing personal. Served by the development
 * server only, on the loopback interface: never built, never deployed.
 */
function economyApi(): Plugin {
  return {
    name: 'cozy-economy-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/economy', (_req, res) => {
        void (async () => {
          const env = fileURLToPath(new URL('../../.env', import.meta.url));
          if (!process.env['DATABASE_URL'] && existsSync(env)) process.loadEnvFile(env);
          const url = process.env['DATABASE_URL'];
          res.setHeader('content-type', 'application/json; charset=utf-8');
          if (!url) {
            res.statusCode = 503;
            res.end(JSON.stringify({ error: 'DATABASE_URL is not set' }));
            return;
          }
          const { createDatabase, economyReport } = await import('@cozy/persistence');
          const db = createDatabase(url);
          try {
            res.end(JSON.stringify(await economyReport(db, 60)));
          } catch (error) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
          } finally {
            await db.destroy();
          }
        })();
      });
    },
  };
}

// Development tools are served on the loopback interface only and are never built for players.
export default defineConfig({
  publicDir: fileURLToPath(new URL('../../build/assets', import.meta.url)),
  server: { host: '127.0.0.1', port: 5190, strictPort: true },
  plugins: [economyApi()],
});
