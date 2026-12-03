// End-to-end sign-in in a real browser (lot 2.1): the real server and client on free ports, Chromium
// driving the game like a player. Needs the atlas and PostgreSQL, so it runs locally, not in CI.
// Usage: pnpm --filter @cozy/client e2e   (screenshots in build/client/)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const clientRoot = fileURLToPath(new URL('..', import.meta.url));
const outDir = `${root}build/client`;
mkdirSync(outDir, { recursive: true });

/** The title screen (lot 3.8) comes first on every load: "Jouer", by keyboard (the semantic buttons are hidden). */
async function play(on: Page): Promise<void> {
  const button = '#a11y button:not([hidden]):text-is("Jouer")';
  await on.waitForSelector(button, { state: 'attached', timeout: 15_000 });
  await on.focus(button);
  await on.keyboard.press('Enter');
}

/**
 * Test data: puts items in a character's bag, straight in the database (the character must not be on an
 * island: its room would write over it). Run by the server's package, which holds the database client.
 */
async function giveItems(characterId: string, stacks: readonly { item: string; qty: number }[]): Promise<void> {
  const script = `
    import { createDatabase } from '@cozy/persistence';
    const [id, given] = [process.argv[1], JSON.parse(process.argv[2])];
    const db = createDatabase(process.env.DATABASE_URL);
    const row = await db.selectFrom('character_state').select('inventory').where('character_id', '=', id).executeTakeFirstOrThrow();
    const doc = row.inventory;
    const slots = [...doc.slots];
    for (const stack of given) slots[slots.findIndex((s) => s === null)] = stack;
    await db.updateTable('character_state').set({ inventory: JSON.stringify({ ...doc, slots }) }).where('character_id', '=', id).execute();
    await db.destroy();`;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--env-file-if-exists=../../.env', '--input-type=module', '-e', script, characterId, JSON.stringify(stacks)],
      { cwd: `${root}apps/server`, stdio: ['ignore', 'inherit', 'inherit'] },
    );
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`giveItems exited with ${code}`))));
  });
}

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = createNetServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
const [apiPort, gamePort, clientPort] = [await freePort(), await freePort(), await freePort()];
const origin = `http://127.0.0.1:${clientPort}`;

