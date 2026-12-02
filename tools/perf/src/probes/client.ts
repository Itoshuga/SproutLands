// Client budgets on the real game client (lot 2.6), in Chromium (architecture §15, decision D-15):
// - frames: the player on an island of the largest planned size (H-09) with seven bots walking around,
//   the player walking and running too (the camera scrolls); on the real GPU with the CPU throttled ×4 in
//   1080p and 1440p (the target: 60 frames per second), then with software WebGL (SwiftShader, the
//   pessimistic stand-in of an integrated GPU, D-11) in 720p and 1080p;
// - edges: nothing appears at the edges of the screen while walking across the modules (continuity of
//   consecutive frames, reduced motion, the bots gone);
// - memory: JavaScript heap kept after the measurement (garbage collected first) plus the atlas textures;
// - initial download: the production build, every byte until the title screen answers, compressed;
// - camera and terrain cache (lot 3.9): no jolt of the camera, no terrain texture made again while walking;
// - an extension's appearance (lot 4.3): the largest island less one module gets it through the game's
//   interface (menu, planner, confirmation); no frame longer than the frame budget from the confirmation
//   until the new land has appeared and the camera is back on the player; then, in the same page, the
//   edges check while walking across the new land and the neighbours drawn again.
// The game server and the bots are real (game-harness.ts); the HTTP API is answered by the probe (signed-in
// player, tickets straight from the database): sign-in is not what is measured.
import { existsSync, readFileSync } from 'node:fs';
import { brotliCompressSync, constants } from 'node:zlib';
import { chromium, type Page } from 'playwright';
import { build, createServer, preview } from 'vite';
import { Bot } from '../bots.ts';
import { type Harness, type PerfIsland, startHarness } from '../game-harness.ts';
import { type Probe, round } from '../probe.ts';

const WARMUP_MS = 5_000;
const MEASURE_MS = 15_000; // 900 frames: a p99 that one hitch of the machine does not decide
const CPU_THROTTLING = 4;
const FULL_HD = { width: 1920, height: 1080 };
const QHD = { width: 2560, height: 1440 };
const HD = { width: 1280, height: 720 };
const EDGES_MS = 5_000;

interface Viewport {
  readonly width: number;
  readonly height: number;
}

interface Continuity {
  frames: number;
  movingFrames: number;
  comparedPixels: number;
  transparentPixels: number;
  mismatchedPixels: number;
  cameraMaxStep: number;
  cameraJumps: number;
  cameraReversals: number;
  terrainCacheBuilds: number;
  terrainCacheRefreshes: number;
}

interface FrameStats {
  frames: number;
  fps: number;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  over20Ms: number;
  workMedianMs: number;
  workP99Ms: number;
  drawCallsPerFrame: number;
  heapMb: number | null;
}

interface IslandStats extends FrameStats {
  /** The heap still used once garbage is collected: what the game keeps, not what it has yet to free. */
  keptHeapMb: number | null;
}

/** The JavaScript heap the page keeps, garbage collected first (DevTools protocol). */
async function keptHeapMb(page: Page): Promise<number | null> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('HeapProfiler.collectGarbage');
    return await page.evaluate(() => {
      const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      return memory ? memory.usedJSHeapSize / 1048576 : null;
    });
  } finally {
    await cdp.detach();
  }
}

// Real GPU of the machine, and software rendering: SwiftShader draws WebGL on the CPU, slower than an
// integrated GPU, as a pessimistic stand-in for the office PC we do not have (decision D-11).
const HARDWARE_GPU = ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-precise-memory-info'];
const SOFTWARE_GPU = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info'];

const port = (): number => 20000 + Math.floor(Math.random() * 20000);

/** The player on the island, walking a loop (right, down, left running, up) until `walking.stop`. */
async function walkAround(page: Page, walking: { stop: boolean }): Promise<void> {
  const legs = [
    { key: 'KeyD', ms: 1500 },
    { key: 'KeyS', ms: 1000 },
    { key: 'KeyA', ms: 1500, run: true },
    { key: 'KeyW', ms: 1000 },
  ];
  for (let i = 0; !walking.stop; i++) {
    const leg = legs[i % legs.length];
    if (!leg) continue;
    if (leg.run) await page.keyboard.down('ShiftLeft');
    await page.keyboard.down(leg.key);
    await page.waitForTimeout(leg.ms);
    await page.keyboard.up(leg.key);
    if (leg.run) await page.keyboard.up('ShiftLeft');
  }
}

