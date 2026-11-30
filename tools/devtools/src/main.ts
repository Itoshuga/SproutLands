// Sprite and animation viewer (lot 1.8): reads the atlas built by `pnpm assets:build` and shows every
// animation (played at its real frame durations, with pivot and bounds), sprite set and tileset (with
// blob-47 masks), plus the provenance of each entry. Development only.
import type { AtlasDescription, AtlasFrame } from '@cozy/asset-pipeline/atlas-format';
import { MODULE_TEMPLATES, previewModule } from './module-preview.ts';

type Entry =
  | { kind: 'animation'; id: string; group: string }
  | { kind: 'sprites'; id: string; group: string }
  | { kind: 'tileset'; id: string; group: string }
  | { kind: 'font'; id: string; group: string }
  | { kind: 'module'; id: string; group: string };

const DIRECTIONS = ['down', 'up', 'right', 'left'] as const;
const $ = <T extends HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
};

const atlas = (await (await fetch('/atlas.json')).json()) as AtlasDescription;
const image = new Image();
image.src = `/${atlas.image}`;
await image.decode();

const state = {
  zoom: 6,
  playing: true,
  frame: 0,
  elapsed: 0,
  showPivot: true,
  current: null as Entry | null,
  joined: false,
};
let stopAnimation: (() => void) | null = null;

// ------------------------------------------------------------------------------------- entries
const sheets = new Set(Object.keys(atlas.animations).map((id) => id.slice(0, id.indexOf('/'))));
const entries: Entry[] = [
  ...Object.keys(atlas.animations)
    .sort()
    .map((id): Entry => ({ kind: 'animation', id, group: id.slice(0, id.indexOf('/')) })),
  ...Object.keys(atlas.provenance)
    .filter((id) => !sheets.has(id) && !(id in atlas.tilesets) && !(id in atlas.fonts))
    .sort()
    .map((id): Entry => ({ kind: 'sprites', id, group: 'jeux de sprites' })),
  ...Object.keys(atlas.tilesets)
    .sort()
    .map((id): Entry => ({ kind: 'tileset', id, group: 'tilesets' })),
  ...Object.keys(atlas.fonts)
    .sort()
    .map((id): Entry => ({ kind: 'font', id, group: 'polices' })),
  ...MODULE_TEMPLATES().map((id): Entry => ({ kind: 'module', id, group: 'modules d’île' })),
];

$('#atlas-info').textContent =
  `${atlas.width}×${atlas.height} px · ${Object.keys(atlas.frames).length} images · mode ${atlas.mode}` +
  (atlas.mode === 'dev' ? ' (peut contenir des assets réservés au prototypage)' : '');

function renderEntries(filter: string): void {
  const nav = $('#entries');
  nav.replaceChildren();
  let lastGroup = '';
  for (const entry of entries) {
    if (filter && !entry.id.toLowerCase().includes(filter.toLowerCase())) continue;
    if (entry.group !== lastGroup) {
      const heading = document.createElement('h2');
      heading.textContent = entry.group;
      nav.append(heading);
      lastGroup = entry.group;
    }
    const button = document.createElement('button');
    button.textContent = entry.kind === 'animation' ? entry.id.slice(entry.group.length + 1) : entry.id;
    button.setAttribute('aria-current', String(state.current?.id === entry.id));
    button.addEventListener('click', () => select(entry));
    nav.append(button);
  }
}
$<HTMLInputElement>('#filter').addEventListener('input', (e) => renderEntries((e.target as HTMLInputElement).value));

// -------------------------------------------------------------------------------------- drawing
function canvasFor(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.imageSmoothingEnabled = false;
  return [canvas, ctx];
}

/** Transparency checkerboard over the rectangle (ox, oy, width, height). */
function checker(ctx: CanvasRenderingContext2D, width: number, height: number, cell: number, ox = 0, oy = 0): void {
  for (let y = 0; y < height; y += cell) {
    for (let x = 0; x < width; x += cell) {
      ctx.fillStyle = (x / cell + y / cell) % 2 ? '#3a3644' : '#312e39';
      ctx.fillRect(ox + x, oy + y, Math.min(cell, width - x), Math.min(cell, height - y));
    }
  }
}