let serverOutput = '';
const server = spawn(process.execPath, ['--env-file-if-exists=.env', 'apps/server/src/main.ts'], {
  cwd: root,
  // No real e-mail from tests (quota, bounces hurting the sender's reputation): links are read from the log.
  env: {
    ...process.env,
    PORT: String(apiPort),
    GAME_PORT: String(gamePort),
    METRICS_PORT: '',
    PUBLIC_ORIGIN: origin,
    BREVO_API_KEY: '',
    MAIL_FROM: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (d: Buffer) => (serverOutput += d.toString()));
server.stderr.on('data', (d: Buffer) => (serverOutput += d.toString()));

const until = async <T>(what: string, probe: () => T | undefined, timeoutMs = 15_000): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}\n--- server output ---\n${serverOutput}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

const poll = async <T>(what: string, probe: () => Promise<T | undefined>, timeoutMs = 10_000): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

interface Probe {
  readonly predicted?: { x: number; y: number; facing: string };
  readonly server?: { x: number; y: number; facing: string };
  readonly pending: number;
  readonly zoom: number;
  readonly origin: { x: number; y: number };
  readonly view: { left: number; top: number };
  readonly houses: readonly { x: number; y: number; roof: number; door: 'open' | 'shut' | 'moving' }[];
}

/**
 * Counts the source pixels of the world, in a screen region, that do not cover a uniform block of
 * zoom x zoom device pixels: any blur, filtering or misalignment of the enlarged world shows up here.
 */
const blurredPixels = (
  page: Page,
  png: Buffer,
  probe: Probe,
  region: { x0: number; y0: number; x1: number; y1: number },
): Promise<{ checked: number; blurred: number }> =>
  page.evaluate(
    async ({ b64, zoom, origin, region }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2D context');
      context.drawImage(bitmap, 0, 0);
      const { data, width } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      let checked = 0;
      let blurred = 0;
      for (let by = Math.ceil((region.y0 - origin.y) / zoom); origin.y + (by + 1) * zoom <= region.y1; by++) {
        for (let bx = Math.ceil((region.x0 - origin.x) / zoom); origin.x + (bx + 1) * zoom <= region.x1; bx++) {
          const x0 = origin.x + bx * zoom;
          const y0 = origin.y + by * zoom;
          const first = (y0 * width + x0) * 4;
          let uniform = true;
          for (let y = y0; y < y0 + zoom && uniform; y++)
            for (let x = x0; x < x0 + zoom; x++) {
              const i = (y * width + x) * 4;
              if (data[i] !== data[first] || data[i + 1] !== data[first + 1] || data[i + 2] !== data[first + 2]) {
                uniform = false;
                break;
              }
            }
          checked++;
          if (!uniform) blurred++;
        }
      }
      return { checked, blurred };
    },
    { b64: png.toString('base64'), zoom: probe.zoom, origin: probe.origin, region },
  );

const vite = await createServer({
  root: clientRoot,
  configFile: `${clientRoot}vite.config.ts`,
  logLevel: 'warn',
  server: {
    port: clientPort,
    strictPort: true,
    // The code as it was at the start: an edit during the run must not reload the page under test.
    hmr: false,
    watch: null,
    proxy: {
      '/api': { target: `http://127.0.0.1:${apiPort}`, xfwd: true },
      '/game': { target: `http://127.0.0.1:${gamePort}`, ws: true, rewrite: (path) => path.replace(/^\/game/, '') },
    },
  },
});
const browser = await chromium.launch();
const errors: string[] = [];
try {
  await until('the API', () => (serverOutput.includes('API on') ? true : undefined));
  await vite.listen();
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  // Errors, and texts the game cannot draw or that overflow their box (lot 3.8: no text cut or unreadable).
  const unreadable = (text: string): boolean => / cannot draw | overflows its /.test(text);
  page.on('console', (m) => (m.type() === 'error' || unreadable(m.text())) && errors.push(m.text()));

  await page.goto(origin);
  // The title screen: the game's name, the credits (Cup Nooble, as the licences ask), then "Jouer".
  await page.waitForSelector('#a11y h1:text("Thelessia")', { state: 'attached' });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/0-title.png` });
  await page.focus('#a11y button:not([hidden]):text-is("Crédits")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y section p:text("Cup Nooble")', { state: 'attached' });
  await page.focus('#a11y button:not([hidden]):text-is("Retour")');
  await page.keyboard.press('Enter');
  await play(page);
  await page.waitForSelector('input.field');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/1-sign-in.png` });

  const email = `e2e-${Date.now()}@example.com`;
  await page.fill('input.field', 'not-an-email');
  await page.press('input.field', 'Enter'); // refused locally, with a message
  await page.fill('input.field', email);
  await page.press('input.field', 'Enter');
  await page.waitForSelector('#a11y button:not([hidden]):text("Changer d’adresse")');
  await page.screenshot({ path: `${outDir}/2-link-sent.png` });

  const link = await until(
    'the magic link',
    () => /https?:\/\/\S+\/api\/auth\/magic-link\/verify\?\S+/.exec(serverOutput)?.[0],
  );
  await page.goto(link);
  await play(page);
  // First visit: the unique island is created here.
  await page.waitForSelector('#a11y button:not([hidden]):text("Créer mon île")');
  const [character, island] = [page.locator('input.field').nth(0), page.locator('input.field').nth(1)];
  await character.fill('Zoé');
  await island.fill('Île@home'); // refused locally, with a message
  await island.press('Enter');
  await island.fill('L’Île aux Pins');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${outDir}/3-create-island.png` });
  await island.press('Enter');
  await page.waitForSelector('#a11y button:not([hidden]):text("Se déconnecter")');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/4-home.png` });
  // The same request again (a double submit, a retry): the same island, not a second one. Sent through the
  // API, not a second key press: that press would land on the home screen if the first answer came first.
  const again = await page.evaluate(() =>
    fetch('/api/island', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ characterName: 'Zoé', islandName: 'L’Île aux Pins' }),
      credentials: 'same-origin',
    }).then(async (r) => ({ status: r.status, body: (await r.json()) as { created?: boolean } })),
  );
  if (again.status !== 200 || again.body.created !== false)
    throw new Error(`a second creation should return the island: ${JSON.stringify(again)}`);
  const me = (await page.evaluate(() => fetch('/api/me').then((r) => r.json() as Promise<unknown>))) as {
    player: { islandName: string } | null;
  };
  if (me.player?.islandName !== "L'Île aux Pins") throw new Error(`unexpected player: ${JSON.stringify(me)}`);

  // Coming back skips the creation: the island already exists.
  await page.reload();
  await play(page);
  await page.waitForSelector('#a11y button:not([hidden]):text("Se déconnecter")');
  if ((await page.locator('input.field').count()) !== 0) throw new Error('creation screen shown again');

  // Enter the island through the game server, under simulated network conditions (150 ms of round trip,
  // 2 % of packets lost and retransmitted), walk around, then leave it.
  // Reduced motion: still water and selector, so that the world image depends on the camera only (the
  // continuity check below compares consecutive frames).
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${origin}/?net=150,2`);
  await play(page);
  await page.waitForSelector('#a11y button:not([hidden]):text("Entrer sur l’île")');
  await page.focus('#a11y button:not([hidden]):text("Entrer sur l’île")'); // keyboard: the semantic buttons are hidden
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y button:not([hidden]):text("Menu")', { timeout: 15_000 });
  const probe = (): Promise<Probe> =>
    page.evaluate(() => (window as unknown as { __cozyPresence: () => Probe }).__cozyPresence());
  await poll('the character', async () => ((await probe()).predicted ? probe() : undefined));
  await page.mouse.move(4, 4); // the pointer far from the character: the faced tile is selected
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/5-on-island.png` });

  // Pick up the pebble lying beside the arrival: point at it (within reach), click, and the server confirms
  // a stone in the inventory, despite the latency.
  interface Actions {
    readonly slots: readonly ({ item: string; qty: number } | null)[];
    readonly pending: number;
    readonly selected: number;
    readonly crafts: number;
    readonly objects: readonly { def: string; x: number; y: number }[];
    readonly modules: readonly string[];
    readonly builds: number;
    readonly preview: { key: string; valid: boolean } | undefined;
    readonly building: boolean;
    readonly carrying: string | undefined;
    readonly ground: number;
    readonly field: {
      soil: readonly { x: number; y: number; watered: boolean }[];
      crops: readonly { def: string; x: number; y: number; stage: number }[];
    };
  }
  const actions = (): Promise<Actions> =>
    page.evaluate(() => (window as unknown as { __cozyActions: () => Actions }).__cozyActions());
  const here = await probe();
  const tileOnScreen = (tx: number, ty: number) => ({
    x: here.origin.x + (tx * 16 + 8 - here.view.left) * here.zoom,
    y: here.origin.y + (ty * 16 + 8 - here.view.top) * here.zoom,
  });
  const pebble = tileOnScreen(7, 8);
  await page.mouse.move(pebble.x, pebble.y);
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${outDir}/5a-aim.png` });
  await page.mouse.down();
  await page.mouse.up();
  const picked = await poll('the stone in the inventory', async () => {
    const a = await actions();
    return a.pending === 0 && a.slots.some((s) => s?.item === 'item.stone') ? a : undefined;
  });
  await page.screenshot({ path: `${outDir}/5b-picked.png` });
  // The connection drops (the network goes away): the player is told at once; it comes back, and the SDK
  // reconnects to the same seat on its own (or, if the network came back in the middle of an attempt, a
  // fresh ticket gives a new seat): the panel goes and the game goes on (the later steps need it).
  await page.context().setOffline(true);
  await page.waitForSelector('#a11y h2:text("Connexion perdue")', { state: 'attached', timeout: 10_000 });
  await page.screenshot({ path: `${outDir}/5b2-dropped.png` });
  await page.context().setOffline(false);
  await page.waitForSelector('#a11y h2:text("Connexion perdue")', { state: 'detached', timeout: 20_000 });
  if (picked.slots.filter((s) => s?.item === 'item.stone').length !== 1)
    throw new Error('the pebble gave more than one stone');
  await page.mouse.move(4, 4);

  // The toolbar and the bag, by keyboard: key 3 selects the axe; I opens the bag; Enter takes the carrot
  // seeds (slot 5), Enter puts them in the bag's fifth slot; Escape closes. The server's inventory agrees.
  await page.keyboard.press('Digit3');
  if ((await actions()).selected !== 2) throw new Error('key 3 did not select the third slot');
  await page.keyboard.press('KeyI');
  await page.waitForTimeout(150);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  for (let i = 0; i < 8; i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${outDir}/5c-bag.png` });
  await page.keyboard.press('Escape');
  const moved = await poll('the seeds moved to the bag', async () => {
    const a = await actions();
    return a.slots[4] === null && a.slots[12]?.item === 'item.carrot.seeds' ? a : undefined;
  });
  if (moved.slots[12]?.qty !== 5) throw new Error(`seeds lost or duplicated: ${JSON.stringify(moved.slots[12])}`);

  // The carnet (lot 5.2), by keyboard: J opens it on its first page; Tab twice and Enter show the third,
  // where the stone just picked is written, and the planks never held yet are a silhouette. Escape closes.
  await page.keyboard.press('KeyJ');
  await page.waitForTimeout(150);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const carnet = await page.locator('#a11y button').allTextContents();
  if (!carnet.includes('Case 5 : Pierre')) throw new Error(`the stone is not in the carnet: ${carnet.join(' | ')}`);
  if (!carnet.includes('Case 4 : ? Pas encore trouvé')) throw new Error('the planks are not a silhouette');
  await page.screenshot({ path: `${outDir}/5c2-carnet.png` });
  await page.keyboard.press('Escape');

  // The skills (lot 5.3): K opens them; the pebble picked gave its experience to Mining, from the server.
  await page.keyboard.press('KeyK');
  await page.waitForTimeout(300);
  const rows = await page.locator('#a11y p').allTextContents();
  if (!rows.some((row) => row.startsWith('Minage : Niv. 0/10, 2/50')))
    throw new Error(`the pebble gave no mining experience: ${rows.join(' | ')}`);
  await page.screenshot({ path: `${outDir}/5c3-skills.png` });
  await page.keyboard.press('Escape');

  // The letters (lot 5.5): L opens them; the first letter of each chain is there, none ready yet.
  await page.keyboard.press('KeyL');
  await page.waitForTimeout(300);
  const letters = await page.locator('#a11y button').allTextContents();
  if (!letters.some((text) => text.includes('Une terre à réveiller')))
    throw new Error(`the first letter is missing: ${letters.join(' | ')}`);
  await page.screenshot({ path: `${outDir}/5c4-letters.png` });
  await page.keyboard.press('Escape');

  // Achievements (lot 5.6): U opens them; none reached yet, so no title can be worn.
  await page.keyboard.press('KeyU');
  await page.waitForTimeout(300);
  const cells = await page
    .locator('#a11y button')
    .evaluateAll((buttons) =>
      buttons.filter((b) => !(b as HTMLElement).hidden).map((b) => b.getAttribute('aria-label') ?? b.textContent ?? ''),
    );
  if (!cells.some((label) => label.startsWith('Première pousse, pas encore obtenu')))
    throw new Error(`the first achievement is missing: ${cells.join(' | ')}`);
  await page.screenshot({ path: `${outDir}/5c5-achievements.png` });
  await page.keyboard.press('Escape');

  // Day and night (lot 5.7): the hour is set to deep night, the world darkens, the interface does not; then
  // back to midday for the captures that follow.
  await page.evaluate(() => (window as unknown as { __cozyHour: (hour: number) => void }).__cozyHour(23));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${outDir}/5c6-night.png` });
  await page.evaluate(() => (window as unknown as { __cozyHour: (hour: number) => void }).__cozyHour(12));
  await page.waitForTimeout(100);
  // The wardrobe (lot 5.8b): O opens it; a fur not earned can be tried, not worn; the free collar is worn,
  // by the server, and drawn on the character.
  await page.keyboard.press('KeyO');
  await page.waitForTimeout(300);
  const wardrobeButton = (name: string) =>
    page.locator('#a11y button').filter({ hasText: name }).and(page.locator(':not([hidden])')).first();
  await wardrobeButton('Pelage pêche').dispatchEvent('click');
  await page.waitForTimeout(150);
  if (!(await wardrobeButton('Porter cette tenue').isDisabled())) throw new Error('a fur not earned could be worn');
  await page.screenshot({ path: `${outDir}/5c7-wardrobe.png` });
  await wardrobeButton('Pelage crème').dispatchEvent('click');
  await wardrobeButton('Collier framboise').dispatchEvent('click');
  await wardrobeButton('Porter cette tenue').dispatchEvent('click');
  await page.waitForFunction(
    () => [...document.querySelectorAll('#a11y button')].some((b) => b.textContent?.includes('Tenue portée')),
    undefined,
    { timeout: 5000 },
  );
  await page.screenshot({ path: `${outDir}/5c8-wardrobe-worn.png` });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${outDir}/5c8-look-worn.png`, clip: { x: 600, y: 300, width: 400, height: 300 } });

  // Fell the oak beside the arrival: one step up, the axe (key 3), five hits on it. It falls away from the
  // player, its logs land along its trunk (lot 4.9); a step left along it, and they all fly to the bag. The
  // step lasts until the feet are well inside the next row of tiles (a fixed time would leave them a pixel
  // short or past it, depending on the frames).
  await page.keyboard.down('KeyW');
  await page.waitForFunction(
    () => {
      const p = (window as unknown as { __cozyPresence: () => Probe }).__cozyPresence();
      return p.predicted !== undefined && p.predicted.y / 16 <= 6 * 16 + 10; // sixteenths of a pixel
    },
    undefined,
    { polling: 'raf', timeout: 5_000 },
  );
  await page.keyboard.up('KeyW');
  await poll('the step confirmed', async () => ((await probe()).pending === 0 ? true : undefined));
  const there = await probe();
  const oak = {
    x: there.origin.x + (7 * 16 + 8 - there.view.left) * there.zoom,
    y: there.origin.y + (5 * 16 + 8 - there.view.top) * there.zoom,
  };
  await page.mouse.move(oak.x, oak.y);
  // Full effects for the felling: the oak's fall and the bounces of its logs are seen (and tested) too.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (let hit = 0; hit < 5; hit++) {
    await page.mouse.down();
    await page.mouse.up();
    if (hit === 4) {
      await page.waitForTimeout(330); // falling, predicted at once: the crown halfway down
      await page.screenshot({ path: `${outDir}/5e-falling.png` });
      await page.waitForTimeout(190);
    } else await page.waitForTimeout(520);
    if (hit === 1) await page.screenshot({ path: `${outDir}/5d-chopping.png` });
  }
  const fallen = await poll('the wood on the ground', async () => {
    const a = await actions();
    return a.pending === 0 && a.ground >= 2 ? a.ground : undefined;
  });
  await page.waitForTimeout(900); // landed, the leaves of the crown blown away
  await page.screenshot({ path: `${outDir}/5e-fallen.png` });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const feetX = async (): Promise<number> => ((await probe()).predicted?.x ?? 0) / 16;
  await page.keyboard.down('KeyA');
  await page.waitForFunction(
    () =>
      ((window as unknown as { __cozyPresence: () => Probe }).__cozyPresence().predicted?.x ?? Infinity) / 16 <=
      7 * 16 + 2,
    undefined,
    { polling: 'raf', timeout: 5_000 },
  );
  await page.keyboard.up('KeyA');
  const logs = await poll('the logs of the oak', async () => {
    const a = await actions();
    const count = a.slots.reduce((n, slot) => n + (slot?.item === 'item.log' ? slot.qty : 0), 0);
    return a.pending === 0 && a.ground === 0 && count > 0 ? count : undefined;
  }).catch(async (error: unknown) => {
    // What the client saw: enough to tell a step that fell short from a refused hit.
    await page.screenshot({ path: `${outDir}/5e-felled-failed.png` });
    console.error(JSON.stringify({ actions: await actions(), presence: await probe() }));
    throw error;
  });
  if (logs < 2 || logs > 3) throw new Error(`the oak gave ${logs} logs`);
  if (fallen < logs) throw new Error(`${fallen} things fell, but ${logs} logs came`);
  await page.screenshot({ path: `${outDir}/5e-felled.png` });
  // Back beside the plot: the feet in the tile they came from.
  await page.keyboard.down('KeyD');
  await page.waitForFunction(
    () =>
      ((window as unknown as { __cozyPresence: () => Probe }).__cozyPresence().predicted?.x ?? 0) / 16 >= 8 * 16 + 6,
    undefined,
    { polling: 'raf', timeout: 5_000 },
  );
  await page.keyboard.up('KeyD');
  await poll('the step back confirmed', async () => ((await probe()).pending === 0 ? true : undefined));
  if (Math.floor((await feetX()) / 16) !== 8) throw new Error(`the feet are not back in column 8: ${await feetX()}`);

  // A plot beside the character: the hoe (key 1) tills the grass, the wheat seeds (key 6) are sown, the
  // watering can (key 2) waters them. Each is shown at once and confirmed by the server's field.
  const plot = { x: 7, y: 6 }; // left of the character, in sight
  const field = (): Promise<Actions['field']> => actions().then((a) => a.field);
  const onPlot = (p: { x: number; y: number }) => p.x === plot.x && p.y === plot.y;
  const useOnPlot = async (key: string): Promise<void> => {
    await page.keyboard.press(key);
    const now = await probe(); // the camera follows the character: the plot is where it is now
    await page.mouse.move(
      now.origin.x + (plot.x * 16 + 8 - now.view.left) * now.zoom,
      now.origin.y + (plot.y * 16 + 8 - now.view.top) * now.zoom,
    );
    await page.mouse.down();
    await page.mouse.up();
  };
  // On a timeout, what the client saw: enough to tell a refused action from a missed one.
  const confirm = async (what: string, seen: (f: Actions['field']) => boolean): Promise<void> => {
    try {
      await poll(what, async () => (seen(await field()) ? true : undefined));
    } catch (error) {
      await page.screenshot({ path: `${outDir}/5f-field-failed.png` });
      console.error(JSON.stringify({ actions: await actions(), presence: await probe() }));
      throw error;
    }
  };
  await useOnPlot('Digit1');
  await confirm('the tilled soil', (f) => f.soil.some(onPlot));
  await page.waitForTimeout(450);
  await useOnPlot('Digit6');
  await confirm('the wheat sown', (f) => f.crops.some((c) => onPlot(c) && c.def === 'crop.wheat'));
  await page.waitForTimeout(300);
  await useOnPlot('Digit2');
  await confirm('the soil watered', (f) => f.soil.some((s) => onPlot(s) && s.watered));
  const sown = await poll('the field confirmed', async () => {
    const a = await actions();
    return a.pending === 0 ? a : undefined;
  });
  const wheat = sown.slots.reduce((n, slot) => n + (slot?.item === 'item.wheat.seeds' ? slot.qty : 0), 0);
  if (wheat !== 4) throw new Error(`sowing should take one seed, ${wheat} left`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${outDir}/5f-field.png` });
  await page.mouse.move(4, 4);

  // The workbench, at the bottom of the island: down to the bottom row, left beside it, open it by pointing
  // at it, make planks from a log with the keyboard (the first recipe is chosen), close it with Escape.
  /** Walks with a key until the feet pass a line (in source pixels): above it, or beyond it. */
  const walkUntil = async (key: string, axis: 'x' | 'y', past: '<=' | '>=', line: number): Promise<void> => {
    await page.keyboard.down(key);
    await page.waitForFunction(
      ({ axis, past, line }) => {
        const p = (window as unknown as { __cozyPresence: () => Probe }).__cozyPresence().predicted;
        const at = p ? p[axis] / 16 : Number.NaN;
        return past === '<=' ? at <= line : at >= line;
      },
      { axis, past, line },
      { polling: 'raf', timeout: 5_000 },
    );
    await page.keyboard.up(key);
  };
  await walkUntil('KeyS', 'y', '>=', 8 * 16 + 8); // feet well inside the bottom row
  await walkUntil('KeyA', 'x', '<=', 5 * 16 + 8); // beside the workbench's right tile (4, 8)
  await poll('the walk confirmed', async () => ((await probe()).pending === 0 ? true : undefined));
  const count = (a: Actions, item: string) => a.slots.reduce((n, s) => n + (s?.item === item ? s.qty : 0), 0);
  const before = await actions();
  const bench = await probe();
  await page.mouse.move(
    bench.origin.x + (4 * 16 + 8 - bench.view.left) * bench.zoom,
    bench.origin.y + (8 * 16 + 8 - bench.view.top) * bench.zoom,
  );
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForSelector('#a11y button:not([hidden]):text("Fabriquer")', { timeout: 5_000 }); // shown: the workbench opened
  // The first recipe takes the focus once the opening click is over (a moment later): Enter waits for it.
  await page.waitForFunction(() => (document.activeElement?.closest('#a11y') ?? null) !== null, undefined, {
    timeout: 5_000,
  });
  await page.keyboard.press('Enter'); // the planks, focused on opening
  const made = await poll('the planks confirmed', async () => {
    const a = await actions();
    return a.crafts === 0 && count(a, 'item.plank') === 2 ? a : undefined;
  });
  if (count(made, 'item.log') !== count(before, 'item.log') - 1)
    throw new Error(`a craft should take one log: ${count(before, 'item.log')} → ${count(made, 'item.log')}`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${outDir}/5g-workbench.png` });
  // A stone path from the pebble's stone, in the "Construction" tab (lot 4.5): the tab, then the recipe, by
  // keyboard. The stone's slot (7) frees, so the two paths land there.
  await page.focus('#a11y button:not([hidden]):text-is("Construction")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y button[aria-pressed="true"]:text-is("Construction")', { state: 'attached' });
  await page.focus('#a11y button:not([hidden]):text-matches("^Chemin de pierre")');
  await page.keyboard.press('Enter');
  const paved = await poll('the paths confirmed', async () => {
    const a = await actions();
    return a.crafts === 0 && a.slots[6]?.item === 'item.path.stone' ? a : undefined;
  });
  if (paved.slots[6]?.qty !== 2) throw new Error(`a stone should give two paths: ${JSON.stringify(paved.slots[6])}`);
  await page.keyboard.press('Escape');

  // Lay a path on the sand beside the character (key 7), then take it back with the pickaxe (key 4).
  const pathAt = { x: 6, y: 8 };
  const isPath = (o: { def: string; x: number; y: number }) =>
    o.def === 'object.path.stone' && o.x === pathAt.x && o.y === pathAt.y;
  const pointAt = async (tx: number, ty: number): Promise<void> => {
    const p = await probe();
    await page.mouse.move(
      p.origin.x + (tx * 16 + 8 - p.view.left) * p.zoom,
      p.origin.y + (ty * 16 + 8 - p.view.top) * p.zoom,
    );
  };
  await page.keyboard.press('Digit7');
  await pointAt(pathAt.x, pathAt.y);
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${outDir}/5h-preview.png` }); // the ghost of the path
  await page.mouse.down();
  await page.mouse.up();
  await poll('the path on the island', async () => ((await actions()).objects.some(isPath) ? true : undefined));
  await page.waitForTimeout(500);
  await page.keyboard.press('Digit4');
  await pointAt(pathAt.x, pathAt.y);
  await page.mouse.down();
  await page.mouse.up();
  const taken = await poll('the path taken back', async () => {
    const a = await actions();
    return a.pending === 0 && !a.objects.some(isPath) ? a : undefined;
  });
  if (count(taken, 'item.path.stone') !== 2) throw new Error('the path should be back in the bag');
  await page.mouse.move(4, 4);

  // Every tree falls, and a fruit tree's fruit falls at the first hit (lot 4.10), in full effects. Round the
  // berry bush (5, 7) to the young tree (3, 6): two hits of the axe (key 3) from its right, and it falls left
  // as the oak does (its fall composed after the oak's, lot 4.11); a walk along it above its stump, and its
  // wood flies to the bag. Then below the apple
  // tree (6, 2): one hit shakes its three apples to the ground, close enough to come to the bag once landed.
  // Back where the walk started, the pickaxe in hand again.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.keyboard.press('Digit3');
  await walkUntil('KeyD', 'x', '>=', 6 * 16 + 6);
  await walkUntil('KeyW', 'y', '<=', 6 * 16 + 10);
  await walkUntil('KeyA', 'x', '<=', 4 * 16 + 10);
  await poll('the walk to the young tree confirmed', async () => ((await probe()).pending === 0 ? true : undefined));
  const beforeFall = await actions();
  for (let hit = 0; hit < 2; hit++) {
    await pointAt(3, 6);
    await page.mouse.down();
    await page.mouse.up();
    if (hit === 1) {
      await page.waitForTimeout(330); // leaning far, predicted at once (frame 3 of 100 ms)
      await page.screenshot({ path: `${outDir}/5i-falling.png` });
      await page.waitForTimeout(270); // landed, its crown bursting into leaves
      await page.screenshot({ path: `${outDir}/5i-fallen.png` });
    } else await page.waitForTimeout(520);
  }
  await page.mouse.move(4, 4);
  await poll('the young tree felled', async () => {
    const a = await actions();
    return a.pending === 0 && a.ground >= 1 ? true : undefined;
  });
  await walkUntil('KeyW', 'y', '<=', 5 * 16 + 10);
  await walkUntil('KeyA', 'x', '<=', 2 * 16 + 10);
  const felled = await poll('the wood of the young tree', async () => {
    const a = await actions();
    return a.pending === 0 && a.ground === 0 ? a : undefined;
  });
  if (count(felled, 'item.log') !== count(beforeFall, 'item.log') + 1)
    throw new Error(
      `the young tree should give one log: ${count(beforeFall, 'item.log')} → ${count(felled, 'item.log')}`,
    );
  await walkUntil('KeyD', 'x', '>=', 6 * 16 + 6);
  await walkUntil('KeyW', 'y', '<=', 3 * 16 + 10);
  await poll('the walk to the apple tree confirmed', async () => ((await probe()).pending === 0 ? true : undefined));
  const fruitFalls = page.waitForFunction(
    () => (window as unknown as { __cozyActions: () => Actions }).__cozyActions().ground >= 3,
    undefined,
    { polling: 'raf', timeout: 5_000 },
  );
  await pointAt(6, 2);
  await page.mouse.down();
  await page.mouse.up();
  await fruitFalls; // the three apples, falling from the crown
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${outDir}/5j-shaken.png` });
  await page.mouse.move(4, 4);
  const shaken = await poll('the apples in the bag', async () => {
    const a = await actions();
    return a.pending === 0 && a.ground === 0 && count(a, 'item.apple') > 0 ? a : undefined;
  });
  if (count(shaken, 'item.apple') !== 3) throw new Error(`the apple tree gave ${count(shaken, 'item.apple')} apples`);
  await page.screenshot({ path: `${outDir}/5j-bare.png` }); // the apple tree without its apples
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await walkUntil('KeyS', 'y', '>=', 8 * 16 + 8);
  await walkUntil('KeyA', 'x', '<=', 5 * 16 + 8);
  await poll('the walk back confirmed', async () => ((await probe()).pending === 0 ? true : undefined));
  await page.keyboard.press('Digit4');

  // Walk right (physical key D: D on AZERTY and QWERTY alike), check the picture mid-walk, then run up
  // (physical key W: Z on AZERTY).
  const worldOnly = { x0: 0, y0: 480, x1: 760, y1: 740 }; // away from the names, the buttons and the hint
  // From where the walk starts (the dropped connection may have resumed on a new seat, elsewhere).
  const start = await probe();
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(450);
  const walking = await page.screenshot({ path: `${outDir}/6-walking.png` });
  const sharp = [await blurredPixels(page, walking, await probe(), worldOnly)];
  await page.waitForTimeout(70);
  sharp.push(await blurredPixels(page, await page.screenshot(), await probe(), worldOnly));
  await page.keyboard.up('KeyD');
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(400);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  const settled = await poll('the server to confirm the prediction', async () => {
    const p = await probe();
    const same = p.predicted && p.server && p.predicted.x === p.server.x && p.predicted.y === p.server.y;
    return p.pending === 0 && same ? p : undefined;
  });
  await page.screenshot({ path: `${outDir}/7-after-walk.png` });

  // While walking in every direction, the world never builds itself at the edges: every pixel of every
  // frame is drawn, and what was on screen stays identical once shifted by the camera's movement.
  interface Continuity {
    frames: number;
    movingFrames: number;
    comparedPixels: number;
    transparentPixels: number;
    mismatchedPixels: number;
    examples: unknown[];
  }
  const continuity = page.evaluate(
    (ms) => (window as unknown as { __cozyContinuity: (ms: number) => Promise<Continuity> }).__cozyContinuity(ms),
    3_600,
  );
  for (const [key, ms, run] of [
    ['KeyA', 900, false],
    ['KeyS', 600, false],
    ['KeyD', 900, true],
    ['KeyW', 700, false],
  ] as const) {
    if (run) await page.keyboard.down('ShiftLeft');
    await page.keyboard.down(key);
    await page.waitForTimeout(ms);
    await page.keyboard.up(key);
    if (run) await page.keyboard.up('ShiftLeft');
  }
  const seen = await continuity;
  console.log(`Continuity: ${JSON.stringify(seen)}`);
  if (seen.movingFrames < 20 || seen.transparentPixels > 0 || seen.mismatchedPixels > 0) {
    throw new Error(`the world builds itself at the edges while walking: ${JSON.stringify(seen)}`);
  }
  const [from, to] = [start.predicted, settled.predicted];
  if (!from || !to || to.x <= from.x || to.y >= from.y) {
    throw new Error(`the character did not walk right then up: ${JSON.stringify({ from, to })}`);
  }
  for (const { checked, blurred } of sharp) {
    if (checked < 1000 || blurred > 0) throw new Error(`blurred world pixels mid-walk: ${blurred} of ${checked}`);
  }
  // Settings (lot 3.8), from the game menu (Escape): the bag moves to another key, which works at once and
  // alone, the choice is kept in this browser; the defaults come back with one button.
  await page.keyboard.press('Escape');
  await page.waitForSelector('#a11y button:not([hidden]):text("Reprendre")');
  await page.focus('#a11y button:not([hidden]):text("Réglages")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y button[aria-label="Baisser : Musique"]', { state: 'attached' });
  await page.focus('#a11y button[aria-label="Baisser : Musique"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y p[role="status"]:text("Musique : 40 %")', { state: 'attached' });
  await page.screenshot({ path: `${outDir}/7b-settings.png` });
  await page.focus('#a11y button[aria-label="Touches"]');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button[aria-label="Changer la touche : Sac"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y p[role="status"]:text("Appuie sur une touche")', { state: 'attached' });
  await page.keyboard.press('KeyP');
  await page.waitForSelector('#a11y p[role="status"]:text("Sac : P")', { state: 'attached' });
  await page.keyboard.press('Escape'); // back to the first page
  await page.keyboard.press('Escape'); // settings closed: back to the game menu
  await page.waitForSelector('#a11y button:not([hidden]):text("Reprendre")');
  await page.keyboard.press('Escape'); // the game menu closed
  await page.waitForSelector('#a11y button:not([hidden]):text("Reprendre")', { state: 'detached' });
  // The bag's slots are in the semantic layer, hidden while it is closed.
  const bagSlot = '#a11y button:not([hidden]):text-matches("^Sac 1 :")';
  await page.keyboard.press('KeyI'); // the old key: nothing
  await page.waitForTimeout(300);
  if ((await page.locator(bagSlot).count()) !== 0) throw new Error('the old bag key still opens the bag');
  await page.keyboard.press('KeyP');
  await page.waitForSelector(bagSlot, { state: 'attached', timeout: 5000 });
  await page.keyboard.press('KeyP');
  await page.waitForSelector(bagSlot, { state: 'detached', timeout: 5000 });
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('thelessia.settings') ?? 'null') as unknown);
  const stored = kept as { volumes?: { music?: number }; bindings?: { bag?: string[] } } | null;
  if (stored?.volumes?.music !== 0.4 || stored.bindings?.bag?.[0] !== 'KeyP')
    throw new Error(`settings not kept: ${JSON.stringify(kept)}`);
  await page.keyboard.press('Escape');
  await page.focus('#a11y button:not([hidden]):text("Réglages")');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button[aria-label="Touches"]');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button[aria-label="Touches par défaut"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y p[role="status"]:text("Touches par défaut rétablies.")', { state: 'attached' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#a11y button:not([hidden]):text("Reprendre")');

  // A friend, in a browser of their own: the owner makes a visitor code (Accès, in the game menu), the
  // friend signs up, joins with it and visits; as a visitor, they change nothing; the owner takes the
  // access back (after a confirmation), and the friend is sent home at once, told why.
  await page.focus('#a11y button:not([hidden]):text("Accès")');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button:not([hidden]):text("Code pour un visiteur")');
  await page.keyboard.press('Enter');
  const codeText = await page
    .locator('#a11y section p', { hasText: 'Donne ce code' })
    .first()
    .textContent({ timeout: 10_000 });
  const code = /([A-Z0-9]{5}-[A-Z0-9]{5})/.exec(codeText ?? '')?.[1];
  if (!code) throw new Error(`no invitation code shown: ${codeText}`);
  await page.screenshot({ path: `${outDir}/8-invite-code.png` });
  await page.focus('#a11y button:not([hidden]):text("Retour")');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button:not([hidden]):text("Fermer")');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button:not([hidden]):text("Reprendre")');
  await page.keyboard.press('Enter');

  const friendContext = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
  const friend = await friendContext.newPage();
  friend.on('pageerror', (e) => errors.push(`friend: ${e.message}`));
  friend.on('console', (m) => unreadable(m.text()) && errors.push(`friend: ${m.text()}`));
  const friendEmail = `e2e-friend-${Date.now()}@example.com`;
  await friend.goto(origin);
  await play(friend);
  await friend.fill('input.field', friendEmail);
  await friend.press('input.field', 'Enter');
  await friend.waitForSelector('#a11y button:not([hidden]):text("Changer d’adresse")');
  const friendLink = await until('the friend’s magic link', () => {
    const after = serverOutput.slice(serverOutput.lastIndexOf(friendEmail));
    return /https?:\/\/\S+\/api\/auth\/magic-link\/verify\?\S+/.exec(after)?.[0];
  });
  await friend.goto(friendLink);
  await play(friend);
  await friend.waitForSelector('#a11y button:not([hidden]):text("Créer mon île")');
  await friend.locator('input.field').nth(0).fill('Lou');
  await friend.locator('input.field').nth(1).fill('Île de Lou');
  await friend.locator('input.field').nth(1).press('Enter');
  await friend.waitForSelector('#a11y button:not([hidden]):text("Rejoindre avec un code")');
  await friend.focus('#a11y button:not([hidden]):text("Rejoindre avec un code")');
  await friend.keyboard.press('Enter');
  await friend.locator('input.field').first().fill(code.toLowerCase());
  await friend.locator('input.field').first().press('Enter');
  const visitButton = `#a11y button:not([hidden]):text("Visiter L'Île aux Pins (Zoé)")`; // the name as the server normalised it
  await friend.waitForSelector(visitButton);
  await friend.focus(visitButton);
  await friend.keyboard.press('Enter');
  await friend.waitForSelector('#a11y button:not([hidden]):text("Menu")', { timeout: 15_000 });
  await poll('the friend on the island, for the owner', async () =>
    (await page.evaluate(() => document.querySelectorAll('#a11y *').length)) > 0 ? true : undefined,
  );
  // As a visitor: the flower beside the arrival stays (refused at once, nothing sent).
  const friendActions = (): Promise<Actions> =>
    friend.evaluate(() => (window as unknown as { __cozyActions: () => Actions }).__cozyActions());
  await friend.waitForTimeout(800);
  await friend.keyboard.press('KeyE');
  await friend.waitForTimeout(500);
  const visited = await friendActions();
  if (visited.pending !== 0 || visited.slots.some((s) => s && s.item.startsWith('item.flower')))
    throw new Error('a visitor changed the island');
  await friend.screenshot({ path: `${outDir}/9-visitor.png` });

  // What the friend may do, set by the owner on the friend's page (lot 4.7): made a member, then building
  // taken back alone. Each change reaches the friend's game at once, with no reconnection: their game menu
  // offers "Construire", then no longer does.
  await page.keyboard.press('Escape');
  await page.focus('#a11y button:not([hidden]):text("Accès")');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button:not([hidden]):text("Membres")');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button:not([hidden]):text("Lou : visiteur")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y h2:text-is("Lou")');
  await page.focus('#a11y button:not([hidden]):text("Rendre membre")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y button:not([hidden])[aria-pressed="true"]:text("Construire : oui")');
  /** Whether the friend's game menu offers building now (opened afresh: it is made when it opens). */
  const friendMayBuild = async (): Promise<boolean> => {
    await friend.keyboard.press('Escape');
    await friend.waitForSelector('#a11y button:not([hidden]):text("Reprendre")');
    const offered = (await friend.locator('#a11y button:not([hidden]):text-is("Construire")').count()) > 0;
    await friend.focus('#a11y button:not([hidden]):text("Reprendre")');
    await friend.keyboard.press('Enter');
    await friend.waitForSelector('#a11y button:not([hidden]):text("Reprendre")', { state: 'detached' });
    return offered;
  };
  await poll('the friend allowed to build', async () => ((await friendMayBuild()) ? true : undefined));
  await page.focus('#a11y button:not([hidden]):text("Construire : oui")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y button:not([hidden])[aria-pressed="false"]:text("Construire : non")');
  if ((await page.locator('#a11y button:not([hidden])[aria-pressed="true"]:text("Récolter : oui")').count()) !== 1)
    throw new Error('taking building back should leave harvesting');
  await poll('the friend no longer allowed to build', async () => ((await friendMayBuild()) ? undefined : true));
  await page.screenshot({ path: `${outDir}/9c-member-permissions.png` });

  // The owner takes the access back: asked to confirm (Annuler first, and first focused), then the friend
  // is sent home at once, told why.
  await page.focus('#a11y button:not([hidden]):text("Retirer de l’île")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y h2:text("Retirer Lou ?")');
  const focused = await page.evaluate(() => document.activeElement?.textContent ?? '');
  if (focused !== 'Annuler') throw new Error(`the confirmation should focus Annuler, not ${focused}`);
  await page.screenshot({ path: `${outDir}/9b-confirm.png` });
  await page.focus('#a11y button:not([hidden]):text-is("Retirer")');
  await page.keyboard.press('Enter');
  await friend.waitForSelector('#a11y section p:text("Ton accès à cette île a été retiré.")', { timeout: 10_000 });
  await friend.screenshot({ path: `${outDir}/10-revoked.png` });
  await friendContext.close();
  await page.waitForSelector('#a11y h2:text-is("Membres")');
  if ((await page.locator('#a11y button:not([hidden]):text("Lou :")').count()) !== 0)
    throw new Error('Lou should be gone from the members');
  await page.focus('#a11y button:not([hidden]):text("Retour")');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button:not([hidden]):text("Fermer")');
  await page.keyboard.press('Enter');

  await page.focus('#a11y button:not([hidden]):text("Quitter l’île")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y button:not([hidden]):text("Entrer sur l’île")');

  // Extending the island (phase 4). The first extension costs more than a short scenario can gather: once
  // the player has left (their bag saved and released), logs and stones are put in it straight in the
  // database, as test data. Back on the island: the game menu, "Agrandir l'île", the place nearest the
  // player (south of the arrival) shown half seen with its cost, a question, and the new land for good;
  // the player then walks onto it (the client's and the server's collisions both know it).
  const owner = (await page.evaluate(() => fetch('/api/me').then((r) => r.json() as Promise<unknown>))) as {
    player: { characterId: string };
  };
  await giveItems(owner.player.characterId, [
    { item: 'item.log', qty: 40 },
    { item: 'item.stone', qty: 20 },
    { item: 'item.fence', qty: 3 },
    { item: 'item.rug.green', qty: 1 },
    { item: 'item.table', qty: 1 },
    { item: 'item.chair', qty: 1 },
    { item: 'item.house', qty: 1 },
    { item: 'item.log', qty: 1 }, // sold at the merchant's crate (lot 6.3)
    { item: 'item.pumpkin', qty: 2 }, // sold too: Solins for the extension (lot 6.5)
  ]);
  await page.focus('#a11y button:not([hidden]):text("Entrer sur l’île")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y button:not([hidden]):text("Menu")', { timeout: 15_000 });
  await poll('the character back', async () => ((await probe()).predicted ? true : undefined));
  // The merchant's crate (lot 6.3), by the dock, within reach of the arrival: pointing at it opens it; the
  // logs are chosen, their price shown (one and all) before selling; "Vendre 1" is pressed, then one log
  // leaves the bag and its Solins arrive in the HUD, once.
  const logsOf = (a: Actions) => a.slots.reduce((n, s) => n + (s?.item === 'item.log' ? s.qty : 0), 0);
  const atCrate = await probe();
  await page.mouse.move(
    atCrate.origin.x + (9 * 16 + 8 - atCrate.view.left) * atCrate.zoom,
    atCrate.origin.y + (8 * 16 + 8 - atCrate.view.top) * atCrate.zoom,
  );
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForSelector('#a11y button:not([hidden]):text("Tout vendre")', { timeout: 5_000 });
  await poll('the bag with its logs', async () =>
    (await actions()).slots.some((s) => s?.item === 'item.log') ? true : undefined,
  );
  await page.locator('#a11y button:not([hidden])').filter({ hasText: ': Bûche' }).last().dispatchEvent('click');
  await page.waitForSelector('#a11y button:not([hidden]):text("Tout : ")', { timeout: 5_000 });
  await page.screenshot({ path: `${outDir}/6a-crate-offer.png` });
  const logsBefore = logsOf(await actions());
  await page.locator('#a11y button:not([hidden])').filter({ hasText: 'Vendre 1 : ' }).dispatchEvent('click');
  await poll('the sale confirmed', async () => (logsOf(await actions()) === logsBefore - 1 ? true : undefined));
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('#a11y p')].some(
        (p) => /^\d+ Solins$/.test(p.textContent ?? '') && !p.textContent?.startsWith('0 '),
      ),
    undefined,
    { timeout: 5_000 },
  );
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${outDir}/6b-crate-sold.png` });
  // The counter (lot 6.4): two pumpkins sold too (enough for the extension's Solins, lot 6.5), then the "Acheter" tab, wheat seeds chosen, one bought.
  const crateButton = (text: string) => page.locator('#a11y button:not([hidden])').filter({ hasText: text });
  await crateButton(': Citrouille').last().dispatchEvent('click');
  await crateButton('Tout : ').dispatchEvent('click');
  await poll('the pumpkins sold', async () =>
    (await actions()).slots.some((s) => s?.item === 'item.pumpkin') ? undefined : true,
  );
  const seedsOf = (a: Actions) => a.slots.reduce((n, s) => n + (s?.item === 'item.wheat.seeds' ? s.qty : 0), 0);
  const seedsBefore = seedsOf(await actions());
  await crateButton('Acheter').first().dispatchEvent('click');
  await crateButton(': Graines de blé').last().dispatchEvent('click');
  await crateButton('Acheter 1 : ').dispatchEvent('click');
  await poll('the seeds bought', async () => (seedsOf(await actions()) === seedsBefore + 1 ? true : undefined));
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${outDir}/6c-crate-bought.png` });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  const modulesBefore = (await actions()).modules;
  await page.keyboard.press('Escape');
  await page.focus('#a11y button:not([hidden]):text("Agrandir l’île")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y p[role="status"]:text("Emplacement")', { state: 'attached' });
  await page.waitForTimeout(700); // the camera glides to the place
  await page.screenshot({ path: `${outDir}/11-extension-plan.png` });
  await page.focus('#a11y button:not([hidden]):text-is("Agrandir")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y h2:text("Agrandir l’île ici ?")');
  await page.focus('#a11y button:not([hidden]):text-is("Oui, agrandir")');
  await page.keyboard.press('Enter');
  const grown = await poll('the new module', async () => {
    const a = await actions();
    return a.modules.length === modulesBefore.length + 1 ? a : undefined;
  });
  const added = grown.modules.filter((key) => !modulesBefore.includes(key));
  if (added.join() !== '0,1') throw new Error(`the island should have grown south of the arrival: ${added.join()}`);
  // Answered (once saved): the panel goes, the camera stays on the new land while it appears, then returns.
  await page.waitForSelector('#a11y p[role="status"]:text("Emplacement")', { state: 'detached', timeout: 10_000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${outDir}/12-extended.png` });
  await page.waitForTimeout(1200);
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(2500);
  await page.keyboard.up('KeyS');
  const onNewLand = await poll('the server to confirm the walk', async () => {
    const p = await probe();
    const same = p.predicted && p.server && p.predicted.x === p.server.x && p.predicted.y === p.server.y;
    return p.pending === 0 && same ? p : undefined;
  }).catch(async (error: unknown) => {
    console.error(JSON.stringify({ presence: await probe(), modules: (await actions()).modules, errors }));
    throw error;
  });
  if ((onNewLand.predicted?.y ?? 0) <= 10 * 16 * 16)
    throw new Error(`the player should walk onto the new land: ${JSON.stringify(onNewLand.predicted)}`);
  await page.screenshot({ path: `${outDir}/13-on-new-land.png` });

  // Build mode (lot 4.4), with C: a fence chosen in its panel, placed three tiles away with the pointer
  // (farther than the hand reaches), lifted and set down two tiles further, lifted again and put back with
  // Escape (nothing sent), then taken back into the bag with X, without a tool. The server agrees each time.
  await page.keyboard.press('KeyC');
  await page.waitForSelector('#a11y p[role="status"]:text-matches("^Construire")', { state: 'attached' });
  const fenceEntry = '#a11y button:not([hidden]):text-matches("^Objet [1-8] : Clôture")';
  await page.focus(fenceEntry);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y p[role="status"]:text-matches("^Construire. Clôture")', { state: 'attached' });
  const fencesInBag = (a: Actions): number => a.slots.reduce((n, s) => n + (s?.item === 'item.fence' ? s.qty : 0), 0);
  const fencesBefore = fencesInBag(await actions());
  let builder = await probe();
  const feet = {
    x: Math.floor((builder.predicted?.x ?? 0) / 256),
    y: Math.floor(((builder.predicted?.y ?? 0) - 1) / 256),
  };
  const onScreen = (tx: number, ty: number) => ({
    x: builder.origin.x + (tx * 16 + 8 - builder.view.left) * builder.zoom,
    y: builder.origin.y + (ty * 16 + 8 - builder.view.top) * builder.zoom,
  });
  const fenceAt = (a: Actions, x: number, y: number): boolean =>
    a.objects.some((o) => o.def === 'object.fence' && o.x === x && o.y === y);
  const settledBuild = (what: string, check: (a: Actions) => boolean) =>
    poll(what, async () => {
      const a = await actions();
      return a.builds === 0 && check(a) ? a : undefined;
    });
  // Two free tiles, three and four tiles away, as the ghost shows them (the land around depends on the walk).
  // No ghost over an object (it would be lifted): such a tile does not fit.
  const fits = async (tile: { x: number; y: number }, key: string): Promise<boolean> => {
    const at = onScreen(tile.x, tile.y);
    await page.mouse.move(at.x, at.y);
    const shown = await poll(
      `the ghost at ${tile.x},${tile.y}`,
      async () => {
        const preview = (await actions()).preview;
        return preview?.key === `${key}@${tile.x},${tile.y}` ? preview : undefined;
      },
      1_000,
    ).catch(() => undefined);
    return shown?.valid ?? false;
  };
  const candidates = [-3, 3]
    .flatMap((dx) => [0, -1, 1, -2, 2].map((dy) => ({ x: feet.x + dx, y: feet.y + dy })))
    .filter((tile) => tile.x >= 0);
  let first: { x: number; y: number } | undefined;
  for (const tile of candidates) if (!first && (await fits(tile, 'object.fence'))) first = tile;
  if (!first) throw new Error(`no free tile for the fence around ${JSON.stringify(feet)}`);
  const clickTile = async (tile: { x: number; y: number }): Promise<void> => {
    const at = onScreen(tile.x, tile.y);
    await page.mouse.move(at.x, at.y);
    await page.waitForTimeout(150);
    await page.mouse.down();
    await page.mouse.up();
  };
  await clickTile(first);
  const placed = await settledBuild('the fence placed', (a) => fenceAt(a, first.x, first.y));
  if (fencesInBag(placed) !== fencesBefore - 1) throw new Error('placing a fence did not take one from the bag');
  await page.screenshot({ path: `${outDir}/14-build-placed.png` });
  await clickTile(first); // lifted
  const carried = await poll('the fence lifted', async () => (await actions()).carrying);
  let second: { x: number; y: number } | undefined;
  for (const tile of candidates) {
    if (!second && (tile.x !== first.x || tile.y !== first.y) && (await fits(tile, carried))) second = tile;
  }
  if (!second) throw new Error(`no free tile to set the fence down around ${JSON.stringify(feet)}`);
  const ghost = onScreen(second.x, second.y);
  await page.screenshot({ path: `${outDir}/15-build-carrying.png` });
  await clickTile(second); // set down
  await settledBuild('the fence moved', (a) => fenceAt(a, second.x, second.y) && !fenceAt(a, first.x, first.y));
  await clickTile(second); // lifted again, then put back with Escape: nothing sent, build mode still open
  await poll('the fence lifted again', async () => ((await actions()).carrying ? true : undefined));
  await page.keyboard.press('Escape');
  const putBack = await actions();
  if (putBack.carrying || !putBack.building || !fenceAt(putBack, second.x, second.y) || putBack.builds !== 0)
    throw new Error(`Escape should put the fence back and keep build mode: ${JSON.stringify(putBack)}`);
  await page.mouse.move(ghost.x, ghost.y);
  await page.waitForTimeout(300); // the hand's cadence
  await page.keyboard.press('KeyX');
  const takenBack = await settledBuild('the fence taken back', (a) => !fenceAt(a, second.x, second.y));
  if (fencesInBag(takenBack) !== fencesBefore) throw new Error('taking the fence back did not return it to the bag');

  // Furniture (lot 4.5): a rug, a table set on it (the floor takes something standing), a chair turned with R
  // before it is placed, then turned again where it stands; all taken back into the bag.
  const choose = async (name: string): Promise<void> => {
    await page.focus(`#a11y button:not([hidden]):text-matches("^Objet [1-8] : ${name}$")`);
    await page.keyboard.press('Enter');
    await page.waitForSelector(`#a11y p[role="status"]:text-matches("^Construire. ${name}")`, { state: 'attached' });
  };
  const objectAt = (a: Actions, def: string, tile: { x: number; y: number }): boolean =>
    a.objects.some((o) => o.def === def && o.x === tile.x && o.y === tile.y);
  await choose('Tapis vert');
  let rugTile: { x: number; y: number } | undefined;
  for (const tile of candidates) if (!rugTile && (await fits(tile, 'object.rug.green'))) rugTile = tile;
  if (!rugTile) throw new Error(`no free tile for the rug around ${JSON.stringify(feet)}`);
  const rugAt = rugTile;
  await clickTile(rugAt);
  await settledBuild('the rug laid', (a) => objectAt(a, 'object.rug.green', rugAt));
  await choose('Table');
  if (!(await fits(rugAt, 'object.table'))) throw new Error('a table should go on the rug');
  await clickTile(rugAt);
  await settledBuild(
    'the table on the rug',
    (a) => objectAt(a, 'object.table', rugAt) && objectAt(a, 'object.rug.green', rugAt),
  );
  await choose('Chaise');
  let chairTile: { x: number; y: number } | undefined;
  for (const tile of candidates) if (!chairTile && (await fits(tile, 'object.chair.right'))) chairTile = tile;
  if (!chairTile) throw new Error(`no free tile for the chair around ${JSON.stringify(feet)}`);
  const chairAt = chairTile;
  await page.keyboard.press('KeyR'); // its ghost on a free tile, facing left now
  if (!(await fits(chairAt, 'object.chair.left'))) throw new Error('R should turn the chair before it is placed');
  await clickTile(chairAt);
  await settledBuild('the chair placed facing left', (a) => objectAt(a, 'object.chair.left', chairAt));
  await page.waitForTimeout(300); // the hand's cadence
  await page.keyboard.press('KeyR'); // pointing at it: turned where it stands
  await settledBuild('the chair turned to the right', (a) => objectAt(a, 'object.chair.right', chairAt));
  await page.screenshot({ path: `${outDir}/16-furniture.png` });
  for (const [tile, what] of [
    [rugAt, 'the table'],
    [rugAt, 'the rug'],
    [chairAt, 'the chair'],
  ] as const) {
    const at = onScreen(tile.x, tile.y);
    await page.mouse.move(at.x, at.y);
    await page.waitForTimeout(300);
    const before = (await actions()).objects.length;
    await page.keyboard.press('KeyX');
    await settledBuild(`${what} taken back`, (a) => a.objects.length === before - 1);
  }
  const tidied = await actions();
  for (const item of ['item.rug.green', 'item.table', 'item.chair'])
    if (!tidied.slots.some((s) => s?.item === item)) throw new Error(`${item} did not come back to the bag`);
  await page.keyboard.press('KeyC');
  await page.waitForSelector('#a11y p[role="status"]:text-matches("^Construire")', { state: 'detached' });
  if ((await actions()).building) throw new Error('C did not close build mode');

  // The house (lot 4.6), on the plot every extension keeps clear (its tiles x 4 to 8, y 4 to 9): the player
  // walks to the bottom row of the new land, under the door's column, and builds it right before them. Then
  // in through the door (it opens, the roof fades away), a chair set inside, and out again (the roof comes
  // back, the door shuts once no one stands at it).
  const house = { x: 4, y: 18 }; // front wall on row 18, back wall on row 14
  const door = { x: house.x + 2, y: house.y };
  const doorCentre = door.x * 16 + 8;
  type HouseState = Probe['houses'][number];
  const houseState = async (): Promise<HouseState | undefined> =>
    (await probe()).houses.find((h) => h.x === house.x && h.y === house.y);
  const settledCamera = () =>
    poll('the camera settled', async () => {
      const before = await probe();
      await page.waitForTimeout(120);
      const after = await probe();
      return before.view.left === after.view.left && before.view.top === after.view.top ? after : undefined;
    });
  const walked = async (what: string, walk: () => Promise<void>): Promise<void> => {
    await walk().catch(async (error: unknown) => {
      console.error(JSON.stringify({ what, presence: await probe() }));
      throw error;
    });
    await poll(`${what}, confirmed`, async () => ((await probe()).pending === 0 ? true : undefined));
  };
  const toggleBuild = async (open: boolean): Promise<void> => {
    await page.keyboard.press('KeyC');
    await page.waitForSelector('#a11y p[role="status"]:text-matches("^Construire")', {
      state: open ? 'attached' : 'detached',
    });
  };
  // Column 5 runs clear from the top of every extension to its shore (the arrival column may not: a rock).
  const lane = 5 * 16 + 8;
  const across = async (what: string, line: number): Promise<void> => {
    const x = ((await probe()).predicted?.x ?? 0) / 16;
    if (x < line - 2) await walked(what, () => walkUntil('KeyD', 'x', '>=', line - 1));
    if (x > line + 2) await walked(what, () => walkUntil('KeyA', 'x', '<=', line + 1));
  };
  await across('the walk to the clear lane', lane);
  await walked('the walk to the shore', () => walkUntil('KeyS', 'y', '>=', (door.y + 1) * 16 + 8));
  await across('the walk to the doorstep', doorCentre);
  await toggleBuild(true);
  builder = await settledCamera();
  await choose('Maison');
  if (!(await fits(house, 'object.house')))
    throw new Error(`the house should fit on the plot: ${JSON.stringify({ presence: await probe(), house })}`);
  await clickTile(house);
  const built = await settledBuild('the house built', (a) => objectAt(a, 'object.house', house));
  if (built.slots.some((s) => s?.item === 'item.house')) throw new Error('the house should leave the bag');
  await toggleBuild(false);
  // Outside, at its door: the roof over it all, the door open for the player standing before it.
  await poll('the roof over the house, its door open', async () => {
    const state = await houseState();
    return state?.roof === 1 && state.door === 'open' ? state : undefined;
  });
  await page.mouse.move(4, 4);
  await page.screenshot({ path: `${outDir}/17-house.png` });
  await walked('the walk into the house', () => walkUntil('KeyW', 'y', '<=', (door.y - 2) * 16 + 8));
  await poll('the roof faded away over the player inside', async () => {
    const state = await houseState();
    return state?.roof === 0 ? state : undefined;
  });
  await toggleBuild(true);
  builder = await settledCamera();
  await choose('Chaise');
  const inside = { x: house.x, y: door.y - 2 }; // by the left wall, on the player's row
  const facing = (await fits(inside, 'object.chair.right'))
    ? 'object.chair.right'
    : (await fits(inside, 'object.chair.left'))
      ? 'object.chair.left'
      : undefined;
  if (!facing) throw new Error(`a chair should fit inside the house at ${JSON.stringify(inside)}`);
  await clickTile(inside);
  await settledBuild('the chair inside the house', (a) => objectAt(a, facing, inside));
  await page.mouse.move(4, 4);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${outDir}/18-house-inside.png` });
  await toggleBuild(false);
  await walked('the walk out of the house', () => walkUntil('KeyS', 'y', '>=', (door.y + 1) * 16 + 8));
  await poll('the roof back over the house', async () => {
    const state = await houseState();
    return state?.roof === 1 ? state : undefined;
  });
  await walked('the walk away from the door', () => walkUntil('KeyD', 'x', '>=', (door.x + 2) * 16 + 8));
  await poll('the door shut behind the player', async () => ((await houseState())?.door === 'shut' ? true : undefined));

  // The register of the island's extensions (lot 4.7), from the game menu: who paid what, and when.
  await page.keyboard.press('Escape');
  await page.focus('#a11y button:not([hidden]):text("Accès")');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button:not([hidden]):text("Registre des extensions")');
  await page.keyboard.press('Enter');
  // The first entry: the module south of the arrival, paid by the owner in logs (among other things).
  await page
    .locator('#a11y section p', { hasText: /1\. sud \(0, 1\), .+, payée par Zoé : Bûche × \d+/ })
    .first()
    .waitFor({ state: 'attached' });
  await page.screenshot({ path: `${outDir}/19-register.png` });
  await page.focus('#a11y button:not([hidden]):text("Retour")');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button:not([hidden]):text("Fermer")');
  await page.keyboard.press('Enter');
  await page.focus('#a11y button:not([hidden]):text("Reprendre")');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.focus('#a11y button:not([hidden]):text("Quitter l’île")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#a11y button:not([hidden]):text("Entrer sur l’île")');

  // Keyboard path through the semantic layer: Tab to the button, Enter to sign out.
  await page.focus('#a11y button:not([hidden]):text("Se déconnecter")');
  await page.keyboard.press('Enter');
  await page.waitForSelector('input.field');
  const session: unknown = await page.evaluate(() =>
    fetch('/api/auth/get-session').then((r) => r.json() as Promise<unknown>),
  );
  if (session !== null) throw new Error('still signed in after sign-out');

  if (errors.length > 0) throw new Error(`Browser errors:\n  - ${errors.join('\n  - ')}`);
  console.log(
    `E2E passed: title screen and credits, link followed, island created once (asked twice), home after reload, island entered, walked on at 150 ms and 2 % loss (pebble picked once, a dropped connection resumed, toolbar and bag by keyboard, oak felled with the axe and its logs picked up from the ground, a young tree felled and an apple tree shaken of its three apples at the first hit, a plot tilled, sown and watered, planks and a path made at the workbench, the path laid and taken back, prediction confirmed, a volume and the bag key changed in the settings and kept, a friend invited as a visitor who changed nothing, made a member then denied building alone (felt at once), and sent home when removed after a confirmation, the island extended south and walked onto, a fence placed, moved, put back and taken back in build mode, a table set on a rug and a chair turned, a log and pumpkins sold at the merchant's crate for Solins and seeds bought there, a house built and walked into, its roof faded and a chair set inside, the register of extensions read, crisp pixels, no pop-in at the edges), left, signed out (screenshots in build/client/)`,
  );
} catch (error) {
  // The page as it was, and the server's side of the story (local test accounts only; the mail key is blanked).
  const [open] = browser.contexts().flatMap((context) => context.pages());
  await open?.screenshot({ path: `${outDir}/failure.png` }).catch(() => undefined);
  // The controls of the semantic layer: what a selector could have matched, and what was hidden.
  const controls = await open
    ?.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#a11y button, #a11y h2')]
        .map((e) => `${e.tagName.toLowerCase()}${e.hidden ? ' (hidden)' : ''}: ${e.textContent}`)
        .join(String.fromCharCode(10)),
    )
    .catch(() => '');
  console.error(`--- semantic layer ---
${controls ?? ''}`);
  console.error(`--- end of the server output ---
${serverOutput.slice(-4000)}`);
  throw error;
} finally {
  await browser.close();
  await vite.close();
  server.kill();
}