interface Run<T> {
  readonly args: string[];
  readonly cpuThrottling: number;
  readonly viewport: Viewport;
  readonly reducedMotion?: boolean;
  readonly screenshot?: string | undefined;
  /** The island entered (the harness's first by default). */
  readonly island?: PerfIsland | undefined;
  /** Whether the player walks around during the warm-up and the measure (by default). */
  readonly walk?: boolean;
  /** What is measured while the player walks around, after the warm-up. */
  measure(page: Page): Promise<T | undefined>;
}

/** A visible button of the semantic layer (hidden panels keep theirs, with the same names). */
const button = (name: string): string => `#a11y button:not([hidden]):text-is("${name}")`;

async function press(page: Page, name: string, timeout: number): Promise<void> {
  await page.waitForSelector(button(name), { state: 'attached', timeout });
  await page.focus(button(name));
  await page.keyboard.press('Enter');
}

/** The player enters the island, walks around while `run.measure` runs, then leaves on purpose. */
async function onIsland<T>(url: string, harness: Harness, run: Run<T>): Promise<{ result: T; renderer: string }> {
  const island = run.island ?? harness.islands[0];
  if (!island) throw new Error('no island');
  const browser = await chromium.launch({ args: run.args });
  try {
    const context = await browser.newContext({
      viewport: run.viewport,
      deviceScaleFactor: 1,
      reducedMotion: run.reducedMotion ? 'reduce' : 'no-preference',
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const player = {
      characterId: island.owner.characterId,
      characterName: island.owner.characterName,
      islandId: island.islandId,
      islandName: island.islandName,
    };
    await page.route('**/api/me', (route) =>
      route.fulfill({ json: { signedIn: true, email: 'perf@example.invalid', player } }),
    );
    await page.route('**/api/game/ticket', async (route) =>
      route.fulfill({ json: { ticket: await harness.ticket(island.owner.accountId, island.islandId) } }),
    );
    await page.goto(url);
    // The title screen first (lot 3.8), then home and the island; by keyboard: the semantic buttons are hidden.
    await press(page, 'Jouer', 60_000);
    await press(page, 'Entrer sur l’île', 30_000);
    await page.waitForSelector(button('Menu'), { state: 'attached', timeout: 30_000 });
    await page.waitForFunction(() => window.__cozyFrames !== undefined && window.__cozyContinuity !== undefined);
    const renderer = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      return gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '?';
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: run.cpuThrottling });
    const walking = { stop: run.walk === false };
    const walk = walkAround(page, walking);
    await page.waitForTimeout(WARMUP_MS);
    const result = await run.measure(page);
    walking.stop = true;
    await walk;
    if (run.screenshot) await page.screenshot({ path: run.screenshot }); // to check the picture by eye
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    // Leave on purpose (the game menu, lot 3.8): a dropped connection would keep the seat and refuse the next run.
    await press(page, 'Menu', 10_000);
    await press(page, 'Quitter l’île', 10_000);
    await page.waitForSelector(button('Entrer sur l’île'), { state: 'attached', timeout: 10_000 });
    if (result === undefined || errors.length > 0) {
      throw new Error(`game client failed: ${errors.join('; ') || 'no development probe'}`);
    }
    return { result, renderer };
  } finally {
    await browser.close();
  }
}

/** From the confirmation until the new land has appeared and the camera is back (fade, celebration). */
const APPEARANCE_MS = 3_500;

/**
 * Extends the island through the game's interface (the game menu, the planner on the only free place, the
 * question) and measures the frames from the confirmation on; checks that the module did arrive.
 */
async function extensionAppearance(page: Page): Promise<{ stats: FrameStats; added: string }> {
  const modules = (): Promise<readonly string[]> => page.evaluate(() => window.__cozyActions?.().modules ?? []);
  const before = await modules();
  await press(page, 'Menu', 10_000);
  await press(page, 'Agrandir l’île', 10_000);
  await press(page, 'Agrandir', 10_000);
  await page.waitForSelector(button('Oui, agrandir'), { state: 'attached', timeout: 10_000 });
  const measuring = page.evaluate((ms) => window.__cozyFrames?.measure(ms) as Promise<FrameStats>, APPEARANCE_MS);
  await press(page, 'Oui, agrandir', 10_000);
  const stats = await measuring;
  const after = await modules();
  const added = after.filter((key) => !before.includes(key));
  if (after.length !== before.length + 1 || added[0] === undefined)
    throw new Error(`extension: ${before.length} modules before, ${after.length} after`);
  return { stats, added: added[0] };
}

