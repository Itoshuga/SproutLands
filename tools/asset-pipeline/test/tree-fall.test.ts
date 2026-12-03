// The young tree's fall composed at build time (lot 4.11), on synthetic sprites: the licensed packs are never
// needed. RotSprite turns pixel art without adding colours; the composed fall follows the drawn one frame by
// frame, from the standing tree to its stump.
import { type RgbaImage } from '@cozy/image-io';
import { describe, expect, it } from 'vitest';
import { rotSprite, scale2xTimes } from '../src/compose/rotsprite.ts';
import { composeTreeFall } from '../src/compose/tree-fall.ts';
import { ARC, follows, inside, LEAF, OUTLINE, paint, type Rgba, SHADE, sources, WOOD } from './young-tree-fixture.ts';

const pixel = (image: RgbaImage, x: number, y: number): number[] => [
  ...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4),
];
const opaque = (image: RgbaImage): [number, number, number[]][] => {
  const found: [number, number, number[]][] = [];
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++) {
      const p = pixel(image, x, y);
      if ((p[3] ?? 0) > 0) found.push([x, y, p]);
    }
  return found;
};
const same = (p: readonly number[], q: Rgba): boolean => p[0] === q[0] && p[1] === q[1] && p[2] === q[2];

describe('rotSprite', () => {
  // A trunk two pixels wide and nine high standing on its base pixel (2, 9), in an 11 × 11 canvas.
  const bar = paint(11, 11, (x, y) => (inside(x, y, 2, 1, 3, 9) ? WOOD : undefined));
  const base = { x: 2, y: 9 };

  it('leaves the sprite as it is at 0°', () => {
    expect(rotSprite(bar, base, 0).data).toEqual(bar.data);
  });

  it('turns clockwise for positive degrees, about the base: up becomes right, then left at −90°', () => {
    const right = opaque(rotSprite(bar, base, 90));
    const left = opaque(rotSprite(bar, base, -90));
    expect(right.length).toBeGreaterThanOrEqual(14);
    expect(right.every(([x, y]) => x >= base.x && y >= base.y - 1 && y <= base.y + 1)).toBe(true);
    expect(left.every(([x, y]) => x <= base.x + 1 && y >= base.y - 1 && y <= base.y + 1)).toBe(true);
  });

  it('adds no colour at any angle: every pixel is one of the sprite', () => {
    const tree = paint(9, 12, (x, y) => {
      if (inside(x, y, 1, 0, 7, 6)) return x === 1 || x === 7 || y === 0 || y === 6 ? OUTLINE : LEAF;
      return inside(x, y, 3, 7, 5, 11) ? WOOD : undefined;
    });
    for (const degrees of [-42, -12, 17, 37, 63]) {
      for (const [, , p] of opaque(rotSprite(tree, { x: 4, y: 11 }, degrees)))
        expect([LEAF, OUTLINE, WOOD].some((c) => same(p, c) && p[3] === 255)).toBe(true);
    }
  });

  it('rounds a corner with Scale2x where two neighbours agree, rather than repeating square pixels', () => {
    // A light pixel with dark neighbours right and below: its own bottom-right quarter turns dark.
    const corner = paint(2, 2, (x, y) => (x === 0 && y === 0 ? LEAF : WOOD));
    const big = scale2xTimes(corner, 1);
    expect([big.width, big.height]).toEqual([4, 4]);
    expect([pixel(big, 0, 0), pixel(big, 1, 0), pixel(big, 0, 1)]).toEqual([[...LEAF], [...LEAF], [...LEAF]]);
    expect(pixel(big, 1, 1)).toEqual([...WOOD]);
  });
});

describe('composeTreeFall', () => {
  const { frames, problems } = composeTreeFall(sources);
  const leaves = (image: RgbaImage) => opaque(image).filter(([, , p]) => same(p, LEAF) || same(p, OUTLINE));
  const centreX = (image: RgbaImage): number => {
    const found = leaves(image);
    return found.reduce((n, [x]) => n + x, 0) / found.length;
  };

  it('has as many frames as the fall it follows, all of its cell', () => {
    expect(problems).toEqual([]);
    expect(frames).toHaveLength(follows.length);
    for (const f of frames) expect([f.width, f.height]).toEqual([24, 16]);
  });

  it('starts with the tree standing and its shadow, untouched, and ends with its stump alone', () => {
    const first = frames[0]!;
    expect(opaque(first)).toHaveLength(4 * 5 + 2 * 3 + 4);
    expect(pixel(first, 14, 6)).toEqual([...OUTLINE]);
    expect(pixel(first, 15, 13)).toEqual([...WOOD]);
    expect(pixel(first, 16, 14)).toEqual([...SHADE]);
    const last = frames.at(-1)!;
    expect(opaque(last).map(([x, y]) => `${x},${y}`)).toEqual(['15,13', '16,13', '15,14', '16,14']);
  });

  it('swings its crown back first, then leans away faster and faster, its stump showing as it goes', () => {
    const [first, swung, leaning, leant] = frames;
    expect(centreX(swung!)).toBeGreaterThan(centreX(first!));
    expect(pixel(swung!, 15, 13)).toEqual([...WOOD]); // the trunk holds
    expect(centreX(leaning!)).toBeLessThan(centreX(first!));
    expect(centreX(leant!)).toBeLessThan(centreX(leaning!) - 1);
    expect(opaque(leaning!).some(([, , p]) => same(p, SHADE))).toBe(true);
    expect(pixel(leant!, 16, 14)).toEqual([...WOOD]); // the stump, where the shadow was
  });

  it('lands lying against its stump, then bursts with the holes and fading of the crown it follows', () => {
    const landed = frames[4]!;
    const lyingCrown = leaves(landed);
    expect(lyingCrown).toHaveLength(6 * 4);
    expect(lyingCrown.every(([x]) => x < 15)).toBe(true);
    const burst = frames[5]!;
    const crown = leaves(burst).filter(([x, y]) => x >= 9 && x <= 14 && y >= 11);
    expect(crown.length).toBeGreaterThan(0);
    expect(crown.length).toBeLessThan(lyingCrown.length); // its holes
    expect(crown.every(([, , p]) => p[3] === 160)).toBe(true);
    // Its trunk fades as the crown does; the stump stays whole.
    expect(pixel(burst, 14, 13)).toEqual([WOOD[0], WOOD[1], WOOD[2], 160]);
    expect(pixel(burst, 16, 14)).toEqual([...WOOD]);
  });

  it('draws only colours of its sources, its motion arcs behind the tree', () => {
    for (const f of frames)
      for (const [, , p] of opaque(f)) expect([LEAF, OUTLINE, WOOD, SHADE, ARC].some((c) => same(p, c))).toBe(true);
    expect(frames.some((f) => opaque(f).some(([, , p]) => same(p, ARC)))).toBe(true);
  });

  it('refuses a fall too short to follow, or a tree without a crown', () => {
    expect(composeTreeFall({ ...sources, follows: follows.slice(0, 5) }).problems).toEqual([
      expect.stringMatching(/has 5 frames/),
    ]);
    const bare = { image: paint(4, 9, (x) => (x === 1 ? WOOD : undefined)), pivot: { x: 2, y: 8 } };
    expect(composeTreeFall({ ...sources, standing: bare }).problems).toEqual([
      expect.stringMatching(/standing tree has no crown/),
    ]);
  });
});
