// Asset audit: walks the raw asset folder and produces a deterministic inventory
// (JSON manifest + Markdown catalogue) used by the art-direction and licensing audits.
//
// Usage:  pnpm assets:audit [-- --assets assets] [--out docs/assets/generated]
//                           [--palette "Sprout Lands color pallet/Sprout Lands defautlt palette.png"]
//
// The tool is read-only with respect to the asset folder. It never copies asset pixels into
// its outputs: only metadata (sizes, hashes, statistics, animation tags) is written.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type AsepriteMetadata, readAsepriteMetadata } from './lib/aseprite.ts';
import {
  type FontMetadata,
  type GifMetadata,
  readFontMetadata,
  readGifMetadata,
  readWavMetadata,
  type WavMetadata,
} from './lib/media.ts';
import { decodePng } from '@cozy/image-io';

const TOOL_VERSION = 1;
const GRID_CANDIDATES = [8, 16, 24, 32, 48, 64, 96, 128];
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

interface ImageInfo {
  width: number;
  height: number;
  colorType: number;
  bitDepth: number;
  interlaced: boolean;
  textChunks?: Record<string, string>;
  gridCandidates: number[];
  contentBounds: { x: number; y: number; width: number; height: number } | null;
  pixels: { total: number; opaque: number; semiTransparent: number; transparent: number };
  semiTransparentAlphaLevels: number[];
  uniqueOpaqueColors: number;
  palette: { inPaletteRatio: number | null; offPaletteColors: number } | null;
  islands: { count: number; commonSizes: { size: string; count: number }[] };
  pixelSha256: string;
}

interface FileRecord {
  path: string;
  ext: string;
  bytes: number;
  sha256: string;
  image?: ImageInfo;
  aseprite?: AsepriteMetadata;
  gif?: GifMetadata;
  wav?: WavMetadata;
  font?: FontMetadata;
  unsupported?: true;
  error?: string;
}

interface Manifest {
  tool: { name: string; version: number };
  assetsRoot: string;
  palette: { path: string; colorCount: number };
  summary: ReturnType<typeof summarize>;
  duplicates: { identicalFiles: string[][]; identicalPixels: string[][] };
  files: FileRecord[];
}

const args = parseArgs(process.argv.slice(2));
const assetsDir = resolve(repoRoot, args['assets'] ?? 'assets');
const outDir = resolve(repoRoot, args['out'] ?? 'docs/assets/generated');
const palettePath = args['palette'] ?? 'Sprout Lands color pallet/Sprout Lands defautlt palette.png';

const files = walk(assetsDir)
  .map((abs) => toPosix(relative(assetsDir, abs)))
  .sort(compareCodepoints);
const palette = loadPalette(join(assetsDir, palettePath));
const records: FileRecord[] = [];
const errors: string[] = [];

for (const path of files) {
  const abs = join(assetsDir, path);
  const buf = readFileSync(abs);
  const record: FileRecord = {
    path,
    ext: extname(path).slice(1).toLowerCase(),
    bytes: statSync(abs).size,
    sha256: sha256(buf),
  };
  try {
    switch (record.ext) {
      case 'png':
        record.image = analyzePng(buf, palette);
        break;
      case 'aseprite':
      case 'ase':
        record.aseprite = readAsepriteMetadata(buf);
        break;
      case 'gif':
        record.gif = readGifMetadata(buf);
        break;
      case 'wav':
        record.wav = readWavMetadata(buf);
        break;
      case 'ttf':
      case 'otf':
        record.font = readFontMetadata(buf);
        break;
      default:
        record.unsupported = true;
    }
  } catch (error) {
    record.error = error instanceof Error ? error.message : String(error);
    errors.push(`${path}: ${record.error}`);
  }
  records.push(record);
}

const duplicates = findDuplicates(records);
const manifest: Manifest = {
  tool: { name: 'asset-audit', version: TOOL_VERSION },
  assetsRoot: toPosix(relative(repoRoot, assetsDir)) || '.',
  palette: { path: palettePath, colorCount: palette ? palette.size : 0 },
  summary: summarize(records),
  duplicates,
  files: records,
};

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'asset-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
writeFileSync(join(outDir, 'asset-catalog.md'), renderMarkdown(manifest));

