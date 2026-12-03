// Builds the texture atlas: verifies the provenance and integrity of every source, validates the
// manifest against the real images, deduplicates identical frames, packs them with extruded borders
// and writes a deterministic PNG plus its JSON description.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { blit, createImage, encodePng, extrude, readPngImage, type Rect, type RgbaImage } from '@cozy/image-io';
import type { AsepriteExporter } from './aseprite.ts';
import { blobLookupFromLayout, SPROUT_LANDS_BLOB_LAYOUT } from './autotile.ts';
import type { AtlasDescription, AtlasFont, AtlasFrame, AtlasProvenance, AtlasTileset } from './atlas-format.ts';
import { composeTreeFall } from './compose/tree-fall.ts';
import { composeBitmapFont } from './fonts/bitmap-font.ts';
import type { AssetDeclaration, BuildMode, Point, SourcePack } from './manifest/types.ts';
import { applyOverlay } from './overlay.ts';
import { packShelves } from './pack.ts';
import { tilesetTiles, validateAgainstImage, validateDeclarations, type ValidationIssue } from './validate.ts';

export interface BuildOptions {
  readonly assetsDir: string;
  /** The committed audit manifest: the reference fingerprint of every licensed file. */
  readonly auditManifestPath: string;
  readonly outDir: string;
  readonly mode: BuildMode;
  readonly declarations: readonly AssetDeclaration[];
  readonly packs: Readonly<Record<string, SourcePack>>;
  readonly exportAseprite: AsepriteExporter;
  readonly extrude?: number;
  readonly maxAtlasSize?: number;
}

export interface BuildResult {
  readonly atlasPath: string;
  readonly descriptionPath: string;
  readonly description: AtlasDescription;
  readonly uniqueImages: number;
  readonly warnings: readonly string[];
}

export class AssetPipelineError extends Error {
  readonly issues: readonly ValidationIssue[];
  constructor(issues: readonly ValidationIssue[]) {
    super(
      `Asset manifest has ${issues.length} problem(s):\n${issues.map((i) => `  - ${i.declaration}: ${i.message}`).join('\n')}`,
    );
    this.name = 'AssetPipelineError';
    this.issues = issues;
  }
}

interface PendingFrame {
  readonly id: string;
  readonly image: RgbaImage;
  readonly rect: Rect;
  readonly pivot: Point;
}

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
const sortedRecord = <T>(entries: Iterable<[string, T]>): Record<string, T> =>
  Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

export function readAuditedHashes(path: string): Map<string, string> {
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as { files?: { path: string; sha256: string }[] };
  if (!Array.isArray(manifest.files)) throw new Error(`${path} is not an asset audit manifest`);
  return new Map(manifest.files.map((f) => [f.path, f.sha256]));
}

function cropImage(image: RgbaImage, r: Rect): RgbaImage {
  const out = createImage(r.width, r.height);
  blit(image, r, out, 0, 0);
  return out;
}

