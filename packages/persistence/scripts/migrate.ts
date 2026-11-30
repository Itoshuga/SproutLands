// `pnpm db:migrate`: applies pending migrations to DATABASE_URL, then prints every migration's status.
import { createDatabase, migrateToLatest, migrator } from '../src/index.ts';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is required (see .env.example)');
const db = createDatabase(url);
try {
  const applied = await migrateToLatest(db);
  console.log(applied.length > 0 ? `Applied: ${applied.join(', ')}` : 'Database already up to date.');
  for (const m of await migrator(db).getMigrations()) {
    console.log(`  ${m.executedAt ? '✔' : '·'} ${m.name}${m.executedAt ? ` (${m.executedAt.toISOString()})` : ''}`);
  }
} finally {
  await db.destroy();
}