/**
 * Right after an extension, in the same page: the land just drawn again (the new module, its neighbours,
 * the foam) is checked frame by frame while the player walks across it, as for client.edges (reduced motion
 * from then on: the world is then a function of the camera). The player first heads for the new module;
 * the camera's view is sampled meanwhile, to show that the new land was indeed in the compared frames.
 */
async function edgesAfterExtension(
  page: Page,
  added: string,
): Promise<Continuity & { newLandInView: number; newLandSeenPx: number }> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const [mx = 0, my = 0] = added.split(',').map(Number);
  const span = 10 * 16; // a module, in source pixels
  // Towards the new module's centre (diagonally, should one way be blocked): positions are in 1/16 pixel.
  const body = await page.evaluate(() => window.__cozyPresence?.().predicted);
  const keys = body
    ? [(mx + 0.5) * span > body.x / 16 ? 'KeyD' : 'KeyA', (my + 0.5) * span > body.y / 16 ? 'KeyS' : 'KeyW']
    : [];
  for (const key of keys) await page.keyboard.down(key);
  await page.waitForTimeout(2_000);
  for (const key of keys) await page.keyboard.up(key);
  const walking = { stop: false };
  const walk = walkAround(page, walking);
  await page.waitForTimeout(WARMUP_MS);
  const measuring = page.evaluate((ms) => window.__cozyContinuity?.(ms) as Promise<Continuity> | undefined, EDGES_MS);
  // The part of the new module in view, sampled while the frames are compared.
  const seen: number[] = [];
  const sampling = { done: false };
  void measuring.finally(() => (sampling.done = true));
  while (!sampling.done) {
    const view = await page.evaluate(() => {
      const probe = window.__cozyPresence?.();
      return (
        probe && {
          ...probe.view,
          width: innerWidth / probe.zoom,
          height: innerHeight / probe.zoom,
        }
      );
    });
    if (view) {
      const width = Math.min(view.left + view.width, (mx + 1) * span) - Math.max(view.left, mx * span);
      const height = Math.min(view.top + view.height, (my + 1) * span) - Math.max(view.top, my * span);
      seen.push(Math.max(0, width) * Math.max(0, height));
    }
    await page.waitForTimeout(200);
  }
  const continuity = await measuring;
  walking.stop = true;
  await walk;
  if (!continuity) throw new Error('edges after the extension: no development probe');
  const inView = seen.filter((px) => px > 0).length;
  if (inView === 0) throw new Error('edges after the extension: the new module was never in view');
  return {
    ...continuity,
    newLandInView: Math.round((100 * inView) / seen.length),
    newLandSeenPx: Math.round(Math.max(...seen)),
  };
}

const COMPRESSIBLE = /javascript|css|json|html|svg|xml|text/;

/**
 * Bytes downloaded by the production build until its first screen answers, compressed as served: the title
 * screen since lot 3.8 (the sign-in screen before), with what starts loading behind it (the sounds).
 */
