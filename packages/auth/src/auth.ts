// Identity domain (decision D-08): self-hosted Better Auth, sign-in by e-mail magic link only, sessions
// in an HttpOnly cookie, and the route that turns a session into a one-time game connection ticket.
// Server only: the secret and the database never reach the client.
import { type Db, issueConnectionTicket } from '@cozy/persistence';
import { betterAuth } from 'better-auth';
import { magicLink } from 'better-auth/plugins/magic-link';
import { sql } from 'kysely';

export interface MagicLinkMail {
  readonly email: string;
  readonly url: string;
}

/** Delivers sign-in links. Development logs them; production will use a transactional e-mail service. */
export interface Mailer {
  sendMagicLink(mail: MagicLinkMail): Promise<void>;
}

export interface AuthConfig {
  readonly db: Db;
  /** Public origin of the HTTP API, e.g. https://play.example.org */
  readonly baseURL: string;
  /** At least 32 random characters, from the server environment (AUTH_SECRET). */
  readonly secret: string;
  readonly mailer: Mailer;
  /** Origins allowed to call the API with the session cookie (default: the API origin). */
  readonly trustedOrigins?: readonly string[];
}

export const AUTH_BASE_PATH = '/api/auth';
export const TICKET_PATH = '/api/game/ticket';
const MAGIC_LINK_TTL_S = 10 * 60;
const SESSION_TTL_S = 30 * 24 * 3600;

const timestamps = { createdAt: 'created_at', updatedAt: 'updated_at' } as const;

/** Better Auth configuration: tables live in our versioned schema (migration 0003), in snake_case. */
export function authOptions(config: AuthConfig) {
  if (config.secret.length < 32) throw new Error('AUTH_SECRET must be at least 32 characters');
  const origin = new URL(config.baseURL).origin;
  return {
    appName: 'cozy-island',
    baseURL: config.baseURL,
    basePath: AUTH_BASE_PATH,
    secret: config.secret,
    database: { db: config.db, type: 'postgres' as const },
    telemetry: { enabled: false }, // no usage data leaves our servers
    emailAndPassword: { enabled: false },
    trustedOrigins: [...(config.trustedOrigins ?? [origin])],
    user: { modelName: 'auth_users', fields: { emailVerified: 'email_verified', ...timestamps } },
    session: {
      modelName: 'auth_sessions',
      expiresIn: SESSION_TTL_S,
      updateAge: 24 * 3600,
      fields: {
        expiresAt: 'expires_at',
        ipAddress: 'ip_address',
        userAgent: 'user_agent',
        userId: 'user_id',
        ...timestamps,
      },
    },
    account: {
      modelName: 'auth_accounts',
      fields: {
        accountId: 'account_id',
        providerId: 'provider_id',
        userId: 'user_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
        ...timestamps,
      },
    },
    verification: {
      modelName: 'auth_verifications',
      fields: { expiresAt: 'expires_at', ...timestamps },
    },
    advanced: {
      database: { generateId: 'uuid' as const },
      cookiePrefix: 'cozy',
      useSecureCookies: config.baseURL.startsWith('https://'),
    },
    // Per-address limits (magic-link requests: 5 per minute). The address comes from X-Forwarded-For,
    // which is trustworthy only behind a reverse proxy that overwrites it: never expose this handler
    // directly. In-memory counters: move them to the database before running several processes.
    rateLimit: { enabled: true, window: 60, max: 100 },
    plugins: [
      magicLink({
        expiresIn: MAGIC_LINK_TTL_S,
        storeToken: 'hashed', // a database leak exposes no usable link
        sendMagicLink: ({ email, url }) => config.mailer.sendMagicLink({ email, url }),
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          // The game account shares the identity's id; idempotent, also repaired lazily (ensureAccount).
          after: async (user: { id: string }) => {
            await ensureAccount(config.db, user.id);
          },
        },
      },
    },
  };
}

/** Creates the game account of an identity if it does not exist yet. */
export async function ensureAccount(db: Db, accountId: string): Promise<void> {
  await sql`INSERT INTO accounts (id, status) VALUES (${accountId}, 'active') ON CONFLICT (id) DO NOTHING`.execute(db);
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const createAuth = (config: AuthConfig) => betterAuth(authOptions(config));
export type AuthInstance = ReturnType<typeof createAuth>;

export interface SessionAccount {
  readonly accountId: string;
  readonly email: string;
}

export interface AuthService {
  /** Fetch-style handler for /api/auth/* and /api/game/ticket; anything else is a 404. */
  handle(request: Request): Promise<Response>;
  /** The signed-in account of a request (session cookie), or null. */
  session(request: Request): Promise<SessionAccount | null>;
  /** Whether a state-changing request comes from one of our origins (defence in depth over SameSite). */
  isTrustedOrigin(request: Request): boolean;
  readonly auth: AuthInstance;
}

export function createAuthService(config: AuthConfig): AuthService {
  const auth = createAuth(config);
  const trusted = new Set(auth.options.trustedOrigins);

  const isTrustedOrigin = (request: Request): boolean => trusted.has(request.headers.get('origin') ?? '');
  async function session(request: Request): Promise<SessionAccount | null> {
    const found = await auth.api.getSession({ headers: request.headers });
    return found ? { accountId: found.user.id, email: found.user.email } : null;
  }

  async function ticket(request: Request): Promise<Response> {
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    // Defence in depth on top of SameSite=Lax cookies: a state-changing call must come from our origins.
    if (!isTrustedOrigin(request)) return json(403, { error: 'forbidden_origin' });
    const account = await session(request);
    if (!account) return json(401, { error: 'unauthenticated' });
    const body = (await request.json().catch(() => null)) as { islandId?: unknown } | null;
    const islandId = body?.islandId;
    if (typeof islandId !== 'string' || !/^[0-9a-f-]{36}$/i.test(islandId)) {
      return json(400, { error: 'invalid_island' });
    }
    const { accountId } = account;
    await ensureAccount(config.db, accountId);
    // Until roles and invitations exist (phase 4), only the owner may enter an island.
    const island = await config.db
      .selectFrom('islands')
      .select('id')
      .where('id', '=', islandId)
      .where('owner_account_id', '=', accountId)
      .executeTakeFirst();
    if (!island) return json(403, { error: 'island_forbidden' });
    const { token, expiresAt } = await issueConnectionTicket(config.db, { accountId, islandId });
    return json(200, { ticket: token, expiresAt: expiresAt.toISOString() });
  }

  return {
    auth,
    session,
    isTrustedOrigin,
    async handle(request) {
      const { pathname } = new URL(request.url);
      if (pathname === TICKET_PATH) return ticket(request);
      if (pathname.startsWith(`${AUTH_BASE_PATH}/`)) return auth.handler(request);
      return json(404, { error: 'not_found' });
    },
  };
}
