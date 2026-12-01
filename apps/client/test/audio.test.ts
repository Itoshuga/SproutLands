import { loadContent } from '@cozy/content';
import { createIslandDocument, FACING_STEP, SUBPIXELS, TILE, terrainOf } from '@cozy/shared';
import { describe, expect, it } from 'vitest';
import { stepIds } from '../src/audio/procedural.ts';
import { footstep, press, SURFACES, surf } from '../src/audio/synth.ts';
import { Footsteps, type GroundState, surfaceAt } from '../src/world/footsteps.ts';

const RATE = 24_000;
const peak = (s: Float32Array): number => s.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
const rms = (s: Float32Array, from: number, to: number): number => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += (s[i] ?? 0) ** 2;
  return Math.sqrt(sum / (to - from));
};

describe('surf', () => {
  const loop = surf(RATE, 16);

  it('lasts its loop exactly, finite and at its level', () => {
    expect(loop.length).toBe(16 * RATE);
    expect(loop.every(Number.isFinite)).toBe(true);
    expect(peak(loop)).toBeCloseTo(0.9, 5);
  });

  it('loops without a seam: the jump from the end to the start is an ordinary one', () => {
    let largest = 0;
    for (let i = 1; i < loop.length; i++) largest = Math.max(largest, Math.abs((loop[i] ?? 0) - (loop[i - 1] ?? 0)));
    const seam = Math.abs((loop[0] ?? 0) - (loop[loop.length - 1] ?? 0));
    expect(seam).toBeLessThanOrEqual(largest);
  });

  it('swells and ebbs with the waves, and is the same on every machine', () => {
    const windows = Array.from({ length: 32 }, (_, i) => rms(loop, (i * RATE) / 2, ((i + 1) * RATE) / 2));
    expect(Math.max(...windows) / Math.min(...windows)).toBeGreaterThan(1.5);
    expect(surf(RATE, 16)).toEqual(loop);
  });
});

describe('footsteps sounds', () => {
  it('exist for every surface, short, at their level, ending in silence', () => {
    for (const surface of SURFACES) {
      const step = footstep(surface, RATE, 1);
      expect(step.every(Number.isFinite)).toBe(true);
      expect(step.length / RATE).toBeLessThanOrEqual(0.15);
      expect(peak(step)).toBeCloseTo(0.8, 5);
      expect(Math.abs(step[step.length - 1] ?? 1)).toBeLessThan(0.01);
    }
  });

  it('vary from one step to the next (three variants), and between surfaces', () => {
    expect(footstep('grass', RATE, 1)).not.toEqual(footstep('grass', RATE, 2));
    expect(footstep('grass', RATE, 1)).not.toEqual(footstep('sand', RATE, 1));
    expect(stepIds('wood')).toEqual(['step.wood.1', 'step.wood.2', 'step.wood.3']);
  });

  it('include a button press under a tenth of a second', () => {
    const tok = press(RATE);
    expect(tok.length / RATE).toBeLessThan(0.1);
    expect(tok.every(Number.isFinite)).toBe(true);
  });
});