async function initialDownload(
  clientRoot: string,
  outDir: string,
): Promise<{ mb: number; files: { url: string; type: string; raw: number; compressed: number }[]; ms: number }> {
  // A real production build: the dev server started before set NODE_ENV=development for the whole
  // process, which would make this a development build (frame probe included, unminified).
  const nodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  await build({
    mode: 'production',
    root: clientRoot,
    configFile: `${clientRoot}vite.config.ts`,
    logLevel: 'warn',
    build: { outDir, emptyOutDir: true },
  });
  if (nodeEnv === undefined) delete process.env['NODE_ENV'];
  else process.env['NODE_ENV'] = nodeEnv;
  const server = await preview({
    root: clientRoot,
    configFile: `${clientRoot}vite.config.ts`,
    logLevel: 'warn',
    build: { outDir },
    preview: { host: '127.0.0.1', port: port(), strictPort: false },
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: FULL_HD });
    await page.route('**/api/me', (route) => route.fulfill({ json: { signedIn: false } }));
    const files: { url: string; type: string; raw: number; compressed: number }[] = [];
    const pending: Promise<void>[] = [];
    const unread: string[] = [];
    page.on('response', (response) => {
      if (response.url().includes('/api/')) return;
      pending.push(
        response.body().then(
          (body) => {
            const type = response.headers()['content-type'] ?? '';
            // Text is served compressed (brotli); PNG and Opus are compressed already.
            const compressed = COMPRESSIBLE.test(type)
              ? brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length
              : body.length;
            files.push({ url: new URL(response.url()).pathname, type, raw: body.length, compressed });
          },
          // A response not counted would make the download look lighter than it is: the probe says so.
          (error: unknown) => void unread.push(`${new URL(response.url()).pathname}: ${String(error)}`),
        ),
      );
    });
    // The sounds load behind the title screen, after it answers. "Network idle" alone does not wait for them:
    // it is reached once and for all if the network rested half a second earlier (while the atlas decodes),
    // and the sounds went uncounted. So every sound the index lists is awaited.
    const audioIndex = page.waitForResponse((r) => new URL(r.url()).pathname === '/audio.json', { timeout: 30_000 });
    const started = performance.now();
    await page.goto(server.resolvedUrls?.local[0] ?? '');
    await page.waitForSelector(button('Jouer'), { state: 'attached', timeout: 30_000 });
    const ms = performance.now() - started;
    const sounds = Object.keys(((await (await audioIndex).json()) as { sounds: Record<string, unknown> }).sounds);
    const deadline = Date.now() + 30_000;
    while (files.filter((f) => f.url.startsWith('/audio/')).length + unread.length < sounds.length) {
      if (Date.now() > deadline) throw new Error(`initial download: not every one of the ${sounds.length} sounds came`);
      await page.waitForTimeout(50);
    }
    await page.waitForLoadState('networkidle'); // and the made surf
    await Promise.all(pending);
    if (unread.length > 0)
      throw new Error(`initial download: ${unread.length} response(s) not read: ${unread.slice(0, 3).join('; ')}`);
    const mb = files.reduce((n, f) => n + f.compressed, 0) / 1048576;
    return { mb, files: files.sort((a, b) => b.compressed - a.compressed), ms };
  } finally {
    await browser.close();
    await server.close();
  }
}

