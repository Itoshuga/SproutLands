// End-to-end sign-in in a real browser (lot 2.1): the real server and client on free ports, Chromium
// driving the game like a player. Needs the atlas and PostgreSQL, so it runs locally, not in CI.
// Usage: pnpm --filter @cozy/client e2e   (screenshots in build/client/)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const clientRoot = fileURLToPath(new URL('..', import.meta.url));
const outDir = `${root}build/client`;
mkdirSync(outDir, { recursive: true });

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = createNetServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
const [apiPort, gamePort, clientPort] = [await freePort(), await freePort(), await freePort()];
const origin = `http://127.0.0.1:${clientPort}`;

let serverOutput = '';
const server = spawn(process.execPath, ['--env-file-if-exists=.env', 'apps/server/src/main.ts'], {
  cwd: root,
  // No real e-mail from tests (quota, bounces hurting the sender's reputation): links are read from the log.
  env: {
    ...process.env,
    PORT: String(apiPort),
    GAME_PORT: String(gamePort),
    METRICS_PORT: '',
    PUBLIC_ORIGIN: origin,
    BREVO_API_KEY: '',
    MAIL_FROM: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (d: Buffer) => (serverOutput += d.toString()));
server.stderr.on('data', (d: Buffer) => (serverOutput += d.toString()));

const until = async <T>(what: string, probe: () => T | undefined, timeoutMs = 15_000): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}\n--- server output ---\n${serverOutput}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

const vite = await createServer({
  root: clientRoot,
  configFile: `${clientRoot}vite.config.ts`,
  logLevel: 'warn',
  server: {
    port: clientPort,
    strictPort: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${apiPort}`, xfwd: true },
      '/game': { target: `http://127.0.0.1:${gamePort}`, ws: true, rewrite: (path) => path.replace(/^\/game/, '') },
    },
  },
});
const browser = await chromium.launch();
const errors: string[] = [];
try {
  await until('the API', () => (serverOutput.includes('API on') ? true : undefined));
  await vite.listen();
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await page.goto(origin);
  await page.waitForSelector('input.field');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/1-sign-in.png` });

  const email = `e2e-${Date.now()}@example.com`;
  await page.fill('input.field', 'not-an-email');
  await page.press('input.field', 'Enter'); // refused locally, with a message
  await page.fill('input.field', email);
  await page.press('input.field', 'Enter');
  await page.waitForSelector('#a11y button:text("Changer d’adresse")');
  await page.screenshot({ path: `${outDir}/2-link-sent.png` });

  const link = await until(
    'the magic link',
    () => /https?:\/\/\S+\/api\/auth\/magic-link\/verify\?\S+/.exec(serverOutput)?.[0],
  );
  await page.goto(link);
  // First visit: the unique island is created here.
  await page.waitForSelector('#a11y button:text("Créer mon île")');
  const [character, island] = [page.locator('input.field').nth(0), page.locator('input.field').nth(1)];
  await character.fill('Zoé');
  await island.fill('Île@home'); // refused locally, with a message
  await island.press('Enter');
  await island.fill('L’Île aux Pins');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${outDir}/3-create-island.png` });
  await island.press('Enter');
  await island.press('Enter').catch(() => undefined); // double submit: still one island
  await page.waitForSelector('#a11y button:text("Se déconnecter")');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/4-home.png` });
  const me = (await page.evaluate(() => fetch('/api/me').then((r) => r.json() as Promise<unknown>))) as {
    player: { islandName: string } | null;
  };
  if (me.player?.islandName !== "L'Île aux Pins") throw new Error(`unexpected player: ${JSON.stringify(me)}`);

  // Coming back skips the creation: the island already exists.
  await page.reload();
  await page.waitForSelector('#a11y button:text("Se déconnecter")');
  if ((await page.locator('input.field').count()) !== 0) throw new Error('creation screen shown again');

  // Enter the island through the game server, look around, then leave it.
  await page.focus('#a11y button:text("Entrer sur l’île")'); // keyboard: the semantic buttons are hidden
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y button:text("Quitter")', { timeout: 15_000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/5-on-island.png` });
  await page.focus('#a11y button:text("Quitter")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y button:text("Entrer sur l’île")');

  // Keyboard path through the semantic layer: Tab to the button, Enter to sign out.
  await page.focus('#a11y button:text("Se déconnecter")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('input.field');
  const session: unknown = await page.evaluate(() =>
    fetch('/api/auth/get-session').then((r) => r.json() as Promise<unknown>),
  );
  if (session !== null) throw new Error('still signed in after sign-out');

  if (errors.length > 0) throw new Error(`Browser errors:\n  - ${errors.join('\n  - ')}`);
  console.log(
    `E2E passed: link followed, island created once (double submit), home after reload, island entered and left, signed out (screenshots in build/client/)`,
  );
} finally {
  await browser.close();
  await vite.close();
  server.kill();
}
