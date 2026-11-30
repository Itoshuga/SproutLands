// Lot 1.2, part 2: the same inventory panel in HTML/CSS and in the PixiJS canvas, over the island.
// Usage: pnpm assets:build && pnpm --filter @cozy/spike-rendering measure:ui
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type CDPSession, chromium } from 'playwright';
import { createServer } from 'vite';
import type { FrameStats } from '../src/harness.ts';
import { crispness } from './crispness.ts';

const spikeRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const outDir = `${repoRoot}build/spikes/rendering`;
const UI_SCALE = 3;
const PANEL_TITLE = { top: 8, height: 18 }; // source pixels, see ui-model.ts

if (!existsSync(`${repoRoot}build/assets/atlas.json`)) {
  console.error('build/assets/atlas.json is missing: run `pnpm assets:build` first.');
  process.exit(1);
}

type Metrics = Record<string, number>;
/** Cumulative main-thread metrics of one CDP session (Performance.enable must have been sent on it). */
async function mainThreadMetrics(session: CDPSession): Promise<Metrics> {
  const { metrics } = (await session.send('Performance.getMetrics')) as { metrics: { name: string; value: number }[] };
  return Object.fromEntries(metrics.map((m) => [m.name, m.value]));
}

const server = await createServer({ root: spikeRoot, configFile: `${spikeRoot}vite.config.ts`, logLevel: 'warn' });
await server.listen();
const base = server.resolvedUrls?.local[0] ?? 'http://localhost:5179/';
const browser = await chromium.launch({
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-precise-memory-info'],
});
const results: Record<string, unknown>[] = [];
try {
  for (const ui of ['none', 'dom', 'canvas'] as const) {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}pixi.html?zoom=4&entities=100&ui=${ui}&uiScale=${UI_SCALE}`);
    await page.waitForFunction(
      (mode) => window.spike !== undefined && (mode === 'none' || window.spike.ui !== undefined),
      ui,
    );

    // Keyboard navigation: 3 x right then 1 x down must select slot 3 + 6 = 9.
    let navigation: Record<string, unknown> = {};
    if (ui !== 'none') {
      for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown']) await page.keyboard.press(key);
      navigation = await page.evaluate(() => ({
        selected: window.spike?.ui?.selected(),
        focusedLabel: document.activeElement?.getAttribute('aria-label') ?? null,
      }));
      navigation['accessibleButtons'] = await page.getByRole('button').count();
    }

    // Main-thread cost while the selection changes 10 times per second, CPU throttled 4x.
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Performance.enable');
    await page.waitForTimeout(2000);
    const before = await mainThreadMetrics(cdp);
    const measuring = page.evaluate(() => window.spike?.measure(10000));
    for (let i = 0; i < 98; i++) {
      await page.keyboard.press(i % 2 === 0 ? 'ArrowRight' : 'ArrowLeft');
      await page.waitForTimeout(100);
    }
    const stats = (await measuring) as FrameStats;
    const after = await mainThreadMetrics(cdp);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const perFrame = (name: string): number =>
      Math.round((((after[name] ?? 0) - (before[name] ?? 0)) * 1000 * 1000) / Math.max(1, stats.frames)) / 1000;

    // Sharpness of the panel and of its title text, at the UI scale.
    let sharpness: Record<string, unknown> = {};
    if (ui !== 'none') {
      await page.evaluate(() => window.spike?.setFrozen(true));
      await page.waitForTimeout(300);
      const rect = await page.evaluate(() => window.spike?.ui?.rect());
      if (!rect) throw new Error('UI rect unavailable');
      const panel = await page.screenshot({ clip: rect });
      writeFileSync(`${(mkdirSync(outDir, { recursive: true }), outDir)}/ui-${ui}-panel.png`, panel);
      const title = await page.screenshot({
        clip: {
          x: rect.x,
          y: rect.y + PANEL_TITLE.top * UI_SCALE,
          width: rect.width,
          height: PANEL_TITLE.height * UI_SCALE,
        },
      });
      sharpness = { panel: crispness(panel, UI_SCALE), title: crispness(title, UI_SCALE) };
    }

    results.push({
      ui,
      frames: { fps: stats.fps, over20Ms: stats.over20Ms, p99IntervalMs: stats.p99Ms, heapMb: stats.heapMb },
      mainThreadMsPerFrame: {
        task: perFrame('TaskDuration'),
        script: perFrame('ScriptDuration'),
        recalcStyle: perFrame('RecalcStyleDuration'),
        layout: perFrame('LayoutDuration'),
      },
      navigation,
      sharpness,
      errors,
    });
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/ui-results.json`, `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
