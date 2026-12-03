// End-to-end tests on synthetic packs written to a temporary folder: they never need the licensed assets.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blit, createImage, encodePng, readPngImage, type RgbaImage } from '@cozy/image-io';
import type { AsepriteExporter } from '../src/aseprite.ts';
import { AssetPipelineError, buildAtlas, type BuildOptions } from '../src/build.ts';
import { composeTreeFall } from '../src/compose/tree-fall.ts';
import type { AssetDeclaration, SourcePack } from '../src/manifest/types.ts';
import { follows, lying, sources, standing, stump } from './young-tree-fixture.ts';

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

  it('composes a fall after the one it follows: its frames, its pace, its provenance (lot 4.11)', () => {
    // The young tree's sprites side by side, the big tree's fall as a sheet of 24 × 16 cells.
    const trees = createImage(24, 9);
    blit(standing, { x: 0, y: 0, width: 4, height: 9 }, trees, 0, 0);
    blit(lying, { x: 0, y: 0, width: 8, height: 4 }, trees, 8, 0);
    blit(stump, { x: 0, y: 0, width: 2, height: 2 }, trees, 20, 0);
    addPng('trees/young.png', trees);
    const sheet = createImage(24 * follows.length, 16);
    follows.forEach((f, i) => blit(f.image, { x: 0, y: 0, width: 24, height: 16 }, sheet, i * 24, 0));
    addPng('trees/fall.png', sheet);
    const big: AssetDeclaration = {
      kind: 'sheet',
      id: 'nature.big-fall',
      pack: 'licensed',
      image: { kind: 'png', file: 'trees/fall.png' },
      cell: { width: 24, height: 16 },
      pivot: { x: 16, y: 14 },
      animations: { fall: { row: 0, frames: follows.length, frameMs: 100, loop: false } },
    };
    const young: AssetDeclaration = {
      kind: 'composed-fall',
      id: 'nature.young-fall',
      pack: 'licensed',
      image: { kind: 'png', file: 'trees/young.png' },
      standing: { x: 0, y: 0, width: 4, height: 9, pivot: { x: 2, y: 8 } },
      lying: { x: 8, y: 0, width: 8, height: 4, pivot: { x: 7, y: 3 }, at: { x: -1, y: 0 } },
      stump: { x: 20, y: 0, width: 2, height: 2, pivot: { x: 1, y: 1 } },
      follows: 'nature.big-fall/fall',
      cell: { width: 24, height: 16 },
      pivot: { x: 16, y: 14 },
    };
    // Declared before the fall it follows: composed once every sheet has its frames.
    const result = buildAtlas(options([young, big]));
    const { animations, frames, provenance } = result.description;
    const ids = follows.map((_, i) => `nature.young-fall/fall/${i}`);
    expect(animations['nature.young-fall/fall']).toEqual({ frames: ids, frameMs: 100, loop: false });
    expect(provenance['nature.young-fall']).toMatchObject({
      pack: 'licensed',
      file: 'trees/young.png',
      alsoFrom: ['nature.big-fall'],
    });
    const atlas = readPngImage(readFileSync(result.atlasPath));
    composeTreeFall(sources).frames.forEach((expected, i) => {
      const frame = frames[ids[i]!]!;
      expect(frame).toMatchObject({ w: 24, h: 16, pivotX: 16, pivotY: 14 });
      const drawn = createImage(24, 16);
      blit(atlas, { x: frame.x, y: frame.y, width: 24, height: 16 }, drawn, 0, 0);
      expect(drawn.data).toEqual(expected.data);
    });
    // A fall that follows no drawn fall is refused before anything is built.
    expect(issuesOf(() => buildAtlas(options([{ ...young, follows: 'nature.big-fall/walk' }, big])))).toEqual([
      expect.stringMatching(/^nature.young-fall: follows "nature.big-fall\/walk"/),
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