describe('the ground under the feet', () => {
  const content = loadContent();
  const start = content.modules.get('module.start');
  if (!start) throw new Error('no start module');
  const island = createIslandDocument(start, content.contentVersion, () => 'id');
  const terrain = terrainOf(island);
  const land = [...terrain.landTiles()];
  const grass = land.find((t) => terrain.has('grass', t.x, t.y));
  const sand = land.find((t) => !terrain.has('grass', t.x, t.y) && !terrain.has('darkGrass', t.x, t.y));
  const ground: GroundState = { island, soil: new Set(), underfoot: new Map() };

  it('is grass, sand, the pier planks, or nothing over open water', () => {
    if (!grass || !sand) throw new Error('the start island has grass and sand');
    expect(surfaceAt(ground, grass.x, grass.y)).toBe('grass');
    expect(surfaceAt(ground, sand.x, sand.y)).toBe('sand');
    const [fx, fy] = FACING_STEP[island.dock.facing];
    expect(surfaceAt(ground, island.dock.x + fx, island.dock.y + fy)).toBe('wood');
    expect(surfaceAt(ground, island.dock.x + 3 * fx, island.dock.y + 3 * fy)).toBeUndefined(); // the boat
    expect(surfaceAt(ground, -40, -40)).toBeUndefined();
  });

  it('is what was laid over the terrain: tilled soil, an object walked on', () => {
    if (!grass) throw new Error('no grass');
    const key = `${grass.x},${grass.y}`;
    expect(surfaceAt({ ...ground, soil: new Set([key]) }, grass.x, grass.y)).toBe('soil');
    expect(surfaceAt({ ...ground, underfoot: new Map([[key, 'stone']]) }, grass.x, grass.y)).toBe('stone');
  });

  it('is given a surface by the content for the stone path', () => {
    expect(content.objects.get('object.path.stone')?.surface).toBe('stone');
  });
});

describe('Footsteps', () => {
  const content = loadContent();
  const start = content.modules.get('module.start');
  if (!start) throw new Error('no start module');
  const island = createIslandDocument(start, content.contentVersion, () => 'id');
  const sand = [...terrainOf(island).landTiles()].find(
    (t) => !terrainOf(island).has('grass', t.x, t.y) && !terrainOf(island).has('darkGrass', t.x, t.y),
  );
  if (!sand) throw new Error('no sand');
  const ground: GroundState = { island, soil: new Set(), underfoot: new Map() };

  /** Walks `pixels` to the right at `speed` px/s, in frames of 16 ms. */
  function walk(steps: Footsteps, from: { x: number; y: number }, pixels: number, speed: number): void {
    const perFrame = (speed * 16) / 1000;
    for (let travelled = 0; travelled < pixels; travelled += perFrame)
      steps.update({ x: from.x + travelled * SUBPIXELS, y: from.y, facing: 'right' }, 16);
  }

  function counting(): {
    sounds: ConstructorParameters<typeof Footsteps>[0];
    plays: { ids: readonly string[]; volume: number }[];
  } {
    const plays: { ids: readonly string[]; volume: number }[] = [];
    return {
      plays,
      sounds: {
        play: () => undefined,
        playOneOf: (ids, options) => void plays.push({ ids, volume: options?.volume ?? 1 }),
        loop: () => () => undefined,
      },
    };
  }

  const origin = { x: (sand.x * TILE + 2) * SUBPIXELS, y: (sand.y * TILE + 12) * SUBPIXELS };

  it('steps once every stride walked, with the sound of the ground', () => {
    const { sounds, plays } = counting();
    const steps = new Footsteps(sounds, () => ground);
    walk(steps, origin, 60, 55);
    expect(plays.length).toBe(4); // one as the walk starts, then at 15, 30 and 45 px
    expect(plays[0]?.ids[0]?.startsWith('step.')).toBe(true);
  });

  it('steps at once when starting to walk after standing, louder and longer strides when running', () => {
    const { sounds, plays } = counting();
    const steps = new Footsteps(sounds, () => ground);
    for (let i = 0; i < 20; i++) steps.update({ x: origin.x, y: origin.y, facing: 'right' }, 16);
    walk(steps, origin, 2, 85);
    expect(plays.length).toBe(1);
    expect(plays[0]?.volume).toBeGreaterThan(0.25);
  });

  it('makes no step for a correction from the server (a jump)', () => {
    const { sounds, plays } = counting();
    const steps = new Footsteps(sounds, () => ground);
    steps.update({ x: origin.x, y: origin.y, facing: 'right' }, 16);
    steps.update({ x: origin.x + 200 * SUBPIXELS, y: origin.y, facing: 'right' }, 16);
    expect(plays).toEqual([]);
  });
});
