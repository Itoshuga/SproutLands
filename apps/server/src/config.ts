// Server configuration, read once from the environment. Every problem is reported at once, before the
// server opens any port: a misconfigured server must not start half-working.

export interface ServerConfig {
  readonly environment: 'development' | 'production';
  /** Interface and port of the HTTP server (API and, from lot 2.4, game connections). */
  readonly host: string;
  readonly port: number;
  /** Port of the game server (Colyseus), joined to the API under one origin by a proxy (/game). */
  readonly gamePort: number;
  /** Loopback port of the Prometheus metrics, or null to serve none. */
  readonly metricsPort: number | null;
  /** Origin the players' browsers load the game from: magic links and cookies are issued for it. */
  readonly publicOrigin: string;
  readonly databaseUrl: string;
  readonly authSecret: string;
  /** Days the chest journal is kept before the housekeeping deletes it (decision D-18). */
  readonly chestJournalRetentionDays: number;
  /** Periodic restore points kept per island (H-22). */
  readonly restorePointsKept: number;
  /** Transactional e-mail (Brevo, decision D-14); null in development prints sign-in links instead. */
  readonly mail: { readonly apiKey: string; readonly senderEmail: string; readonly senderName: string } | null;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export function readConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const problems: string[] = [];
  const environment = env['NODE_ENV'] === 'production' ? 'production' : 'development';
  const port = Number(env['PORT'] ?? 2567);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    problems.push(`PORT must be a TCP port, got "${env['PORT']}"`);

  const gamePort = Number(env['GAME_PORT'] ?? 2568);
  if (!Number.isInteger(gamePort) || gamePort < 1 || gamePort > 65535 || gamePort === port)
    problems.push(`GAME_PORT must be a TCP port other than PORT, got "${env['GAME_PORT']}"`);
  const metricsRaw = env['METRICS_PORT'] ?? (environment === 'development' ? '9464' : '');
  const metricsPort = metricsRaw === '' ? null : Number(metricsRaw);
  if (metricsPort !== null && (!Number.isInteger(metricsPort) || metricsPort < 1 || metricsPort > 65535))
    problems.push(`METRICS_PORT must be a TCP port or empty, got "${metricsRaw}"`);

  const publicOrigin = env['PUBLIC_ORIGIN'] ?? (environment === 'development' ? 'http://127.0.0.1:5173' : '');
  try {
    const url = new URL(publicOrigin);
    if (url.origin !== publicOrigin) problems.push(`PUBLIC_ORIGIN must be an origin without path, e.g. ${url.origin}`);
    if (environment === 'production' && url.protocol !== 'https:')
      problems.push('PUBLIC_ORIGIN must use https in production');
  } catch {
    problems.push('PUBLIC_ORIGIN must be the origin players load the game from (e.g. https://play.example.org)');
  }

  const databaseUrl = env['DATABASE_URL'] ?? '';
  if (!databaseUrl) problems.push('DATABASE_URL is required (see .env.example)');
  const authSecret = env['AUTH_SECRET'] ?? '';
  if (authSecret.length < 32) problems.push('AUTH_SECRET must hold at least 32 random characters (see .env.example)');

  // E-mail: both the key and the sender, or neither (development only). Values never enter messages.
  const apiKey = env['BREVO_API_KEY'] ?? '';
  const senderEmail = env['MAIL_FROM'] ?? '';
  if (apiKey && !/^xkeysib-[A-Za-z0-9-]{20,}$/.test(apiKey))
    problems.push('BREVO_API_KEY does not look like a Brevo API key');
  if (Boolean(apiKey) !== Boolean(senderEmail))
    problems.push('BREVO_API_KEY and MAIL_FROM go together (see .env.example)');
  if (senderEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail))
    problems.push('MAIL_FROM must be an e-mail address');
  if (environment === 'production' && !apiKey)
    problems.push('production needs a real e-mail service: set BREVO_API_KEY and MAIL_FROM (decision D-14)');

  // How long the chest journal is kept (decision D-18): 180 days unless set, between a day and ten years.
  const retentionRaw = env['CHEST_JOURNAL_RETENTION_DAYS'] ?? '180';
  const chestJournalRetentionDays = Number(retentionRaw);
  if (!Number.isInteger(chestJournalRetentionDays) || chestJournalRetentionDays < 1 || chestJournalRetentionDays > 3650)
    problems.push(`CHEST_JOURNAL_RETENTION_DAYS must be a whole number of days from 1 to 3650, got "${retentionRaw}"`);

  // How many periodic restore points each island keeps (H-22): 7 unless set, from 1 to 365.
  const keptRaw = env['ISLAND_RESTORE_POINTS_KEPT'] ?? '7';
  const restorePointsKept = Number(keptRaw);
  if (!Number.isInteger(restorePointsKept) || restorePointsKept < 1 || restorePointsKept > 365)
    problems.push(`ISLAND_RESTORE_POINTS_KEPT must be a whole number from 1 to 365, got "${keptRaw}"`);

  if (problems.length > 0) throw new ConfigError(`Invalid configuration:\n  - ${problems.join('\n  - ')}`);
  return {
    environment,
    // Development listens on the loopback only; production binds where its reverse proxy expects it.
    host: env['HOST'] ?? (environment === 'development' ? '127.0.0.1' : '0.0.0.0'),
    port,
    gamePort,
    metricsPort,
    publicOrigin,
    databaseUrl,
    authSecret,
    chestJournalRetentionDays,
    restorePointsKept,
    mail: apiKey ? { apiKey, senderEmail, senderName: env['MAIL_FROM_NAME'] || 'Cozy Island' } : null,
  };
}
