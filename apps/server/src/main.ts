// Server entry point: `pnpm dev` (development) or `pnpm --filter @cozy/server start` (production).
import { loadContent } from '@cozy/content';
import { createDatabase, migrator } from '@cozy/persistence';
import { createApp } from './app.ts';
import { ConfigError, readConfig } from './config.ts';
import { consoleMailer } from './mailer.ts';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

let config;
try {
  config = readConfig(process.env);
} catch (error) {
  fail(error instanceof ConfigError ? error.message : String(error));
}
if (config.environment === 'production') {
  // Sign-in links must really be e-mailed in production; the console mailer would print credentials.
  fail('No production e-mail service is configured yet (decision D-14): refusing to start.');
}

// Invalid content stops the server before it opens a port (lot 1.5).
let content;
try {
  content = loadContent();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

const db = createDatabase(config.databaseUrl);
// Migrations are a deliberate deployment step (`pnpm db:migrate`), never a side effect of starting.
const pending = await migrator(db)
  .getMigrations()
  .then((all) => all.filter((m) => !m.executedAt).map((m) => m.name))
  .catch((error: unknown) =>
    fail(`Cannot reach the database: ${error instanceof Error ? error.message : String(error)}`),
  );
if (pending.length > 0) {
  await db.destroy();
  fail(`${pending.length} pending migration(s) (${pending.join(', ')}): run \`pnpm db:migrate\` first.`);
}

const server = createApp(config, { db, mailer: consoleMailer(), content });
server.listen(config.port, config.host, () => {
  console.log(`API on http://${config.host}:${config.port} (players reach it through ${config.publicOrigin})`);
});

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received: stopping`);
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeIdleConnections();
  const forced = setTimeout(() => server.closeAllConnections(), 5_000);
  await closed;
  clearTimeout(forced);
  await db.destroy();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
