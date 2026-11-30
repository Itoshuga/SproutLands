// Client budgets: frame times and memory in Chromium at 1920×1080 with the CPU throttled ×4 (architecture
// §15, control level 1). Until the game client exists (phase 2), it measures the PixiJS rendering spike:
// the 10 × 10 island, animated water and 100 animated entities.
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { type Probe, round } from '../probe.ts';

const WARMUP_MS = 2_000;
const MEASURE_MS = 10_000;
const CPU_THROTTLING = 4;

interface SpikeFrameStats {
  frames: number;
  fps: number;
  medianMs: number;
  p99Ms: number;
  workP99Ms: number;
  over20Ms: number;
  drawCallsPerFrame: number;
  heapMb: number | null;
}

// Real GPU of the machine, and software rendering: SwiftShader draws WebGL on the CPU, slower than an
// integrated GPU, as a pessimistic stand-in for the office PC we do not have (decision D-11).
const HARDWARE_GPU = ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-precise-memory-info'];
const SOFTWARE_GPU = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info'];

async function measure(
  url: string,
  args: string[],
  cpuThrottling: number,
): Promise<{ stats: SpikeFrameStats; renderer: string }> {
  const browser = await chromium.launch({ args });
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => window.spike !== undefined, undefined, { timeout: 30_000 });
    const renderer = await page.evaluate(() => window.spike?.renderer ?? '?');
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottling });
    await page.waitForTimeout(WARMUP_MS);
    const stats = (await page.evaluate((ms) => window.spike?.measure(ms), MEASURE_MS)) as SpikeFrameStats | undefined;
    if (!stats || errors.length > 0) throw new Error(`rendering spike failed: ${errors.join('; ') || 'no API'}`);
    return { stats, renderer };
  } finally {
    await browser.close();
  }
}

export const clientProbe: Probe = {
  name: 'client',
  budgets: [
    'client.frame.p50',
    'client.frame.p99',
    'client.work.p99',
    'client.frame.p99.softwareGpu',
    'client.memory',
    'client.initialLoad',
  ],
  requires: 'atlas construit (`pnpm assets:build`, packs sous licence)',
  async run(repoRoot) {
    const atlasPath = `${repoRoot}build/assets/atlas.json`;
    if (!existsSync(atlasPath)) throw new Error('build/assets/atlas.json is missing: run `pnpm assets:build` first');
    const atlas = JSON.parse(readFileSync(atlasPath, 'utf8')) as { width: number; height: number };
    const textureMb = (atlas.width * atlas.height * 4) / 1048576;

    const spikeRoot = `${repoRoot}spikes/rendering/`;
    const server = await createServer({
      root: spikeRoot,
      configFile: `${spikeRoot}vite.config.ts`,
      logLevel: 'warn',
      server: { port: 20000 + Math.floor(Math.random() * 20000), strictPort: false },
    });
    await server.listen();
    const url = `${server.resolvedUrls?.local[0] ?? ''}pixi.html?zoom=4&entities=100&lowres=1`; // ADR 0011: world at source-pixel resolution
    try {
      const { stats, renderer } = await measure(url, HARDWARE_GPU, CPU_THROTTLING);
      const software = await measure(url, SOFTWARE_GPU, 1);
      const source = 'essai de rendu PixiJS (île 10 × 10, 100 entités, basse résolution), CPU ×4';
      return {
        measurements: {
          'client.frame.p50': { value: stats.medianMs, source },
          'client.frame.p99': { value: stats.p99Ms, source, note: `${stats.over20Ms} frames > 20 ms` },
          'client.work.p99': { value: stats.workP99Ms, source },
          'client.frame.p99.softwareGpu': {
            value: software.stats.p99Ms,
            source: 'essai de rendu PixiJS (basse résolution), rendu GPU logiciel SwiftShader, CPU ×1',
            note: `médiane ${software.stats.medianMs} ms ; ${software.stats.over20Ms} frames > 20 ms`,
          },
          ...(stats.heapMb === null
            ? {}
            : {
                'client.memory': {
                  value: stats.heapMb + textureMb,
                  source,
                  note: `tas ${round(stats.heapMb)} Mo + textures ${round(textureMb)} Mo`,
                },
              }),
        },
        notMeasured: {
          'client.initialLoad':
            'aucun client joueur avant la phase 2 ; le poids de l’essai ne serait pas représentatif',
          ...(stats.heapMb === null ? { 'client.memory': 'API mémoire indisponible dans ce navigateur' } : {}),
        },
        details: {
          measureMs: MEASURE_MS,
          textureMb: round(textureMb),
          hardwareGpu: { renderer, cpuThrottling: CPU_THROTTLING, ...stats },
          softwareGpu: { renderer: software.renderer, cpuThrottling: 1, ...software.stats },
        },
      };
    } finally {
      await server.close();
    }
  },
};

declare global {
  interface Window {
    spike?: { renderer: string; measure(durationMs: number): Promise<unknown> };
  }
}
