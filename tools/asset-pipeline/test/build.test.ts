// End-to-end tests on synthetic packs written to a temporary folder: they never need the licensed assets.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createImage, encodePng, readPngImage, type RgbaImage } from '@cozy/image-io';
import type { AsepriteExporter } from '../src/aseprite.ts';
import { AssetPipelineError, buildAtlas, type BuildOptions } from '../src/build.ts';
import type { AssetDeclaration, SourcePack } from '../src/manifest/types.ts';

const PACKS: Record<string, SourcePack> = {
  licensed: { register: 'R-T1', title: 'Test pack', licence: 'commercial' },
  proto: { register: 'R-T2', title: 'Prototype pack', licence: 'prototype-only' },
  banned: { register: 'R-T3', title: 'Excluded pack', licence: 'excluded' },
};

/** Fills a cell with an opaque colour derived from `seed` (seed 0 leaves the cell transparent). */
function paintCell(image: RgbaImage, x: number, y: number, size: number, seed: number): void {
  if (seed === 0) return;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++)
      image.data.set([seed * 40, dx * 10, dy * 10, 255], ((y + dy) * image.width + x + dx) * 4);
  }
}

let root: string;
let assetsDir: string;
const files = new Map<string, Buffer>();

function addPng(path: string, image: RgbaImage): void {
  const bytes = encodePng(image.width, image.height, image.data);
  const absolute = join(assetsDir, path);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, bytes);
  files.set(path, bytes);
}

function writeAuditManifest(): string {
  const manifestPath = join(root, 'asset-manifest.json');
  const entries = [...files].map(([path, bytes]) => ({
    path,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }));
  writeFileSync(manifestPath, JSON.stringify({ files: entries }));
  return manifestPath;
}

const noAseprite: AsepriteExporter = () => {
  throw new Error('Aseprite must not be called');
};

function options(declarations: AssetDeclaration[], overrides: Partial<BuildOptions> = {}): BuildOptions {
  return {
    assetsDir,
    auditManifestPath: writeAuditManifest(),
    outDir: join(root, 'out'),
    mode: 'dev',
    declarations,
    packs: PACKS,
    exportAseprite: noAseprite,
    ...overrides,
  };
}

function issuesOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof AssetPipelineError) return error.issues.map((i) => `${i.declaration}: ${i.message}`);
    throw error;
  }
  return [];
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'asset-pipeline-'));
  assetsDir = join(root, 'assets');
  files.clear();
  // 4x2 sheet of 8px cells: row 0 = frames A B A(again) C, row 1 = empty, empty, D, E.
  const sheet = createImage(32, 16);
  [1, 2, 1, 3].forEach((seed, column) => paintCell(sheet, column * 8, 0, 8, seed));
  paintCell(sheet, 16, 8, 8, 4);
  paintCell(sheet, 24, 8, 8, 5);
  addPng('chars/hero.png', sheet);
  // 2x2 tileset of 4px tiles with one empty cell.
  const tiles = createImage(8, 8);
  paintCell(tiles, 0, 0, 4, 1);
  paintCell(tiles, 4, 0, 4, 6);
  paintCell(tiles, 4, 4, 4, 2);
  addPng('tiles/ground.png', tiles);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const hero: AssetDeclaration = {
  kind: 'sheet',
  id: 'character.hero',
  pack: 'licensed',
  image: { kind: 'png', file: 'chars/hero.png' },
  cell: { width: 8, height: 8 },
  pivot: { x: 4, y: 8 },
  animations: { walk: { row: 0, frames: 4, frameMs: 100, loop: true } },
};
const ground: AssetDeclaration = {
  kind: 'tileset',
  id: 'terrain.ground',
  pack: 'licensed',
  image: { kind: 'png', file: 'tiles/ground.png' },
  tileSize: 4,
};

