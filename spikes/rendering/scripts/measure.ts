// Runs the rendering spike in Chromium and writes the measurements to build/spikes/rendering/.
// Usage: pnpm assets:build && pnpm --filter @cozy/spike-rendering measure
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodePng } from '@cozy/image-io';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import type { FrameStats } from '../src/harness.ts';

const spikeRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const outDir = `${repoRoot}build/spikes/rendering`;
const VIEWPORT = { width: 1920, height: 1080 };
const WARMUP_MS = 2000;
const MEASURE_MS = 10000;

if (!existsSync(`${repoRoot}build/assets/atlas.json`)) {
  console.error('build/assets/atlas.json is missing: run `pnpm assets:build` first.');
  process.exit(1);
}

/** Share of zoom x zoom screen blocks that are not one flat colour, at the best grid alignment. */
function crispness(png: Buffer, zoom: number): { nonUniformBlocks: number; offset: [number, number] } {
  const { width, height, rgba } = decodePng(png);
  const pixel = (x: number, y: number): number => {
    const i = (y * width + x) * 4;
    return ((rgba[i] ?? 0) << 16) | ((rgba[i + 1] ?? 0) << 8) | (rgba[i + 2] ?? 0);
  };
  let best = { nonUniformBlocks: 1, offset: [0, 0] as [number, number] };
  for (let oy = 0; oy < zoom; oy++) {
    for (let ox = 0; ox < zoom; ox++) {
      let blocks = 0;
      let mixed = 0;
      for (let by = oy; by + zoom <= height; by += zoom) {
        for (let bx = ox; bx + zoom <= width; bx += zoom) {
          blocks++;
          const first = pixel(bx, by);
          outer: for (let y = by; y < by + zoom; y++) {
            for (let x = bx; x < bx + zoom; x++) {
              if (pixel(x, y) !== first) {
                mixed++;
                break outer;
              }
            }
          }
        }
      }
      const share = mixed / blocks;
      if (share < best.nonUniformBlocks) best = { nonUniformBlocks: Math.round(share * 1e6) / 1e6, offset: [ox, oy] };
    }
  }
  return best;
}

async function open(page: Page, url: string): Promise<{ engine: string; renderer: string }> {
  await page.goto(url);
  await page.waitForFunction(() => window.spike !== undefined, undefined, { timeout: 30000 });
  return page.evaluate(() => ({ engine: window.spike?.engine ?? '?', renderer: window.spike?.renderer ?? '?' }));
}

async function frames(page: Page, cpuRate: number): Promise<FrameStats> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });
  await page.waitForTimeout(WARMUP_MS);
  const stats = await page.evaluate((ms) => window.spike?.measure(ms), MEASURE_MS);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  if (!stats) throw new Error('Spike API unavailable');
  return stats;
}

const server = await createServer({ root: spikeRoot, configFile: `${spikeRoot}vite.config.ts`, logLevel: 'warn' });
await server.listen();
const base = server.resolvedUrls?.local[0] ?? 'http://localhost:5179/';
const browser = await chromium.launch({
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-precise-memory-info'],
});
const results: Record<string, unknown>[] = [];
try {
  for (const engine of ['phaser', 'pixi']) {
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });

    const info = await open(page, `${base}${engine}.html?zoom=4&entities=100`);
    console.log(`${info.engine} on ${info.renderer}`);
    const cpu1 = await frames(page, 1);
    const cpu4 = await frames(page, 4);
    await open(page, `${base}${engine}.html?zoom=4&entities=1000`);
    const stress = await frames(page, 4);

    const sharpness: Record<string, unknown> = {};
    for (const zoom of [2, 3, 4, 5, 6]) {
      await open(page, `${base}${engine}.html?zoom=${zoom}&entities=100`);
      await page.evaluate(() => window.spike?.setFrozen(true));
      await page.waitForTimeout(500);
      const shot = await page.screenshot({ type: 'png' });
      if (zoom === 4) writeFileSync(`${(mkdirSync(outDir, { recursive: true }), outDir)}/${engine}-zoom4.png`, shot);
      sharpness[`x${zoom}`] = crispness(shot, zoom);
    }
    results.push({ ...info, cpu1, cpu4, stress1000cpu4: stress, sharpness, errors });
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}

mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/results.json`, `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