export function buildAtlas(options: BuildOptions): BuildResult {
  const { assetsDir, outDir, mode, declarations, packs, exportAseprite } = options;
  const border = options.extrude ?? 1;
  const maxSize = options.maxAtlasSize ?? 2048;

  const issues: ValidationIssue[] = validateDeclarations(declarations, packs, mode);
  if (issues.length > 0) throw new AssetPipelineError(issues);

  // 1. Provenance and integrity: the local file must be the exact version that was audited.
  const audited = readAuditedHashes(options.auditManifestPath);
  const images = new Map<string, RgbaImage>();
  const provenance = new Map<string, AtlasProvenance>();
  for (const decl of declarations) {
    const report = (message: string): void => {
      issues.push({ declaration: decl.id, message });
    };
    const absolute = join(assetsDir, decl.image.file);
    if (!existsSync(absolute)) {
      report(`source file not found: assets/${decl.image.file}`);
      continue;
    }
    const bytes = readFileSync(absolute);
    const hash = sha256(bytes);
    const expected = audited.get(decl.image.file);
    if (!expected) {
      report(
        `assets/${decl.image.file} is absent from the audit manifest: run the asset audit and review the new file`,
      );
      continue;
    }
    if (expected !== hash) {
      report(
        `assets/${decl.image.file} differs from the audited version: re-run the asset audit and review the change`,
      );
      continue;
    }
    const pack = packs[decl.pack];
    if (pack) {
      // A composed fall also holds pixels of the fall it follows.
      const alsoFrom = decl.kind === 'composed-fall' ? { alsoFrom: [decl.follows.split('/')[0] ?? decl.follows] } : {};
      provenance.set(decl.id, {
        pack: decl.pack,
        register: pack.register,
        file: decl.image.file,
        sha256: hash,
        ...alsoFrom,
      });
    }

    try {
      let image: RgbaImage;
      if (decl.image.kind === 'png') {
        image = readPngImage(bytes);
      } else {
        const exported = exportAseprite(absolute, decl.image.layer, decl.image.frame);
        image = cropImage(exported, decl.image.crop);
      }
      images.set(decl.id, image);
      issues.push(...validateAgainstImage(decl, image));
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
    }
  }
  if (issues.length > 0) throw new AssetPipelineError(issues);

  // 2. Frames, animations and tilesets.
  const pending: PendingFrame[] = [];
  const animations = new Map<string, AtlasDescription['animations'][string]>();
  const tilesets = new Map<string, AtlasTileset>();
  const fonts = new Map<string, AtlasFont>();
  for (const decl of declarations) {
    const image = images.get(decl.id);
    if (!image) continue;
    switch (decl.kind) {
      case 'sheet':
        for (const name of Object.keys(decl.animations).sort()) {
          const anim = decl.animations[name];
          if (!anim) continue;
          const frames: string[] = [];
          const start = anim.startColumn ?? 0;
          for (let i = 0; i < anim.frames; i++) {
            const id = `${decl.id}/${name}/${i}`;
            const rect = { x: (start + i) * decl.cell.width, y: anim.row * decl.cell.height, ...decl.cell };
            pending.push({ id, image, rect, pivot: decl.pivot });
            frames.push(id);
          }
          animations.set(`${decl.id}/${name}`, { frames, frameMs: anim.frameMs, loop: anim.loop });
        }
        break;
      case 'tileset': {
        const rects = tilesetTiles(decl.tileSize, image);
        const tiles = rects.map((rect, index) => {
          if (!rect) return null;
          const id = `${decl.id}#${index}`;
          pending.push({ id, image, rect, pivot: { x: 0, y: 0 } });
          return id;
        });
        let blob: AtlasTileset['blob'];
        if (decl.autotile === 'sprout-lands-blob-11x7') {
          const lookup = blobLookupFromLayout(SPROUT_LANDS_BLOB_LAYOUT, image, rects, tiles);
          for (const problem of lookup.problems) issues.push({ declaration: decl.id, message: problem });
          blob = lookup.tiles;
        }
        tilesets.set(decl.id, {
          tileSize: decl.tileSize,
          columns: image.width / decl.tileSize,
          rows: image.height / decl.tileSize,
          tiles,
          ...(blob ? { blob } : {}),
        });
        break;
      }
      case 'sprites':
        for (const name of Object.keys(decl.sprites).sort()) {
          const sprite = decl.sprites[name];
          if (!sprite) continue;
          const { pivot, overlay, ...rect } = sprite;
          if (overlay) {
            // Original pixels over the pack's (overlay.ts): the sprite is cut first, then drawn over.
            const drawn = applyOverlay(cropImage(image, rect), overlay);
            pending.push({
              id: `${decl.id}/${name}`,
              image: drawn,
              rect: { x: 0, y: 0, width: rect.width, height: rect.height },
              pivot,
            });
          } else {
            pending.push({ id: `${decl.id}/${name}`, image, rect, pivot });
          }
        }
        break;
      case 'font': {
        const font = composeBitmapFont(decl, image);
        for (const message of font.problems) issues.push({ declaration: decl.id, message });
        const glyphs = new Map<string, { frame: string; advance: number }>();
        for (const [ch, glyph] of font.glyphs) {
          const id = `${decl.id}/U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
          const rect = { x: 0, y: 0, width: glyph.image.width, height: glyph.image.height };
          pending.push({ id, image: glyph.image, rect, pivot: { x: 0, y: 0 } });
          glyphs.set(ch, { frame: id, advance: glyph.advance });
        }
        for (const [alias, target] of font.aliases) {
          const glyph = glyphs.get(target);
          if (glyph) glyphs.set(alias, glyph);
        }
        fonts.set(decl.id, {
          height: font.height,
          baseline: font.baseline,
          lineHeight: font.lineHeight,
          spaceAdvance: font.spaceAdvance,
          glyphs: sortedRecord(glyphs),
        });
        break;
      }
      case 'composed-fall':
        break; // once every sheet has its frames (below)
    }
  }
  // Composed falls (lot 4.11), from the frames of the fall they follow.
  const framesById = new Map(pending.map((f) => [f.id, f]));
  for (const decl of declarations) {
    const image = images.get(decl.id);
    if (decl.kind !== 'composed-fall' || !image) continue;
    const followed = animations.get(decl.follows);
    const piece = (r: Rect, pivot: Point) => ({ image: cropImage(image, r), pivot });
    const composed = composeTreeFall({
      standing: piece(decl.standing, decl.standing.pivot),
      lying: { ...piece(decl.lying, decl.lying.pivot), at: decl.lying.at },
      stump: piece(decl.stump, decl.stump.pivot),
      follows: (followed?.frames ?? []).flatMap((id) => {
        const f = framesById.get(id);
        return f ? [{ image: cropImage(f.image, f.rect), pivot: f.pivot }] : [];
      }),
      cell: decl.cell,
      pivot: decl.pivot,
    });
    for (const message of composed.problems) issues.push({ declaration: decl.id, message });
    if (!followed || composed.problems.length > 0) continue;
    const frames = composed.frames.map((drawn, i) => {
      const id = `${decl.id}/fall/${i}`;
      pending.push({
        id,
        image: drawn,
        rect: { x: 0, y: 0, width: drawn.width, height: drawn.height },
        pivot: decl.pivot,
      });
      return id;
    });
    animations.set(`${decl.id}/fall`, { frames, frameMs: followed.frameMs, loop: followed.loop });
  }

  if (issues.length > 0) throw new AssetPipelineError(issues);

  // 3. Deduplicate identical pixels, pack, blit and extrude.
  const uniqueByHash = new Map<string, { image: RgbaImage; rect: Rect }>();
  const hashOfFrame = new Map<string, string>();
  for (const frame of pending) {
    const pixels = cropImage(frame.image, frame.rect);
    const key = `${frame.rect.width}x${frame.rect.height}:${sha256(pixels.data)}`;
    hashOfFrame.set(frame.id, key);
    if (!uniqueByHash.has(key)) uniqueByHash.set(key, { image: frame.image, rect: frame.rect });
  }
  const layout = packShelves(
    [...uniqueByHash].map(([key, u]) => ({ key, width: u.rect.width, height: u.rect.height })),
    border,
    maxSize,
  );
  const atlas = createImage(layout.width, layout.height);
  for (const [key, u] of uniqueByHash) {
    const at = layout.positions.get(key);
    if (!at) throw new Error(`Packing lost item ${key}`);
    blit(u.image, u.rect, atlas, at.x, at.y);
    extrude(atlas, { x: at.x, y: at.y, width: u.rect.width, height: u.rect.height }, border);
  }

  const frames = new Map<string, AtlasFrame>();
  for (const frame of pending) {
    const key = hashOfFrame.get(frame.id);
    const at = key ? layout.positions.get(key) : undefined;
    if (!at) throw new Error(`Packing lost frame ${frame.id}`);
    frames.set(frame.id, {
      x: at.x,
      y: at.y,
      w: frame.rect.width,
      h: frame.rect.height,
      pivotX: frame.pivot.x,
      pivotY: frame.pivot.y,
    });
  }

  // 4. Write outputs: content-addressed image name, sorted JSON, stale atlases removed.
  const png = encodePng(atlas.width, atlas.height, atlas.data);
  const imageName = `atlas-${sha256(png).slice(0, 12)}.png`;
  const description: AtlasDescription = {
    format: 'cozy-atlas',
    version: 2,
    mode,
    image: imageName,
    width: atlas.width,
    height: atlas.height,
    frames: sortedRecord(frames),
    animations: sortedRecord(animations),
    tilesets: sortedRecord(tilesets),
    fonts: sortedRecord(fonts),
    provenance: sortedRecord(provenance),
  };
  mkdirSync(outDir, { recursive: true });
  for (const file of readdirSync(outDir)) {
    if (/^atlas-[0-9a-f]+\.png$/.test(file) && file !== imageName) rmSync(join(outDir, file));
  }
  const atlasPath = join(outDir, imageName);
  const descriptionPath = join(outDir, 'atlas.json');
  writeFileSync(atlasPath, png);
  writeFileSync(descriptionPath, `${JSON.stringify(description, null, 2)}\n`);

  const warnings = [...new Set(declarations.map((d) => d.pack))].flatMap((id) => {
    const pack = packs[id];
    if (pack?.licence === 'prototype-only')
      return [`pack "${id}" is licensed for prototypes only: this atlas must not be published`];
    if (pack?.licence === 'owner-approved')
      return [`pack "${id}" (${pack.register}) is used on the owner's decision: its written licence is still pending`];
    return [];
  });
  return { atlasPath, descriptionPath, description, uniqueImages: uniqueByHash.size, warnings };
}
