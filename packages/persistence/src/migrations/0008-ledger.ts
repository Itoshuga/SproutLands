// The register of the Solins (phase 6, lot 6.1; data model §2.4, decision D-24), in double entry: accounts
// (a character's, or a system one standing for a source or a sink of Solins), entries written once by
// their idempotency key, and their lines. The lines of an entry add up to zero: a deferred constraint
// checks it at the commit of the transaction that writes them, so that no unbalanced entry can be stored,
// whatever the code that writes it. A character's account never goes below zero.
import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE currency_accounts (
      id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_kind    text NOT NULL CHECK (owner_kind IN ('character', 'system')),
      character_id  uuid UNIQUE REFERENCES characters (id) ON DELETE SET NULL,
      system_code   text UNIQUE CHECK (system_code ~ '^(source|sink)\\.[a-z0-9-]{1,40}$'),
      currency      text NOT NULL DEFAULT 'solin',
      balance       bigint NOT NULL DEFAULT 0,
      CHECK (owner_kind = 'system' OR balance >= 0),
      CHECK ((owner_kind = 'system') = (system_code IS NOT NULL))
    );

    CREATE TABLE ledger_entries (
      id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      idempotency_key  text NOT NULL UNIQUE,
      kind             text NOT NULL,
      island_id        uuid REFERENCES islands (id) ON DELETE SET NULL,
      actor            uuid REFERENCES characters (id) ON DELETE SET NULL,
      content_version  text NOT NULL,
      details          jsonb NOT NULL DEFAULT '{}',
      occurred_at      timestamptz NOT NULL
    );
    CREATE INDEX ledger_entries_occurred ON ledger_entries (occurred_at);

    CREATE TABLE ledger_lines (
      entry_id    uuid NOT NULL REFERENCES ledger_entries (id) ON DELETE CASCADE,
      account_id  uuid NOT NULL REFERENCES currency_accounts (id),
      delta       bigint NOT NULL CHECK (delta <> 0),
      PRIMARY KEY (entry_id, account_id)
    );
    CREATE INDEX ledger_lines_account ON ledger_lines (account_id);

    CREATE FUNCTION ledger_entry_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (SELECT coalesce(sum(delta), 0) FROM ledger_lines WHERE entry_id = NEW.entry_id) <> 0 THEN
        RAISE EXCEPTION 'ledger entry % is not balanced', NEW.entry_id USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER ledger_lines_balanced AFTER INSERT OR UPDATE ON ledger_lines
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_entry_balanced();
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    DROP TABLE ledger_lines;
    DROP FUNCTION ledger_entry_balanced();
    DROP TABLE ledger_entries;
    DROP TABLE currency_accounts;
  `.execute(db);
}
