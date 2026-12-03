// Local smoke test of the viewer (needs the atlas, hence the licensed packs: not run in CI).
// Usage: pnpm assets:build && pnpm --filter @cozy/devtools smoke
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadContent } from '@cozy/content';
import { decodePng } from '@cozy/image-io';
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
    ['module.start', 'module'],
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
  // Reference captures of the module previews: local only (they hold the pack's pixels). The first run
  // records them; later runs report any pixel that changed. `--update-reference` accepts a new rendering.
  const referenceDir = `${outDir}/reference`;
  mkdirSync(referenceDir, { recursive: true });
  const compare = (file: string): void => {
    const current = `${outDir}/viewer-${file}.png`;
    const reference = `${referenceDir}/${file}.png`;
    if (!existsSync(reference) || process.argv.includes('--update-reference')) {
      copyFileSync(current, reference);
      console.log(`reference recorded: ${file}`);
      return;
    }
    const [a, b] = [decodePng(readFileSync(current)), decodePng(readFileSync(reference))];
    if (a.width !== b.width || a.height !== b.height) {
      errors.push(`${file}: size ${a.width}x${a.height} differs from the reference ${b.width}x${b.height}`);
      return;
    }
    let changed = 0;
    for (let i = 0; i < a.rgba.length; i += 4) {
      if ([0, 1, 2, 3].some((c) => a.rgba[i + c] !== b.rgba[i + c])) changed++;
    }
    if (changed > 0)
      errors.push(`${file}: ${changed} pixels differ from the reference (run with --update-reference if intended)`);
  };
  // Module preview at zoom 2, alone and with neighbours: shores must join without breaking a rule.
  for (const [label, file] of [
    ['Module seul', 'module-alone'],
    ['Avec voisins', 'module-joined'],
  ] as const) {
    await page.goto(`${base}#module.start`);
    await page.waitForSelector('#stage canvas');
    for (let i = 0; i < 4; i++) await page.click('#toolbar button:text("−")');
    await page.click(`#toolbar button:text("${label}")`);
    await page.waitForTimeout(300);
    const details = (await page.locator('#details').textContent()) ?? '';
    if (!details.includes('aucun problème')) errors.push(`module.start (${label}): ${details}`);
    await page.locator('#stage canvas').screenshot({ path: `${outDir}/viewer-${file}.png` });
    compare(file);
  }
  // Every entry must open, through the hash route, on its own view, with a pivot (animations) and a known provenance.
  const sheets = new Set(Object.keys(atlas.animations).map((id) => id.split('/')[0]));
  const allIds = [
    ...Object.keys(atlas.animations),
    ...Object.keys(atlas.provenance).filter((id) => !sheets.has(id) && !(id in atlas.tilesets) && !(id in atlas.fonts)),
    ...Object.keys(atlas.tilesets),
    ...Object.keys(atlas.fonts),
    ...loadContent().modules.keys(),
    ...loadContent().extensions.keys(),
  ];
  // Every extension template joined to the island, captured for review (phase 4).
  for (const id of loadContent().extensions.keys()) {
    await page.evaluate((hash) => (location.hash = hash), encodeURIComponent(id));
    await page.waitForFunction((entry) => document.querySelector('#details')?.textContent?.startsWith(entry), id);
    await page.click('#toolbar button:text("Avec voisins")');
    await page.waitForTimeout(200);
    await page.locator('#stage canvas').screenshot({ path: `${outDir}/extension-${id.slice('module.'.length)}.png` });
  }
  for (const id of allIds) {
    await page.evaluate((hash) => (location.hash = hash), encodeURIComponent(id));
    await page.waitForFunction((entry) => document.querySelector('#details')?.textContent?.startsWith(entry), id);
    const details = (await page.locator('#details').textContent()) ?? '';
    if (id in atlas.animations && !/pivot \(\d+, \d+\)/.test(details)) errors.push(`${id}: no pivot shown`);
    if (details.includes('provenance inconnue')) errors.push(`${id}: unknown provenance`);
    if (id.startsWith('module.') && !details.includes('aucun problème')) errors.push(`${id}: ${details}`);
  }
  // The listening bench (lot 3.8): the game's own sounds are made, and every pack sound is listed.
  await page.goto(`${base}sounds.html`);
  await page.waitForSelector('#made button:text("Ressac en boucle")');
  await page.click('#made button:text("Ressac en boucle")');
  await page.waitForSelector('#pack button:text("sfx.bip.1")');
  await page.screenshot({ path: `${outDir}/sounds.png` });
  // The economy dashboard (lot 6.6): its tables from the local database's register.
  await page.goto(`${base}economy.html`);
  await page.waitForFunction(() => document.querySelector('#status')?.textContent !== 'Chargement…');
  const economy = (await page.locator('#status').textContent()) ?? '';
  if (!/jour\(s\) avec des écritures/.test(economy)) errors.push(`economy dashboard: ${economy}`);
  await page.screenshot({ path: `${outDir}/economy.png`, fullPage: true });
  await page.goto(base);
  await page.waitForSelector('#entries button');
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
