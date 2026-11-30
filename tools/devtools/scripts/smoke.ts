// Local smoke test of the viewer (needs the atlas, hence the licensed packs: not run in CI).
// Usage: pnpm assets:build && pnpm --filter @cozy/devtools smoke
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const atlasPath = `${repoRoot}build/assets/atlas.json`;
if (!existsSync(atlasPath)) throw new Error('Run `pnpm assets:build` first');
const atlas = JSON.parse(readFileSync(atlasPath, 'utf8')) as {
  animations: object;
  tilesets: object;
  provenance: object;
  fonts: object;
};
const outDir = `${repoRoot}build/devtools`;
mkdirSync(outDir, { recursive: true });

// Random port: never collide with a viewer or spike server the developer already runs.
const server = await createServer({
  root,
  configFile: `${root}vite.config.ts`,
  logLevel: 'warn',
  server: { port: 20000 + Math.floor(Math.random() * 20000), strictPort: false },
});
await server.listen();
const browser = await chromium.launch();
const errors: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const base = server.resolvedUrls?.local[0] ?? 'http://127.0.0.1:5190/';
  const views = [
    ['character.player/walk.down', 'animation'],
    ['crops', 'sprites'],
    ['terrain.soil', 'tileset'],
    ['font.sprout.8x14', 'font'],
  ] as const;
  for (const [id, name] of views) {
    await page.goto(`${base}#${encodeURIComponent(id)}`);
    await page.waitForSelector('#stage canvas');
    await page.waitForTimeout(400);
    // The view must show the requested entry (a stale view once passed unnoticed).
    const details = await page.locator('#details').textContent();
    if (!details?.startsWith(id)) errors.push(`view for ${id} shows: ${details?.slice(0, 60) ?? 'nothing'}`);
    await page.screenshot({ path: `${outDir}/viewer-${name}.png` });
  }
  // Every entry must open, through the hash route, on its own view, with a pivot (animations) and a known provenance.
  const sheets = new Set(Object.keys(atlas.animations).map((id) => id.split('/')[0]));
  const allIds = [
    ...Object.keys(atlas.animations),
    ...Object.keys(atlas.provenance).filter((id) => !sheets.has(id) && !(id in atlas.tilesets) && !(id in atlas.fonts)),
    ...Object.keys(atlas.tilesets),
    ...Object.keys(atlas.fonts),
  ];
  for (const id of allIds) {
    await page.evaluate((hash) => (location.hash = hash), encodeURIComponent(id));
    await page.waitForFunction((entry) => document.querySelector('#details')?.textContent?.startsWith(entry), id);
    const details = (await page.locator('#details').textContent()) ?? '';
    if (id in atlas.animations && !/pivot \(\d+, \d+\)/.test(details)) errors.push(`${id}: no pivot shown`);
    if (details.includes('provenance inconnue')) errors.push(`${id}: unknown provenance`);
  }
  const listed = await page.locator('#entries button').count();
  const expected = allIds.length;
  console.log(
    JSON.stringify({ listedEntries: listed, expectedEntries: expected, opened: allIds.length, errors }, null, 2),
  );
  process.exitCode = errors.length === 0 && listed === expected ? 0 : 1;
} finally {
  await browser.close();
  await server.close();
}
