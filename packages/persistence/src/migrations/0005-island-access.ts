// Who may come to an island, and what they may do there (lot 3.7, data model §2.3): members with a role
// (owner, member, visitor) and a permission mask (build 1, harvest 2, chests 4, invite 8, manage 16), and
// invitation codes. A code is never stored in clear: only its SHA-256, so that a database leak does not
// leak usable codes. Every existing island gets its owner as a member, with every permission.
import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE island_members (
      island_id    uuid NOT NULL REFERENCES islands (id) ON DELETE CASCADE,
      account_id   uuid NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      role         text NOT NULL CHECK (role IN ('owner', 'member', 'visitor')),
      permissions  integer NOT NULL CHECK (permissions >= 0 AND permissions < 32),
      added_by     uuid REFERENCES accounts (id) ON DELETE SET NULL,
      added_at     timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (island_id, account_id)
    );
    CREATE UNIQUE INDEX island_members_one_owner ON island_members (island_id) WHERE role = 'owner';
    CREATE INDEX island_members_account ON island_members (account_id);
    INSERT INTO island_members (island_id, account_id, role, permissions)
      SELECT id, owner_account_id, 'owner', 31 FROM islands;

    CREATE TABLE island_invites (
      id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      island_id    uuid NOT NULL REFERENCES islands (id) ON DELETE CASCADE,
      code_hash    bytea NOT NULL UNIQUE CHECK (octet_length(code_hash) = 32),
      role         text NOT NULL CHECK (role IN ('member', 'visitor')),
      permissions  integer NOT NULL CHECK (permissions >= 0 AND permissions < 32),
      max_uses     integer CHECK (max_uses IS NULL OR max_uses > 0),
      uses         integer NOT NULL DEFAULT 0,
      expires_at   timestamptz NOT NULL,
      revoked_at   timestamptz,
      created_by   uuid NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      created_at   timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX island_invites_island ON island_invites (island_id, created_at DESC);
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE island_invites; DROP TABLE island_members;`.execute(db);
}
