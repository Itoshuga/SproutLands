// Identity tables of the self-hosted authentication (decision D-08, Better Auth; packages/auth). Generated
// from the library for our configuration (`pnpm --filter @cozy/auth schema`), then reviewed; a test fails
// when a library upgrade expects a different schema. The e-mail address is stored here and only here.
// The game account (`accounts`) shares the identity's id and is created when the identity is.
import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE auth_users (
      id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name            text NOT NULL,                 -- unused (empty): the display name is the character's
      email           text NOT NULL UNIQUE,
      email_verified  boolean NOT NULL,
      image           text,
      created_at      timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at      timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    -- Sessions: the cookie carries the token. IP and user agent serve security and rate limiting, and
    -- disappear with the session.
    CREATE TABLE auth_sessions (
      id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      expires_at  timestamptz NOT NULL,
      token       text NOT NULL UNIQUE,
      created_at  timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at  timestamptz NOT NULL,
      ip_address  text,
      user_agent  text,
      user_id     uuid NOT NULL REFERENCES auth_users (id) ON DELETE CASCADE
    );

    -- External sign-in providers (Discord, Google: later); unused by the magic link.
    CREATE TABLE auth_accounts (
      id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      account_id                text NOT NULL,
      provider_id               text NOT NULL,
      user_id                   uuid NOT NULL REFERENCES auth_users (id) ON DELETE CASCADE,
      access_token              text,
      refresh_token             text,
      id_token                  text,
      access_token_expires_at   timestamptz,
      refresh_token_expires_at  timestamptz,
      scope                     text,
      password                  text,
      created_at                timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at                timestamptz NOT NULL
    );

    -- Pending magic links, stored hashed, consumed once.
    CREATE TABLE auth_verifications (
      id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      identifier  text NOT NULL,
      value       text NOT NULL,
      expires_at  timestamptz NOT NULL,
      created_at  timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at  timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX auth_sessions_user_id_idx ON auth_sessions (user_id);
    CREATE INDEX auth_accounts_user_id_idx ON auth_accounts (user_id);
    CREATE INDEX auth_verifications_identifier_idx ON auth_verifications (identifier);
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE auth_verifications, auth_accounts, auth_sessions, auth_users`.execute(db);
}
