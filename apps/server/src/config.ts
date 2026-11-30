// Server configuration, read once from the environment. Every problem is reported at once, before the
// server opens any port: a misconfigured server must not start half-working.

export interface ServerConfig {
  readonly environment: 'development' | 'production';
  /** Interface and port of the HTTP server (API and, from lot 2.4, game connections). */
  readonly host: string;
  readonly port: number;
  /** Origin the players' browsers load the game from: magic links and cookies are issued for it. */
  readonly publicOrigin: string;
  readonly databaseUrl: string;
  readonly authSecret: string;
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

  if (problems.length > 0) throw new ConfigError(`Invalid configuration:\n  - ${problems.join('\n  - ')}`);
  return {
    environment,
    // Development listens on the loopback only; production binds where its reverse proxy expects it.
    host: env['HOST'] ?? (environment === 'development' ? '127.0.0.1' : '0.0.0.0'),
    port,
    publicOrigin,
    databaseUrl,
    authSecret,
  };
}
