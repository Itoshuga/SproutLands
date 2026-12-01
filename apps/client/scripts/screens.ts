// The screens that need no server (lot 3.8), photographed at several window sizes: the title, the settings
// (both pages) and the credits. Fails on a text the game cannot draw or that overflows its box, and on any
// browser error. Usage: pnpm --filter @cozy/client screens (pictures in build/client/screens/).
import { mkdirSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const clientRoot = fileURLToPath(new URL('..', import.meta.url));
const outDir = `${root}build/client/screens`;
mkdirSync(outDir, { recursive: true });

/** Common window sizes, from a small laptop to 1440p: interface scales 1 to 4. */
const SIZES = [
  { width: 1024, height: 600 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
] as const;

const port = await new Promise<number>((resolve) => {
  const probe = createNetServer().listen(0, '127.0.0.1', () => {
    const address = probe.address();
    probe.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
  });
});
const vite = await createServer({
  root: clientRoot,
  configFile: `${clientRoot}vite.config.ts`,
  logLevel: 'warn',
  server: { port, strictPort: true, hmr: false, watch: null },
});
await vite.listen();
const browser = await chromium.launch();
const problems: string[] = [];

async function press(page: Page, name: string): Promise<void> {
  const button = `#a11y button:not([hidden])[aria-label="${name}"], #a11y button:not([hidden]):text-is("${name}")`;
  await page.waitForSelector(button, { state: 'attached', timeout: 10_000 });
  await page.focus(button);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
}

try {
  for (const size of SIZES) {
    const page = await browser.newPage({ viewport: size, reducedMotion: 'reduce' });
    const tag = `${size.width}x${size.height}`;
    page.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' || / cannot draw | overflows its /.test(m.text())) problems.push(`${tag}: ${m.text()}`);
    });
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForSelector('#a11y h1', { state: 'attached', timeout: 30_000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${outDir}/${tag}-title.png` });
    await press(page, 'Réglages');
    await page.screenshot({ path: `${outDir}/${tag}-settings.png` });
    await press(page, 'Touches');
    await page.screenshot({ path: `${outDir}/${tag}-keys.png` });
    await press(page, 'Retour');
    await press(page, 'Retour');
    await press(page, 'Crédits');
    await page.screenshot({ path: `${outDir}/${tag}-credits.png` });
    await page.close();
  }
  if (problems.length > 0) throw new Error(`Problems:\n  - ${problems.join('\n  - ')}`);
  console.log(`Screens drawn at ${SIZES.map((s) => `${s.width}×${s.height}`).join(', ')}: ${outDir}`);
} finally {
  await browser.close();
  await vite.close();
}
