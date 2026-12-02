// `pnpm --filter @cozy/perf run profile [software|hardware] [width]x[height] -- [--cpu N] [--without crops,objects,drops]`:
// a CPU profile of the real game client in the conditions of the client probe (the largest island, seven bots
// walking, the player walking around), to find where the frame's work goes when a budget is exceeded (lot
// 3.9). Prints the frame times over 10 s, then the functions that take the most time on the page's main
// thread, and writes the full profile to build/perf/client.cpuprofile (Performance panel of Chromium's
// developer tools). `--without` leaves parts of the island out, to tell their cost; `--cpu 4` slows the CPU
// down as the probe does on the hardware GPU. The options go after `--`: pnpm takes `--cpu` for one of its own.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { Bot } from '../src/bots.ts';
import { startHarness } from '../src/game-harness.ts';

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const without = (option('--without')?.split(',') ?? []) as ('crops' | 'objects' | 'drops')[];
const cpu = Number(option('--cpu') ?? 1);
const [mode = 'software', size = '1920x1080'] = args.filter(
  (arg, i) => !arg.startsWith('--') && !args[i - 1]?.startsWith('--'),
);
const [width = 1920, height = 1080] = size.split('x').map(Number);
const ARGS =
  mode === 'software'
    ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'];
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const clientRoot = `${repoRoot}apps/client/`;
const button = (name: string): string => `#a11y button:not([hidden]):text-is("${name}")`;

interface ProfileNode {
  readonly id: number;
  readonly callFrame: { functionName: string; url: string; lineNumber: number };
  readonly hitCount?: number;
}
interface Profile {
  readonly nodes: readonly ProfileNode[];
  readonly samples: readonly number[];
  readonly timeDeltas: readonly number[];
}

const harness = await startHarness({ islands: 1, visitorsPerIsland: 7, graceMs: 60_000, without });
const bots: Bot[] = [];
const server = await createServer({
  root: clientRoot,
  configFile: `${clientRoot}vite.config.ts`,
  logLevel: 'warn',
  server: {
    port: 0,
    hmr: false,
    watch: null,
    proxy: {
      '/game': { target: `http://127.0.0.1:${harness.port}`, ws: true, rewrite: (path) => path.replace(/^\/game/, '') },
    },
  },
});
const browser = await chromium.launch({ args: ARGS });
try {
  const island = harness.islands[0];
  if (!island) throw new Error('no island');
  for (const visitor of island.visitors) {
    const bot = new Bot(`http://127.0.0.1:${harness.port}`);
    await bot.join(island.islandId, await harness.ticket(visitor.accountId, island.islandId));
    bot.walk();
    bots.push(bot);
  }
  await server.listen();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const player = {
    characterId: island.owner.characterId,
    characterName: island.owner.characterName,
    islandId: island.islandId,
    islandName: island.islandName,
  };
  await page.route('**/api/me', (route) =>
    route.fulfill({ json: { signedIn: true, email: 'p@example.invalid', player } }),
  );
  await page.route('**/api/game/ticket', async (route) =>
    route.fulfill({ json: { ticket: await harness.ticket(island.owner.accountId, island.islandId) } }),
  );
  await page.goto(server.resolvedUrls?.local[0] ?? '');
  for (const name of ['Jouer', 'Entrer sur l’île']) {
    await page.waitForSelector(button(name), { state: 'attached', timeout: 60_000 });
    await page.focus(button(name));
    await page.keyboard.press('Enter');
  }
  await page.waitForSelector(button('Menu'), { state: 'attached', timeout: 30_000 });
  // The probe's loop: right, down, left running, up.
  const legs = [
    { key: 'KeyD', ms: 1500 },
    { key: 'KeyS', ms: 1000 },
    { key: 'KeyA', ms: 1500, run: true },
    { key: 'KeyW', ms: 1000 },
  ];
  const walking = { stop: false };
  const walk = (async () => {
    for (let i = 0; !walking.stop; i++) {
      const leg = legs[i % legs.length];
      if (!leg) continue;
      if (leg.run) await page.keyboard.down('ShiftLeft');
      await page.keyboard.down(leg.key);
      await page.waitForTimeout(leg.ms);
      await page.keyboard.up(leg.key);
      if (leg.run) await page.keyboard.up('ShiftLeft');
    }
  })();
  const cdpThrottle = await page.context().newCDPSession(page);
  await cdpThrottle.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await page.waitForTimeout(4000);
  // Frame times first, without the profiler (it slows the page down).
  const frames = await page.evaluate(() =>
    (
      window as unknown as { __cozyFrames?: { measure(ms: number): Promise<Record<string, number>> } }
    ).__cozyFrames?.measure(10_000),
  );
  console.log(
    `frames (${mode} ${width}×${height}, CPU ×${cpu}${without.length ? `, without ${without.join(' and ')}` : ''}): ` +
      JSON.stringify(
        Object.fromEntries(
          ['fps', 'medianMs', 'p99Ms', 'over20Ms', 'workMedianMs', 'workP99Ms', 'drawCallsPerFrame'].map((k) => [
            k,
            frames?.[k],
          ]),
        ),
      ),
  );
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  await cdp.send('Profiler.start');
  await page.waitForTimeout(6000);
  const { profile } = (await cdp.send('Profiler.stop')) as unknown as { profile: Profile };
  walking.stop = true;
  await walk;
  mkdirSync(`${repoRoot}build/perf`, { recursive: true });
  writeFileSync(`${repoRoot}build/perf/client.cpuprofile`, JSON.stringify(profile));

  // Self time per function (sampled), the idle and program buckets left out.
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map<string, number>();
  let total = 0;
  profile.samples.forEach((id, i) => {
    const node = byId.get(id);
    const ms = (profile.timeDeltas[i] ?? 0) / 1000;
    if (!node) return;
    const { functionName, url, lineNumber } = node.callFrame;
    if (functionName === '(idle)' || functionName === '(program)') return;
    const where = url
      ? `${url.replace(/^.*\/(node_modules\/\.vite\/deps|src)\//, '$1/').split('?')[0]}:${lineNumber + 1}`
      : '';
    const key = `${functionName || '(anonymous)'} ${where}`;
    self.set(key, (self.get(key) ?? 0) + ms);
    total += ms;
  });
  console.log(`${mode} ${width}×${height}: ${total.toFixed(0)} ms of main-thread work in 6 s (idle left out)`);
  for (const [key, ms] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 30))
    console.log(`${ms.toFixed(1).padStart(8)} ms  ${key}`);
} finally {
  await Promise.all(bots.map((bot) => bot.leave()));
  await browser.close();
  await server.close();
  await harness.close();
}
