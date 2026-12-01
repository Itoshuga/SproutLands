// The screens that need no server (lot 3.8), photographed at several window sizes: the title, the settings
// (both pages), the credits, and the bag, workbench and chest panels alone (the development sandbox, with
// made-up contents). The chest is also driven with the mouse: a drag, a click, a half drag, a drop
// nowhere. Fails on a text the game cannot draw or that overflows its box, on any browser error, and on a
// move other than expected. Usage: pnpm --filter @cozy/client screens (pictures in build/client/screens/).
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

interface Move {
  readonly from: number;
  readonly to: number;
  readonly qty: number;
}

/** The chest sandbox, with the mouse (slots: the bag's 0 to 31, then the chest's from 32). */
async function driveChest(page: Page): Promise<void> {
  const centre = (i: number): Promise<{ x: number; y: number }> =>
    page.evaluate(
      (slot) => (window as unknown as { __sandboxSlot: (i: number) => { x: number; y: number } }).__sandboxSlot(slot),
      i,
    );
  const drag = async (from: number, to: { x: number; y: number }): Promise<void> => {
    const start = await centre(from);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 10, start.y + 10, { steps: 3 });
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(100);
  };
  await drag(6, await centre(32 + 5)); // the planks onto the chest's sixth slot
  const stone = await centre(7);
  await page.mouse.click(stone.x, stone.y); // a click: the stones across, onto the chest's stones
  await page.keyboard.down('Shift');
  await drag(4, await centre(20)); // half of the seeds, to another slot of the bag
  await page.keyboard.up('Shift');
  await drag(5, { x: 5, y: 5 }); // the logs dropped outside the panel: nothing moves
  await page.screenshot({ path: `${outDir}/chest-driven.png` });
  const moves = await page.evaluate(() => (window as unknown as { __sandboxMoves: Move[] }).__sandboxMoves);
  const expected: Move[] = [
    { from: 6, to: 37, qty: 20 },
    { from: 7, to: 34, qty: 5 },
    { from: 4, to: 20, qty: 6 },
  ];
  if (JSON.stringify(moves) !== JSON.stringify(expected))
    problems.push(`chest moves: ${JSON.stringify(moves)}, expected ${JSON.stringify(expected)}`);
}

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
    for (const panel of ['bag', 'workbench', 'chest']) {
      await page.goto(`http://127.0.0.1:${port}/?sandbox=${panel}`);
      await page.waitForFunction(() => '__sandboxMoves' in window, undefined, { timeout: 30_000 });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${outDir}/${tag}-${panel}.png` });
    }
    if (size.width === 1920) await driveChest(page);
    await page.close();
  }
  if (problems.length > 0) throw new Error(`Problems:\n  - ${problems.join('\n  - ')}`);
  console.log(
    `Screens drawn at ${SIZES.map((s) => `${s.width}×${s.height}`).join(', ')}, chest driven by drag and click: ${outDir}`,
  );
} finally {
  await browser.close();
  await vite.close();
}
