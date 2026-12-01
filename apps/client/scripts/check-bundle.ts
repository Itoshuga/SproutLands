// `pnpm --filter @cozy/client check:bundle`, after `build`: fails if the player bundle contains a server
// secret or server-side code (lot 1.7, CLAUDE.md §14). Runs in CI (patterns) and locally, where the
// real secret values of .env are also searched for.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const TEXT = new Set(['.js', '.mjs', '.css', '.html', '.json', '.map', '.txt', '.svg', '.md']);
/** Libraries the players' bundle is known to hold: their licence notices must ship with it (D-19). */
const NOTICES = ['pixi.js', '@colyseus/sdk', 'zod'];

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : TEXT.has(extname(name)) ? [path] : [];
  });

const PATTERNS: [string, RegExp][] = [
  ['server environment variable name', /\b(AUTH_SECRET|DATABASE_URL)\b/],
  ['database connection string', /postgres(ql)?:\/\/[^\s"'`]+@/i],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Brevo API key', /xkeysib-[A-Za-z0-9]{20,}/],
  ['e-mail provider variable name', /\bBREVO_API_KEY\b/],
  ['server-side library', /\b(better-auth|@better-auth\/|kysely|pg-pool|@cozy\/(auth|persistence))\b/],
];

const secretValues = (): [string, string][] => {
  const values: [string, string][] = [];
  const auth = process.env['AUTH_SECRET'];
  if (auth && auth.length >= 8) values.push(['AUTH_SECRET value', auth]);
  const brevo = process.env['BREVO_API_KEY'];
  if (brevo && brevo.length >= 8) values.push(['BREVO_API_KEY value', brevo]);
  const db = process.env['DATABASE_URL'];
  if (db) {
    const password = decodeURIComponent(new URL(db).password);
    if (password.length >= 6) values.push(['database password', password]);
  }
  return values;
};

let checked: string[];
try {
  checked = files(dist);
} catch {
  console.error('apps/client/dist is missing: run `pnpm --filter @cozy/client build` first');
  process.exit(1);
}
const problems: string[] = [];
const secrets = secretValues();
for (const file of checked) {
  const text = readFileSync(file, 'utf8');
  for (const [label, pattern] of PATTERNS) if (pattern.test(text)) problems.push(`${relative(dist, file)}: ${label}`);
  for (const [label, value] of secrets) if (text.includes(value)) problems.push(`${relative(dist, file)}: ${label}`);
}
if (checked.length === 0) problems.push('no text file in the bundle: the build produced nothing to check');
// The licence notices of the bundled libraries (decision D-19): present, and naming the main ones.
try {
  const notices = readFileSync(join(dist, 'licenses.md'), 'utf8');
  for (const library of NOTICES)
    if (!notices.includes(library)) problems.push(`licenses.md: no licence notice for ${library}`);
} catch {
  problems.push('licenses.md is missing: the build must emit the licences of the bundled libraries');
}
if (problems.length > 0) {
  console.error(`Client bundle check failed:\n  - ${problems.join('\n  - ')}`);
  process.exitCode = 1;
} else {
  console.log(
    `Client bundle check: ${checked.length} files, no secret and no server code` +
      (secrets.length > 0 ? ` (including the ${secrets.length} local secret values)` : ' (patterns only: no .env)'),
  );
}
