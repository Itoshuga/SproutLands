// Server entry point: `pnpm dev` (development) or `pnpm --filter @cozy/server start` (production).
import { loadContent } from '@cozy/content';
import { createDatabase, migrator } from '@cozy/persistence';
import { createApp } from './app.ts';
import { ConfigError, readConfig } from './config.ts';
import { brevoMailer, consoleMailer } from './mailer.ts';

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

// Sign-in links: e-mailed through Brevo when configured (always in production), printed in development.
const mailer = config.mail ? brevoMailer(config.mail) : consoleMailer();
const fallback = consoleMailer();
const delivery = config.mail ? `e-mailed by Brevo from ${config.mail.senderEmail}` : 'printed below (development)';
const developing = config.environment === 'development';
const server = createApp(config, {
  db,
  content,
  mailer: {
    async sendMagicLink(mail) {
      try {
        await mailer.sendMagicLink(mail);
      } catch (error) {
        // The recipient's domain is enough to investigate; the link itself is a credential and never logged
        // in production. In development only, it is printed so that work can go on while e-mail is fixed.
        const reason = error instanceof Error ? error.message : String(error);
        console.error(`Sign-in e-mail to …@${mail.email.split('@')[1] ?? '?'} failed: ${reason}`);
        if (!developing) throw error;
        console.error('Development fallback: the link is printed instead (run `pnpm mail:check`).');
        await fallback.sendMagicLink(mail);
      }
    },
  },
});
server.listen(config.port, config.host, () => {
  console.log(
    `API on http://${config.host}:${config.port} (players reach it through ${config.publicOrigin}); sign-in links ${delivery}`,
  );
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
