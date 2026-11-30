// `pnpm dev`: starts the API server and the game client together, with prefixed logs; Ctrl+C stops both.
// Checks the prerequisites first, so that a missing step gives a clear instruction instead of a crash.
import { type ChildProcess, execFileSync, spawn, type SpawnOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createConnection } from 'node:net';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
try {
  process.loadEnvFile(`${root}.env`);
} catch {
  // checked below
}

const problems: string[] = [];
if (!existsSync(`${root}.env`)) problems.push('No .env file: copy .env.example to .env and fill it in.');
if (!existsSync(`${root}build/assets/atlas.json`))
  problems.push('No atlas: run `pnpm assets:build` (needs the licensed packs in assets/).');
const database = process.env['DATABASE_URL'];
if (database) {
  const { hostname, port } = new URL(database);
  const reachable = await new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: hostname, port: Number(port || 5432) });
    socket.setTimeout(1500);
    socket.once('connect', () => resolve(socket.end() !== undefined));
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => resolve(socket.destroy() === undefined));
  });
  if (!reachable)
    problems.push('PostgreSQL does not answer: run `docker compose up -d --wait`, then `pnpm db:migrate`.');
}
if (problems.length > 0) {
  console.error(`Cannot start the game:\n  - ${problems.join('\n  - ')}`);
  process.exit(1);
}

const COLOURS = { server: '\x1b[36m', client: '\x1b[35m' } as const;
const children: ChildProcess[] = [];

function start(name: keyof typeof COLOURS, filter: string): void {
  // pnpm is a .cmd script on Windows, which needs a shell: pass one constant command line there.
  const command = `pnpm --filter ${filter} run dev`;
  const options: SpawnOptions = { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] };
  const child =
    process.platform === 'win32'
      ? spawn(command, { ...options, shell: true })
      : spawn('pnpm', ['--filter', filter, 'run', 'dev'], options);
  const prefix = `${COLOURS[name]}[${name}]\x1b[0m `;
  const forward = (target: NodeJS.WriteStream) => (chunk: Buffer) =>
    target.write(chunk.toString().replace(/^(?=.)/gm, prefix));
  child.stdout?.on('data', forward(process.stdout));
  child.stderr?.on('data', forward(process.stderr));
  child.on('exit', (code) => {
    console.log(`${prefix}exited (${code ?? 'signal'})`);
    stop(code ?? 0);
  });
  children.push(child);
}

let stopping = false;
function stop(code: number): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null || !child.pid) continue;
    // On Windows the shell wrapper does not forward signals: end the whole process tree.
    if (process.platform === 'win32')
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGINT');
  }
  process.exit(code);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

start('server', '@cozy/server');
start('client', '@cozy/client');
console.log('Game: http://127.0.0.1:5173 — sign-in links are printed by [server]. Ctrl+C stops everything.');