/** Draws one frame scaled by `zoom` at (ox, oy), with its bounds and pivot. */
function drawFrame(ctx: CanvasRenderingContext2D, f: AtlasFrame, ox: number, oy: number, zoom: number): void {
  ctx.drawImage(image, f.x, f.y, f.w, f.h, ox, oy, f.w * zoom, f.h * zoom);
  if (!state.showPivot) return;
  ctx.strokeStyle = 'rgba(232, 184, 90, 0.6)';
  ctx.lineWidth = 1;
  ctx.strokeRect(ox + 0.5, oy + 0.5, f.w * zoom - 1, f.h * zoom - 1);
  const px = ox + f.pivotX * zoom;
  const py = oy + f.pivotY * zoom;
  ctx.strokeStyle = '#ff4d6d';
  ctx.beginPath();
  ctx.moveTo(px - 6, py + 0.5);
  ctx.lineTo(px + 6, py + 0.5);
  ctx.moveTo(px + 0.5, py - 6);
  ctx.lineTo(px + 0.5, py + 6);
  ctx.stroke();
}

function frame(id: string): AtlasFrame {
  const f = atlas.frames[id];
  if (!f) throw new Error(`Unknown frame ${id}`);
  return f;
}

// --------------------------------------------------------------------------------------- views
function showAnimation(id: string): void {
  const animation = atlas.animations[id];
  if (!animation) return;
  const first = frame(animation.frames[0] ?? '');
  const [canvas, ctx] = canvasFor(first.w * state.zoom + 32, first.h * state.zoom + 32);
  $('#stage').replaceChildren(canvas);
  const paint = (): void => {
    const current = frame(animation.frames[state.frame] ?? '');
    checker(ctx, canvas.width, canvas.height, state.zoom * 4);
    drawFrame(ctx, current, 16, 16, state.zoom);
    $('#details').textContent = [
      `${id} — image ${state.frame + 1}/${animation.frames.length} · ${animation.frameMs} ms par image · ` +
        `cycle ${animation.frameMs * animation.frames.length} ms · ${animation.loop ? 'en boucle' : 'une fois'}`,
      `frame ${animation.frames[state.frame] ?? ''} · ${current.w}×${current.h} px · pivot (${current.pivotX}, ${current.pivotY})`,
      provenanceOf(id),
    ].join('\n');
  };
  let last = performance.now();
  let handle = 0;
  const tick = (now: number): void => {
    if (state.playing) {
      state.elapsed += now - last;
      while (state.elapsed >= animation.frameMs) {
        state.elapsed -= animation.frameMs;
        const next = state.frame + 1;
        state.frame = next < animation.frames.length ? next : animation.loop ? 0 : state.frame;
      }
    }
    last = now;
    paint();
    handle = requestAnimationFrame(tick);
  };
  handle = requestAnimationFrame(tick);
  stopAnimation = () => cancelAnimationFrame(handle);
}

function showSprites(setId: string): void {
  const grid = document.createElement('div');
  grid.className = 'grid';
  const ids = Object.keys(atlas.frames).filter((id) => id.startsWith(`${setId}/`));
  for (const id of ids) {
    const f = frame(id);
    const zoom = Math.max(2, Math.min(state.zoom, Math.floor(128 / Math.max(f.w, f.h))));
    const [canvas, ctx] = canvasFor(f.w * zoom, f.h * zoom);
    checker(ctx, canvas.width, canvas.height, zoom * 4);
    drawFrame(ctx, f, 0, 0, zoom);
    const figure = document.createElement('figure');
    const caption = document.createElement('figcaption');
    caption.textContent = `${id.slice(setId.length + 1)} (${f.pivotX},${f.pivotY})`;
    figure.append(canvas, caption);
    grid.append(figure);
  }
  $('#stage').replaceChildren(grid);
  $('#details').textContent = `${setId} — ${ids.length} sprites · pivot affiché en rouge\n${provenanceOf(setId)}`;
}

