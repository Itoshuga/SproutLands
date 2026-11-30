// Follow-up to the rendering spike (decision D-11): does rendering the world at source-pixel resolution,
// then enlarging the canvas by the zoom, keep the image identical while dividing the GPU fill by zoom²?
// Measured on the real GPU (CPU ×4) and with software rendering (SwiftShader, stand-in for an integrated
// GPU). Usage: pnpm assets:build && pnpm --filter @cozy/spike-rendering measure:lowres
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import type { FrameStats } from '../src/harness.ts';
import { crispness } from './crispness.ts';

const spikeRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const outDir = `${repoRoot}build/spikes/rendering`;
if (!existsSync(`${repoRoot}build/assets/atlas.json`)) throw new Error('Run `pnpm assets:build` first');

const GPUS = {
  hardware: { args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'], cpu: 4 },
  software: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], cpu: 1 },
} as const;

const server = await createServer({
  root: spikeRoot,
  configFile: `${spikeRoot}vite.config.ts`,
  logLevel: 'warn',
  server: { port: 20000 + Math.floor(Math.random() * 20000), strictPort: false },
});
await server.listen();
const base = server.resolvedUrls?.local[0] ?? '';
const results: Record<string, unknown> = {};
try {
  for (const [gpu, config] of Object.entries(GPUS)) {
    const browser = await chromium.launch({ args: [...config.args] });
    try {
      for (const lowRes of [false, true]) {
        const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
        const page = await context.newPage();
        await page.goto(`${base}pixi.html?zoom=4&entities=100${lowRes ? '&lowres=1' : ''}`);
        await page.waitForFunction(() => window.spike !== undefined, undefined, { timeout: 30_000 });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: config.cpu });
        await page.waitForTimeout(2_000);
        const stats = (await page.evaluate(() => window.spike?.measure(10_000))) as FrameStats;
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        await page.evaluate(() => window.spike?.setFrozen(true));
        await page.waitForTimeout(300);
        const shot = await page.screenshot({ type: 'png' });
        mkdirSync(outDir, { recursive: true });
        writeFileSync(`${outDir}/lowres-${gpu}-${lowRes ? 'low' : 'full'}.png`, shot);
        results[`${gpu}.${lowRes ? 'lowRes' : 'fullRes'}`] = {
          medianMs: stats.medianMs,
          p99Ms: stats.p99Ms,
          over20Ms: stats.over20Ms,
          workP99Ms: stats.workP99Ms,
          fps: stats.fps,
          nonUniform4x4Blocks: crispness(shot, 4).nonUniformBlocks,
        };
        await context.close();
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
writeFileSync(`${outDir}/lowres.json`, `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