console.log(`Audited ${records.length} files from ${manifest.assetsRoot}`);
for (const [type, count] of Object.entries(manifest.summary.byType)) console.log(`  ${type}: ${count}`);
console.log(
  `  exact duplicate groups: ${duplicates.identicalFiles.length}, pixel-identical groups: ${duplicates.identicalPixels.length}`,
);
console.log(`Wrote ${toPosix(relative(repoRoot, outDir))}/asset-manifest.json and asset-catalog.md`);
if (errors.length > 0) {
  console.error(`\n${errors.length} file(s) could not be parsed:`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exitCode = 1;
}

// ---------------------------------------------------------------------------------------------

function parseArgs(argv: string[]): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === undefined || !flag.startsWith('--')) throw new Error(`Unexpected argument: ${flag}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
    parsed[flag.slice(2)] = value;
    i++;
  }
  return parsed;
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(abs));
    else if (entry.isFile()) out.push(abs);
  }
  return out;
}

function toPosix(p: string): string {
  return p.split(sep).join('/');
}

function compareCodepoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sha256(data: Buffer | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function loadPalette(path: string): Set<number> | null {
  try {
    const { width, height, rgba } = decodePng(readFileSync(path));
    const colors = new Set<number>();
    for (let i = 0; i < width * height * 4; i += 4) {
      if (rgba[i + 3] === 255) colors.add((rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]);
    }
    return colors;
  } catch {
    console.warn(`Palette not found or unreadable: ${path} (palette conformity will be skipped)`);
    return null;
  }
}

function analyzePng(buf: Buffer, paletteColors: Set<number> | null): ImageInfo {
  const image = decodePng(buf);
  const { width, height, rgba } = image;
  const pixelCount = width * height;
  let opaque = 0;
  let semiTransparent = 0;
  let inPalette = 0;
  const colorCounts = new Map<number, number>();
  const alphaLevels = new Set<number>();
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  // Pixel hash ignores the RGB of fully transparent pixels, which editors fill arbitrarily.
  const normalized = new Uint8Array(rgba);
  for (let p = 0; p < pixelCount; p++) {
    const i = p * 4;
    const a = rgba[i + 3];
    if (a === 0) {
      normalized[i] = 0;
      normalized[i + 1] = 0;
      normalized[i + 2] = 0;
      continue;
    }
    const x = p % width;
    const y = (p - x) / width;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (a < 255) {
      semiTransparent++;
      alphaLevels.add(a);
      continue;
    }
    opaque++;
    const key = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
    colorCounts.set(key, (colorCounts.get(key) ?? 0) + 1);
    if (paletteColors?.has(key)) inPalette++;
  }

  return {
    width,
    height,
    colorType: image.colorType,
    bitDepth: image.bitDepth,
    interlaced: image.interlaced,
    ...(Object.keys(image.textChunks).length > 0 ? { textChunks: image.textChunks } : {}),
    gridCandidates: GRID_CANDIDATES.filter((g) => width % g === 0 && height % g === 0),
    contentBounds: maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
    pixels: { total: pixelCount, opaque, semiTransparent, transparent: pixelCount - opaque - semiTransparent },
    semiTransparentAlphaLevels: [...alphaLevels].sort((a, b) => a - b).slice(0, 16),
    uniqueOpaqueColors: colorCounts.size,
    palette: paletteColors
      ? {
          inPaletteRatio: opaque === 0 ? null : round(inPalette / opaque, 4),
          offPaletteColors: [...colorCounts.keys()].filter((c) => !paletteColors.has(c)).length,
        }
      : null,
    islands: findIslands(rgba, width, height),
    pixelSha256: sha256(Buffer.concat([Buffer.from(`${width}x${height}:`), normalized])),
  };
}

// Connected groups of non-transparent pixels (8-connectivity). On sprite sheets this approximates
// the number of distinct sprites/frames; on tilesets it reveals how tiles are grouped.
function findIslands(rgba: Uint8Array, width: number, height: number): ImageInfo['islands'] {
  const labels = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const sizes = new Map<string, number>();
  let count = 0;
  for (let start = 0; start < width * height; start++) {
    if (labels[start] || rgba[start * 4 + 3] === 0) continue;
    count++;
    let top = 0;
    stack[top++] = start;
    labels[start] = 1;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    while (top > 0) {
      const p = stack[--top];
      const x = p % width;
      const y = (p - x) / width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width || (dx === 0 && dy === 0)) continue;
          const q = ny * width + nx;
          if (!labels[q] && rgba[q * 4 + 3] !== 0) {
            labels[q] = 1;
            stack[top++] = q;
          }
        }
      }
    }
    const key = `${maxX - minX + 1}x${maxY - minY + 1}`;
    sizes.set(key, (sizes.get(key) ?? 0) + 1);
  }
  const commonSizes = [...sizes.entries()]
    .sort((a, b) => b[1] - a[1] || compareCodepoints(a[0], b[0]))
    .slice(0, 4)
    .map(([size, n]) => ({ size, count: n }));
  return { count, commonSizes };
}

function findDuplicates(list: FileRecord[]): Manifest['duplicates'] {
  const group = (keyOf: (r: FileRecord) => string | undefined): string[][] => {
    const map = new Map<string, string[]>();
    for (const r of list) {
      const key = keyOf(r);
      if (!key) continue;
      const paths = map.get(key) ?? [];
      paths.push(r.path);
      map.set(key, paths);
    }
    return [...map.values()].filter((paths) => paths.length > 1);
  };
  const identicalFiles = group((r) => r.sha256);
  const fileGroups = new Set(identicalFiles.map((g) => g.join('\n')));
  const identicalPixels = group((r) => r.image?.pixelSha256).filter((g) => !fileGroups.has(g.join('\n')));
  return { identicalFiles, identicalPixels };
}

function summarize(list: FileRecord[]) {
  const byType: Record<string, number> = {};
  const byTopFolder: Record<string, { files: number; bytes: number }> = {};
  let totalBytes = 0;
  for (const r of list) {
    byType[r.ext] = (byType[r.ext] ?? 0) + 1;
    const top = r.path.includes('/') ? r.path.slice(0, r.path.indexOf('/')) : '.';
    const folder = (byTopFolder[top] ??= { files: 0, bytes: 0 });
    folder.files++;
    folder.bytes += r.bytes;
    totalBytes += r.bytes;
  }
  return { files: list.length, totalBytes, byType, byTopFolder, errors: list.filter((r) => r.error).length };
}

function round(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

// ---------------------------------------------------------------------------------------------
// Markdown rendering

function renderMarkdown(m: Manifest): string {
  const lines: string[] = [];
  const md = (s: string | number | null | undefined): string => String(s ?? '').replaceAll('|', '\\|');
  const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;
  const pct = (ratio: number | null | undefined): string =>
    ratio === null || ratio === undefined ? '—' : `${(ratio * 100).toFixed(1)} %`;

  lines.push('# Asset catalogue (generated)', '');
  lines.push('> Generated by `pnpm assets:audit`. Do not edit by hand: re-run the tool.');
  lines.push(
    '> Contains metadata only (no asset pixels). Curated analysis lives in `docs/assets/asset-inventory.md`.',
    '',
  );
  lines.push(`- Assets root: \`${m.assetsRoot}\``);
  lines.push(
    `- Files: ${m.summary.files} (${(m.summary.totalBytes / 1048576).toFixed(1)} MB), parse errors: ${m.summary.errors}`,
  );
  lines.push(
    `- Types: ${Object.entries(m.summary.byType)
      .sort()
      .map(([t, n]) => `${t} ${n}`)
      .join(', ')}`,
  );
  lines.push(
    `- Reference palette: \`${m.palette.path}\` (${m.palette.colorCount} colours). "Palette" = share of opaque pixels whose colour belongs to it.`,
  );
  lines.push('');
  lines.push('| Top folder | Files | Size |', '|---|---:|---:|');
  for (const [folder, s] of Object.entries(m.summary.byTopFolder).sort())
    lines.push(`| ${md(folder)} | ${s.files} | ${kb(s.bytes)} |`);
  lines.push('');

  lines.push('## Duplicates', '');
  lines.push('### Byte-identical files', '');
  if (m.duplicates.identicalFiles.length === 0) lines.push('None.');
  for (const g of m.duplicates.identicalFiles) lines.push(`- ${g.map((p) => `\`${md(p)}\``).join(' = ')}`);
  lines.push('', '### Pixel-identical images (different encoding or metadata)', '');
  if (m.duplicates.identicalPixels.length === 0) lines.push('None.');
  for (const g of m.duplicates.identicalPixels) lines.push(`- ${g.map((p) => `\`${md(p)}\``).join(' = ')}`);
  lines.push('');

  const byFolder = new Map<string, FileRecord[]>();
  for (const r of m.files) {
    const folder = r.path.includes('/') ? r.path.slice(0, r.path.lastIndexOf('/')) : '.';
    const list = byFolder.get(folder) ?? [];
    list.push(r);
    byFolder.set(folder, list);
  }

  lines.push('## Images (PNG)', '');
  lines.push(
    'Columns: size in px · grid sizes dividing both dimensions · non-transparent islands (≈ sprites) and most common island sizes · palette conformity · unique opaque colours · semi-transparent pixels.',
    '',
  );
  for (const [folder, list] of byFolder) {
    const pngs = list.filter((r) => r.ext === 'png');
    if (pngs.length === 0) continue;
    lines.push(`### ${md(folder)}`, '');
    lines.push(
      '| File | Size | Grids | Islands (common sizes) | Palette | Colours | Semi-α px |',
      '|---|---|---|---|---:|---:|---:|',
    );
    for (const r of pngs) {
      const name = md(r.path.slice(folder.length + 1));
      const im = r.image;
      if (r.error || !im) {
        lines.push(`| ${name} | ERROR: ${md(r.error)} | | | | | |`);
        continue;
      }
      const islands = `${im.islands.count} (${im.islands.commonSizes.map((s) => `${s.size}×${s.count}`).join(', ')})`;
      lines.push(
        `| ${name} | ${im.width}×${im.height} | ${im.gridCandidates.join(', ') || '—'} | ${islands} | ${pct(im.palette?.inPaletteRatio)} | ${im.uniqueOpaqueColors} | ${im.pixels.semiTransparent} |`,
      );
    }
    lines.push('');
  }

  const ase = m.files.filter((r) => r.aseprite || (r.error && (r.ext === 'aseprite' || r.ext === 'ase')));
  lines.push('## Aseprite sources', '');
  lines.push(
    'Frame durations and tags are read from the source files: they are the authoritative animation timings.',
    '',
  );
  for (const r of ase) {
    lines.push(`### ${md(r.path)}`, '');
    const a = r.aseprite;
    if (r.error || !a) {
      lines.push(`ERROR: ${md(r.error)}`, '');
      continue;
    }
    const uniqueDurations = [...new Set(a.frameDurationsMs)];
    lines.push(
      `- Canvas ${a.width}×${a.height}, ${a.colorDepth} bpp, ${a.frameCount} frame(s), durations (ms): ${uniqueDurations.join(', ')}${a.grid.width ? `, grid ${a.grid.width}×${a.grid.height}` : ''}`,
    );
    lines.push('', '| Layer | Type | Visible | Cel bounds (px: x, y → right, bottom) |', '|---|---|---|---|');
    for (const l of a.layers) {
      const b = l.celBounds;
      const bounds = b ? `${b.x}, ${b.y} → ${b.right}, ${b.bottom}` : '—';
      lines.push(`| ${'· '.repeat(l.childLevel)}${md(l.name)} | ${l.type} | ${l.visible ? 'yes' : 'no'} | ${bounds} |`);
    }
    lines.push('');
    if (a.tags.length > 0) {
      lines.push('', '| Tag | Frames | Count | Direction | Frame ms | Total ms |', '|---|---|---:|---|---:|---:|');
      for (const t of a.tags)
        lines.push(
          `| ${md(t.name)} | ${t.from}–${t.to} | ${t.frameCount} | ${t.direction} | ${t.uniformFrameMs ?? 'varies'} | ${t.totalMs} |`,
        );
    } else {
      lines.push('- Tags: none');
    }
    if (a.slices.length > 0) lines.push(`- Slices: ${a.slices.map(md).join(', ')}`);
    lines.push('');
  }

  const gifs = m.files.filter((r) => r.ext === 'gif');
  lines.push('## GIF previews', '', '| File | Size | Frames | Delays (ms) |', '|---|---|---:|---|');
  for (const r of gifs) {
    if (r.error || !r.gif) {
      lines.push(`| ${md(r.path)} | ERROR: ${md(r.error)} | | |`);
      continue;
    }
    lines.push(
      `| ${md(r.path)} | ${r.gif.width}×${r.gif.height} | ${r.gif.frameCount} | ${[...new Set(r.gif.delaysMs)].join(', ')} |`,
    );
  }
  lines.push('');

  const wavs = m.files.filter((r) => r.ext === 'wav');
  lines.push('## Audio (WAV)', '');
  lines.push(
    '"Audible" = span above the silence threshold (-50 dBFS); "Tail" = trailing silence; "L=R" = all channels carry identical samples.',
    '',
  );
  lines.push(
    '| File | Format | Ch | Rate | Bits | Duration | Audible | Tail | Peak | L=R | RIFF metadata |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|',
  );
  for (const r of wavs) {
    const w = r.wav;
    if (r.error || !w) {
      lines.push(`| ${md(r.path)} | ERROR: ${md(r.error)} | | | | | | | | | |`);
      continue;
    }
    const s = w.signal;
    const info =
      Object.entries(w.info)
        .map(([k, v]) => `${k}=${md(v)}`)
        .join('; ') || '—';
    const audible =
      s && s.audibleEndMs !== null && s.audibleStartMs !== null ? `${s.audibleEndMs - s.audibleStartMs} ms` : '—';
    const tail = s ? `${s.trailingSilenceMs} ms` : '—';
    const peak = s && s.peakDbfs !== null ? `${s.peakDbfs} dBFS` : '—';
    const identical = s ? (w.channels > 1 ? (s.channelsIdentical ? 'yes' : 'no') : 'mono') : '—';
    lines.push(
      `| ${md(r.path)} | ${w.format} | ${w.channels} | ${w.sampleRate} | ${w.bitsPerSample} | ${w.durationMs} ms | ${audible} | ${tail} | ${peak} | ${identical} | ${info} |`,
    );
  }
  lines.push('');

  const fonts = m.files.filter((r) => r.ext === 'ttf' || r.ext === 'otf');
  lines.push(
    '## Fonts',
    '',
    '| File | Family | Version | Copyright | Licence | Designer / vendor | Units/em | Embedding |',
    '|---|---|---|---|---|---|---:|---|',
  );
  for (const r of fonts) {
    const f = r.font;
    if (r.error || !f) {
      lines.push(`| ${md(r.path)} | ERROR: ${md(r.error)} | | | | | | |`);
      continue;
    }
    const n = f.names;
    lines.push(
      `| ${md(r.path)} | ${md(n['family'])} | ${md(n['version'])} | ${md(n['copyright']) || '—'} | ${md(n['license'] || n['licenseUrl']) || '—'} | ${md([n['designer'], n['manufacturer'], n['vendorUrl']].filter(Boolean).join(' / ')) || '—'} | ${f.unitsPerEm} | ${md(f.embedding?.meaning) || '—'} |`,
    );
  }
  lines.push('', '### Character coverage', '');
  lines.push(
    '| File | Mapped code points | Missing printable ASCII | Missing French characters |',
    '|---|---:|---|---|',
  );
  for (const r of fonts) {
    const c = r.font?.coverage;
    if (!c) continue;
    // Double-backtick code span so that a missing backtick character can be displayed literally.
    const code = (s: string): string => (s ? `\`\` ${s} \`\`` : 'none');
    lines.push(
      `| ${md(r.path)} | ${c.mappedCodePoints} | ${md(code(c.missingPrintableAscii))} | ${md(code(c.missingFrench))} |`,
    );
  }
  lines.push('');

  const other = m.files.filter((r) => r.unsupported);
  if (other.length > 0) {
    lines.push('## Other files', '');
    for (const r of other) lines.push(`- \`${md(r.path)}\` (${kb(r.bytes)})`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