function showTileset(id: string): void {
  const tileset = atlas.tilesets[id];
  if (!tileset) return;
  const maskOf = new Map<string, string>();
  for (const [mask, frames] of Object.entries(tileset.blob ?? {})) {
    frames.forEach((f, i) => maskOf.set(f, i === 0 ? mask : `${mask}′`));
  }
  const zoom = Math.max(2, Math.min(state.zoom, 4));
  const cell = tileset.tileSize * zoom;
  const [canvas, ctx] = canvasFor(tileset.columns * (cell + 2), tileset.rows * (cell + 2));
  ctx.font = '10px ui-monospace, monospace';
  tileset.tiles.forEach((tile, index) => {
    const x = (index % tileset.columns) * (cell + 2);
    const y = Math.floor(index / tileset.columns) * (cell + 2);
    checker(ctx, cell, cell, zoom * 4, x, y);
    if (!tile) return;
    ctx.drawImage(image, frame(tile).x, frame(tile).y, tileset.tileSize, tileset.tileSize, x, y, cell, cell);
    ctx.fillStyle = 'rgba(29, 27, 34, 0.75)';
    ctx.fillRect(x, y, cell, 12);
    ctx.fillStyle = '#ece6d8';
    ctx.fillText(`#${index}${maskOf.has(tile) ? ` m${maskOf.get(tile) ?? ''}` : ''}`, x + 2, y + 9);
  });
  $('#stage').replaceChildren(canvas);
  $('#details').textContent =
    `${id} — ${tileset.columns}×${tileset.rows} tuiles de ${tileset.tileSize} px` +
    (tileset.blob
      ? ` · autotile blob-47 : ${Object.keys(tileset.blob).length} masques (m = masque, ′ = variante)`
      : '') +
    `\n${provenanceOf(id)}`;
}

// French proof for decision D-05: every composed character in running text, then the glyph table.
const FONT_PROOF = [
  "Été à l'île : graines de blé, bûche, cœur.",
  'Ça va ? « Noël » maïs… ×3',
  'À Â Ä Ç É È Ê Ë Î Ï Ô Ö Ù Û Ü Ÿ Œ Æ « » …',
];
const SHEET_CHARACTERS = new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz1234567890><.:,;\'"(!?)+-*/=');

function showFont(id: string): void {
  const font = atlas.fonts[id];
  if (!font) return;
  const zoom = Math.max(2, Math.min(state.zoom, 6));
  const glyphs = Object.entries(font.glyphs).filter(
    ([ch, g], i, all) => all.findIndex(([, o]) => o.frame === g.frame) === i || ch === ' ',
  );
  const columns = 16;
  const cell = (Math.max(...glyphs.map(([, g]) => frame(g.frame).w)) + 4) * zoom;
  const proofHeight = FONT_PROOF.length * font.lineHeight * zoom + 16;
  const tableHeight = Math.ceil(glyphs.length / columns) * (font.height + 8) * zoom;
  const [canvas, ctx] = canvasFor(Math.max(columns * cell, 900), proofHeight + tableHeight + 16);
  ctx.fillStyle = '#f3f4e7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Glyphs are white: draw them, then tint every drawn pixel (ink colour for the pack's, accent colour for composed ones).
  const draw = (ch: string, x: number, y: number, colour: string): number => {
    if (ch === ' ') return font.spaceAdvance;
    const glyph = font.glyphs[ch];
    if (!glyph) return font.spaceAdvance;
    const f = frame(glyph.frame);
    const [tint, tctx] = canvasFor(f.w, f.h);
    tctx.drawImage(image, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
    tctx.globalCompositeOperation = 'source-in';
    tctx.fillStyle = colour;
    tctx.fillRect(0, 0, f.w, f.h);
    ctx.drawImage(tint, x, y, f.w * zoom, f.h * zoom);
    return glyph.advance;
  };
  FONT_PROOF.forEach((line, row) => {
    let x = 8;
    for (const ch of line) x += draw(ch, x, 8 + row * font.lineHeight * zoom, '#2b211b') * zoom;
  });
  ctx.font = '10px ui-monospace, monospace';
  glyphs.forEach(([ch], i) => {
    const x = (i % columns) * cell;
    const y = proofHeight + Math.floor(i / columns) * (font.height + 8) * zoom;
    draw(ch, x + 2 * zoom, y, SHEET_CHARACTERS.has(ch) ? '#2b211b' : '#b5532c');
  });
  $('#stage').replaceChildren(canvas);
  const aliases = Object.entries(font.glyphs).filter(
    ([, g], i, all) => all.findIndex(([, o]) => o.frame === g.frame) !== i,
  );
  $('#details').textContent =
    `${id} — ${Object.keys(font.glyphs).length} caractères (${glyphs.length} glyphes, ${aliases.length} alias : ${aliases.map(([c]) => c).join(' ')}) · ` +
    `hauteur ${font.height} px, ligne de base ${font.baseline}, interligne ${font.lineHeight}
` +
    `en orange : caractères composés (décision D-05), à valider visuellement
${provenanceOf(id)}`;
}

