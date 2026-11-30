// One-time tickets that open a game WebSocket (lot 1.7, target architecture §3 and §13). The HTTP API,
// whatever authentication solution it uses (decision D-08), issues a ticket for an authenticated account
// and an island; the game server consumes it when the socket opens. Only the SHA-256 of the token is
// stored: a database leak does not leak usable tickets.
import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE connection_tickets (
      token_hash   bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
      account_id   uuid NOT NULL REFERENCES accounts (id),
      island_id    uuid NOT NULL REFERENCES islands (id),
      expires_at   timestamptz NOT NULL,
      consumed_at  timestamptz,
      created_at   timestamptz NOT NULL DEFAULT now()
    );

    CREATE INDEX connection_tickets_expiry ON connection_tickets (expires_at);
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE connection_tickets`.execute(db);
}