export const clientProbe: Probe = {
  name: 'client',
  budgets: [
    'client.frame.p50',
    'client.frame.p99',
    'client.work.p99',
    'client.frame.p50.1440p',
    'client.frame.p99.1440p',
    'client.frame.p99.softwareGpu.720p',
    'client.frame.p99.softwareGpu.1080p',
    'client.edges',
    'client.camera',
    'client.terrainCache',
    'client.extension.frame.max',
    'client.extension.edges',
    'client.memory',
    'client.initialLoad',
  ],
  requires: 'atlas construit (`pnpm assets:build`, packs sous licence) et PostgreSQL',
  async run(repoRoot) {
    const atlasPath = `${repoRoot}build/assets/atlas.json`;
    if (!existsSync(atlasPath)) throw new Error('build/assets/atlas.json is missing: run `pnpm assets:build` first');
    const atlas = JSON.parse(readFileSync(atlasPath, 'utf8')) as { width: number; height: number };
    const textureMb = (atlas.width * atlas.height * 4) / 1048576;
    const clientRoot = `${repoRoot}apps/client/`;

    const harness = await startHarness({ islands: 1, visitorsPerIsland: 7, graceMs: 60_000, growable: true });
    const bots: Bot[] = [];
    const server = await createServer({
      root: clientRoot,
      configFile: `${clientRoot}vite.config.ts`,
      logLevel: 'warn',
      server: {
        port: port(),
        strictPort: false,
        // The code as it was at the start: an edit during the run must not reload the page under test.
        hmr: false,
        watch: null,
        proxy: {
          '/game': {
            target: `http://127.0.0.1:${harness.port}`,
            ws: true,
            rewrite: (path) => path.replace(/^\/game/, ''),
          },
        },
      },
    });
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
      const url = server.resolvedUrls?.local[0] ?? '';
      const frames = (page: Page): Promise<FrameStats | undefined> =>
        page.evaluate((ms) => window.__cozyFrames?.measure(ms) as Promise<FrameStats> | undefined, MEASURE_MS);
      const hardware = (viewport: Viewport, screenshot?: string) =>
        onIsland(url, harness, {
          args: HARDWARE_GPU,
          cpuThrottling: CPU_THROTTLING,
          viewport,
          screenshot,
          measure: frames,
        });
      const softwareRun = (viewport: Viewport) =>
        onIsland(url, harness, { args: SOFTWARE_GPU, cpuThrottling: 1, viewport, measure: frames });
      // The first run also weighs the heap the game keeps, once it has walked and drawn for a while.
      const { result: stats, renderer } = await onIsland(url, harness, {
        args: HARDWARE_GPU,
        cpuThrottling: CPU_THROTTLING,
        viewport: FULL_HD,
        screenshot: `${repoRoot}build/perf/client-island.png`,
        measure: async (page): Promise<IslandStats | undefined> => {
          const measured = await frames(page);
          return measured && { ...measured, keptHeapMb: await keptHeapMb(page) };
        },
      });
      const qhd = (await hardware(QHD)).result;
      const software720 = await softwareRun(HD);
      const software = await softwareRun(FULL_HD);
      // Edges: the bots leave (they would move in the compared frames), the world stands still otherwise.
      await Promise.all(bots.map((bot) => bot.leave()));
      bots.length = 0;
      const edges = (
        await onIsland(url, harness, {
          args: HARDWARE_GPU,
          cpuThrottling: 1,
          viewport: FULL_HD,
          reducedMotion: true,
          measure: (page) =>
            page.evaluate((ms) => window.__cozyContinuity?.(ms) as Promise<Continuity> | undefined, EDGES_MS),
        })
      ).result;
      if (edges.movingFrames < 60)
        throw new Error(`edges check: the camera moved in ${edges.movingFrames} frames only`);
      const { appearance: extension, edges: extensionEdges } = (
        await onIsland(url, harness, {
          island: harness.growable,
          walk: false,
          args: HARDWARE_GPU,
          cpuThrottling: CPU_THROTTLING,
          viewport: FULL_HD,
          screenshot: `${repoRoot}build/perf/client-extension.png`,
          measure: async (page) => {
            const { stats, added } = await extensionAppearance(page);
            return { appearance: stats, edges: await edgesAfterExtension(page, added) };
          },
        })
      ).result;
      if (extensionEdges.movingFrames < 60)
        throw new Error(`edges after the extension: the camera moved in ${extensionEdges.movingFrames} frames only`);
      // Last: the production build changes NODE_ENV for the whole process while it runs.
      const download = await initialDownload(clientRoot, `${repoRoot}build/perf/dist`);
      const source = `vrai client, île maximale H-09, 8 joueurs qui marchent, caméra en mouvement, CPU ×${CPU_THROTTLING}`;
      const top = download.files.slice(0, 6).map((f) => `${f.url} ${round(f.compressed / 1024)} Ko`);
      return {
        measurements: {
          'client.frame.p50': { value: stats.medianMs, source },
          'client.frame.p99': { value: stats.p99Ms, source, note: `${stats.over20Ms} frames > 20 ms` },
          'client.work.p99': { value: stats.workP99Ms, source, note: `médiane ${stats.workMedianMs} ms` },
          'client.frame.p50.1440p': { value: qhd.medianMs, source: `${source}, 2560×1440` },
          'client.frame.p99.1440p': {
            value: qhd.p99Ms,
            source: `${source}, 2560×1440`,
            note: `${qhd.over20Ms} frames > 20 ms ; calcul p99 ${qhd.workP99Ms} ms`,
          },
          'client.frame.p99.softwareGpu.720p': {
            value: software720.result.p99Ms,
            source: 'vrai client, île maximale H-09, 8 joueurs, rendu GPU logiciel SwiftShader, CPU ×1, 1280×720',
            note: `médiane ${software720.result.medianMs} ms ; ${software720.result.over20Ms} frames > 20 ms`,
          },
          'client.frame.p99.softwareGpu.1080p': {
            value: software.result.p99Ms,
            source: 'vrai client, île maximale H-09, 8 joueurs, rendu GPU logiciel SwiftShader, CPU ×1, 1920×1080',
            note: `médiane ${software.result.medianMs} ms ; ${software.result.fps} images par seconde`,
          },
          'client.edges': {
            value: edges.transparentPixels + edges.mismatchedPixels,
            source:
              'vrai client, île maximale H-09, 1920×1080, mouvements réduits, marche et course à travers les modules',
            note: `${edges.movingFrames} images en mouvement, ${round(edges.comparedPixels / 1e6)} millions de pixels comparés`,
          },
          'client.camera': {
            value: edges.cameraJumps + edges.cameraReversals,
            source: 'mêmes images que client.edges (1920×1080, 60 Hz, marche et course)',
            note: `${edges.cameraReversals} recul(s), ${edges.cameraJumps} saut(s) ; pas maximal ${edges.cameraMaxStep} px`,
          },
          'client.terrainCache': {
            value: edges.terrainCacheBuilds + edges.terrainCacheRefreshes,
            source: 'mêmes images que client.edges, île maximale cultivée avec ses chemins',
            note: `${edges.terrainCacheBuilds} faite(s), ${edges.terrainCacheRefreshes} refaite(s)`,
          },
          'client.extension.frame.max': {
            value: extension.maxMs,
            source:
              'vrai client, île maximale H-09 moins un module, qui le reçoit par l’interface, GPU réel, CPU ×4, 1920×1080',
            note: `${extension.frames} images, médiane ${extension.medianMs} ms, p99 ${extension.p99Ms} ms, ${extension.over20Ms} > 20 ms ; calcul p99 ${extension.workP99Ms} ms`,
          },
          'client.extension.edges': {
            value: extensionEdges.transparentPixels + extensionEdges.mismatchedPixels,
            source: 'même page, juste après l’extension, mouvements réduits, CPU ×4, 1920×1080',
            note: `${extensionEdges.movingFrames} images en mouvement, ${round(extensionEdges.comparedPixels / 1e6)} millions de pixels comparés ; nouveau module dans la vue ${extensionEdges.newLandInView} % du temps (jusqu’à ${extensionEdges.newLandSeenPx} px² sur 25 600) ; textures de terrain faites ${extensionEdges.terrainCacheBuilds}, refaites ${extensionEdges.terrainCacheRefreshes} ; caméra : ${extensionEdges.cameraReversals} recul(s), ${extensionEdges.cameraJumps} saut(s)`,
          },
          ...(stats.keptHeapMb === null
            ? {}
            : {
                'client.memory': {
                  value: stats.keptHeapMb + textureMb,
                  source,
                  note: `tas gardé ${round(stats.keptHeapMb)} Mo après ramasse-miettes (développement ; ${String(stats.heapMb)} Mo avant) + textures ${round(textureMb)} Mo`,
                },
              }),
          'client.initialLoad': {
            value: download.mb,
            source: 'build de production, jusqu’à l’écran titre interactif (sons chargés derrière compris)',
            note: `${download.files.length} fichiers, texte compressé en brotli ; ≈ ${round((download.mb * 8.39) / 50)} s à 50 Mbit/s hors latence`,
          },
        },
        notMeasured:
          stats.keptHeapMb === null ? { 'client.memory': 'API mémoire indisponible dans ce navigateur' } : {},
        details: {
          measureMs: MEASURE_MS,
          textureMb: round(textureMb),
          hardwareGpu: { renderer, cpuThrottling: CPU_THROTTLING, ...stats },
          hardwareGpu1440p: { cpuThrottling: CPU_THROTTLING, ...qhd },
          softwareGpu720p: { renderer: software720.renderer, cpuThrottling: 1, ...software720.result },
          softwareGpu1080p: { renderer: software.renderer, cpuThrottling: 1, ...software.result },
          edges,
          extension,
          extensionEdges,
          initialDownload: {
            mb: round(download.mb),
            rawMb: round(download.files.reduce((n, f) => n + f.raw, 0) / 1048576),
            files: download.files.length,
            largest: top,
            localMs: Math.round(download.ms),
          },
        },
      };
    } finally {
      await Promise.all(bots.map((bot) => bot.leave()));
      await server.close();
      await harness.close();
    }
  },
};

declare global {
  interface Window {
    __cozyFrames?: { measure(durationMs: number): Promise<unknown> };
    __cozyContinuity?: (durationMs: number) => Promise<unknown>;
    __cozyActions?: () => { readonly modules: readonly string[] };
    __cozyPresence?: () => {
      readonly zoom: number;
      readonly view: { left: number; top: number };
      /** The player's predicted body, in 1/16 source pixel. */
      readonly predicted?: { x: number; y: number };
    };
  }
}