function showModule(id: string): void {
  const { canvas, details } = previewModule(atlas, image, id, state.joined, Math.max(1, Math.min(state.zoom, 4)));
  $('#stage').replaceChildren(canvas);
  $('#details').textContent = details;
}

function provenanceOf(id: string): string {
  const declaration = id.split('/')[0] ?? id;
  const p = atlas.provenance[declaration];
  return p
    ? `provenance : ${p.pack} (${p.register}) · assets/${p.file} · sha256 ${p.sha256.slice(0, 12)}…`
    : 'provenance inconnue';
}

// ------------------------------------------------------------------------------------- controls
function toolbar(entry: Entry): void {
  const bar = $('#toolbar');
  bar.replaceChildren();
  const button = (label: string, action: () => void, pressed?: boolean): void => {
    const b = document.createElement('button');
    b.textContent = label;
    if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
    b.addEventListener('click', action);
    bar.append(b);
  };
  if (entry.kind === 'animation') {
    button(state.playing ? '⏸ Pause' : '▶ Lecture', () => ((state.playing = !state.playing), toolbar(entry)));
    button('◀ Image', () => step(-1));
    button('Image ▶', () => step(1));
    const direction = DIRECTIONS.find((d) => entry.id.endsWith(`.${d}`));
    if (direction) {
      for (const d of DIRECTIONS) {
        const sibling = entry.id.replace(new RegExp(`\\.${direction}$`), `.${d}`);
        if (atlas.animations[sibling]) button(d, () => select({ ...entry, id: sibling }), d === direction);
      }
    }
  }
  if (entry.kind === 'module') {
    button('Module seul', () => ((state.joined = false), select(entry)), !state.joined);
    button('Avec voisins', () => ((state.joined = true), select(entry)), state.joined);
  }
  button('−', () => zoomBy(-1));
  button(`×${state.zoom}`, () => undefined);
  button('+', () => zoomBy(1));
  button('Pivot', () => ((state.showPivot = !state.showPivot), select(entry)), state.showPivot);
}

function step(delta: number): void {
  const animation = state.current?.kind === 'animation' ? atlas.animations[state.current.id] : undefined;
  if (!animation) return;
  state.playing = false;
  state.frame = (state.frame + delta + animation.frames.length) % animation.frames.length;
  if (state.current) toolbar(state.current);
}

function zoomBy(delta: number): void {
  state.zoom = Math.max(1, Math.min(12, state.zoom + delta));
  if (state.current) select(state.current);
}

function select(entry: Entry): void {
  stopAnimation?.();
  stopAnimation = null;
  if (state.current?.id !== entry.id) Object.assign(state, { frame: 0, elapsed: 0 });
  state.current = entry;
  location.hash = encodeURIComponent(entry.id);
  toolbar(entry);
  if (entry.kind === 'animation') showAnimation(entry.id);
  else if (entry.kind === 'sprites') showSprites(entry.id);
  else if (entry.kind === 'tileset') showTileset(entry.id);
  else if (entry.kind === 'font') showFont(entry.id);
  else showModule(entry.id);
  renderEntries($<HTMLInputElement>('#filter').value);
}

document.addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLInputElement) return;
  if (event.key === ' ') {
    event.preventDefault();
    state.playing = !state.playing;
    if (state.current) toolbar(state.current);
  } else if (event.key === 'ArrowRight') step(1);
  else if (event.key === 'ArrowLeft') step(-1);
  else if (event.key === '+') zoomBy(1);
  else if (event.key === '-') zoomBy(-1);
});

// Deep links (#entry-id) select an entry on load AND whenever the hash changes without a reload.
const fromHash = (): Entry | undefined => entries.find((e) => e.id === decodeURIComponent(location.hash.slice(1)));
window.addEventListener('hashchange', () => {
  const entry = fromHash();
  if (entry && entry.id !== state.current?.id) select(entry);
});
const initial = fromHash() ?? entries[0];
renderEntries('');
if (initial) select(initial);