describe('buildAtlas', () => {
  it('writes an atlas whose frames reproduce the source pixels', () => {
    const result = buildAtlas(options([hero, ground]));
    const atlas = readPngImage(readFileSync(result.atlasPath));
    const source = readPngImage(readFileSync(join(assetsDir, 'chars/hero.png')));
    const frame = result.description.frames['character.hero/walk/3'];
    expect(frame).toMatchObject({ w: 8, h: 8, pivotX: 4, pivotY: 8 });
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const a = ((frame!.y + y) * atlas.width + frame!.x + x) * 4;
        const s = (y * source.width + 24 + x) * 4;
        expect([...atlas.data.subarray(a, a + 4)]).toEqual([...source.data.subarray(s, s + 4)]);
      }
    }
    expect(result.description.animations['character.hero/walk']).toEqual({
      frames: ['character.hero/walk/0', 'character.hero/walk/1', 'character.hero/walk/2', 'character.hero/walk/3'],
      frameMs: 100,
      loop: true,
    });
    expect(result.description.tilesets['terrain.ground']).toEqual({
      tileSize: 4,
      columns: 2,
      rows: 2,
      tiles: ['terrain.ground#0', 'terrain.ground#1', null, 'terrain.ground#3'],
    });
    expect(result.description.provenance['character.hero']).toMatchObject({ pack: 'licensed', register: 'R-T1' });
  });

  it('stores identical frames once', () => {
    const result = buildAtlas(options([hero]));
    const { frames } = result.description;
    expect(frames['character.hero/walk/0']).toEqual(frames['character.hero/walk/2']);
    expect(result.uniqueImages).toBe(3);
  });

  it('is byte-for-byte deterministic', () => {
    const first = readFileSync(buildAtlas(options([hero, ground])).atlasPath);
    const second = buildAtlas(options([hero, ground], { outDir: join(root, 'out2') }));
    expect(readFileSync(second.atlasPath).equals(first)).toBe(true);
  });

  it('rejects a source that differs from the audited version', () => {
    const declarations = [hero];
    const opts = options(declarations);
    writeFileSync(join(assetsDir, 'chars/hero.png'), Buffer.concat([files.get('chars/hero.png')!, Buffer.from([0])]));
    expect(issuesOf(() => buildAtlas(opts))).toEqual([expect.stringMatching(/differs from the audited version/)]);
  });

  it('rejects empty frames, which reveal a wrong manifest row or frame count', () => {
    const wrong: AssetDeclaration = { ...hero, animations: { idle: { row: 1, frames: 2, frameMs: 100, loop: true } } };
    expect(issuesOf(() => buildAtlas(options([wrong])))).toEqual([
      expect.stringMatching(/frame 0 .*fully transparent/),
      expect.stringMatching(/frame 1 .*fully transparent/),
    ]);
  });

  it('enforces licences: excluded packs always, prototype-only packs in release builds', () => {
    expect(issuesOf(() => buildAtlas(options([{ ...hero, pack: 'banned' }])))).toEqual([
      expect.stringMatching(/excluded/),
    ]);
    const proto = { ...hero, pack: 'proto' };
    expect(issuesOf(() => buildAtlas(options([proto], { mode: 'release' })))).toEqual([
      expect.stringMatching(/prototypes only/),
    ]);
    expect(buildAtlas(options([proto])).warnings).toEqual([expect.stringMatching(/must not be published/)]);
  });

  it('reports every declaration problem at once', () => {
    const issues = issuesOf(() =>
      buildAtlas(
        options([
          { ...hero, id: 'Bad Id', pivot: { x: 9, y: 0 } },
          { ...ground, pack: 'unknown' },
          { ...ground, id: 'terrain.missing', image: { kind: 'png', file: 'nowhere.png' } },
        ]),
      ),
    );
    expect(issues).toEqual([
      expect.stringMatching(/^Bad Id: identifier/),
      expect.stringMatching(/^Bad Id: pivot/),
      expect.stringMatching(/^terrain.ground: unknown source pack/),
    ]);
  });

  it('crops Aseprite exports and only calls Aseprite for Aseprite sources', () => {
    addPng('chars/hero.aseprite', createImage(1, 1)); // only its bytes matter: the exporter is stubbed
    const exported = createImage(40, 8);
    paintCell(exported, 0, 0, 8, 2);
    paintCell(exported, 32, 0, 8, 3); // annotation column, cropped away
    const calls: string[] = [];
    const exporter: AsepriteExporter = (file, layer, frame) => {
      calls.push(`${layer}@${frame}`);
      return exported;
    };
    const decl: AssetDeclaration = {
      ...hero,
      image: {
        kind: 'aseprite',
        file: 'chars/hero.aseprite',
        layer: 'Body',
        frame: 0,
        crop: { x: 0, y: 0, width: 32, height: 8 },
      },
      animations: { idle: { row: 0, frames: 1, frameMs: 100, loop: true } },
    };
    const result = buildAtlas(options([decl], { exportAseprite: exporter }));
    expect(calls).toEqual(['Body@0']);
    expect(Object.keys(result.description.frames)).toEqual(['character.hero/idle/0']);
  });
});
