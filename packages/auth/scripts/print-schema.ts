// Prints the SQL Better Auth expects for our configuration, computed against an empty schema. Used to
// write (and, on library upgrades, review) the versioned migration of the auth tables.
// Usage: pnpm --filter @cozy/auth schema
import { randomUUID } from 'node:crypto';
import { createDatabase } from '@cozy/persistence';
import { getMigrations } from 'better-auth/db/migration';
import { sql } from 'kysely';
import { authOptions } from '../src/auth.ts';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is required');
const schema = `schema_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const admin = createDatabase(url);
await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
const db = createDatabase(url, schema);
try {
  const options = authOptions({
    db,
    baseURL: 'http://127.0.0.1',
    secret: 'x'.repeat(32),
    mailer: { sendMagicLink: () => Promise.resolve() },
  });
  const { compileMigrations } = await getMigrations(options);
  console.log(await compileMigrations());
} finally {
  await db.destroy();
  await sql`DROP SCHEMA ${sql.id(schema)} CASCADE`.execute(admin);
  await admin.destroy();
}
