// Phase 1 schema, from docs/architecture/data-model.md: identity, character, island, leases (ADR 0004),
// restore points and the audit log. Economy, access control and entitlements come in later migrations.
// A released migration is never edited: changes go into a new numbered migration.
import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE accounts (
      id          uuid PRIMARY KEY,
      status      text NOT NULL CHECK (status IN ('active', 'suspended', 'pending_deletion', 'deleted')),
      locale      text NOT NULL DEFAULT 'fr',
      created_at  timestamptz NOT NULL DEFAULT now(),
      deleted_at  timestamptz
    );

    CREATE TABLE characters (
      id            uuid PRIMARY KEY,
      account_id    uuid NOT NULL UNIQUE REFERENCES accounts (id),  -- one character per account at launch
      display_name  text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 32),
      appearance    jsonb NOT NULL DEFAULT '{}',
      created_at    timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE character_state (
      character_id     uuid PRIMARY KEY REFERENCES characters (id),
      schema_version   int NOT NULL,
      content_version  text NOT NULL,
      inventory        jsonb NOT NULL,
      updated_at       timestamptz NOT NULL
    );

    CREATE TABLE islands (
      id                uuid PRIMARY KEY,
      owner_account_id  uuid NOT NULL UNIQUE REFERENCES accounts (id),  -- one island per account
      name              text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 32),
      seed              bigint NOT NULL,
      status            text NOT NULL CHECK (status IN ('active', 'pending_deletion', 'deleted')),
      created_at        timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE island_state (
      island_id        uuid PRIMARY KEY REFERENCES islands (id),
      schema_version   int NOT NULL,
      content_version  text NOT NULL,
      state_version    bigint NOT NULL CHECK (state_version >= 0),
      document         jsonb NOT NULL,
      saved_at         timestamptz NOT NULL
    );

    CREATE TABLE island_state_snapshots (
      id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      island_id        uuid NOT NULL REFERENCES islands (id),
      state_version    bigint NOT NULL,
      schema_version   int NOT NULL,
      content_version  text NOT NULL,
      document         jsonb NOT NULL,
      reason           text NOT NULL CHECK (reason IN ('periodic', 'before_migration', 'before_restore', 'manual')),
      created_at       timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX island_state_snapshots_island ON island_state_snapshots (island_id, created_at DESC);

    CREATE TABLE island_leases (
      island_id   uuid PRIMARY KEY REFERENCES islands (id),
      holder_id   text NOT NULL,
      epoch       bigint NOT NULL CHECK (epoch > 0),
      expires_at  timestamptz NOT NULL
    );

    CREATE TABLE character_sessions (
      character_id  uuid PRIMARY KEY REFERENCES characters (id),
      island_id     uuid NOT NULL REFERENCES islands (id),
      holder_id     text NOT NULL,
      epoch         bigint NOT NULL CHECK (epoch > 0),
      expires_at    timestamptz NOT NULL
    );

    CREATE TABLE audit_log (
      id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      island_id    uuid REFERENCES islands (id),
      actor        text NOT NULL,  -- account id, or "operator:<name>" for support actions
      action       text NOT NULL,
      details      jsonb NOT NULL,
      occurred_at  timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX audit_log_island ON audit_log (island_id, occurred_at DESC);
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    DROP TABLE audit_log, character_sessions, island_leases, island_state_snapshots, island_state, islands,
      character_state, characters, accounts;
  `.execute(db);
}
