// A young tree and the big tree's fall it follows, drawn pixel by pixel for the tests of the composed fall
// (lot 4.11): the licensed packs are never needed.
import { createImage, type RgbaImage } from '@cozy/image-io';
import type { TreeFallSources } from '../src/compose/tree-fall.ts';

export type Rgba = readonly [number, number, number, number];
export const LEAF: Rgba = [100, 160, 110, 255];
export const OUTLINE: Rgba = [60, 90, 80, 255];
export const WOOD: Rgba = [150, 100, 80, 255];
export const SHADE: Rgba = [80, 64, 134, 30];
export const ARC: Rgba = [243, 244, 231, 200];

export function paint(width: number, height: number, at: (x: number, y: number) => Rgba | undefined): RgbaImage {
  const image = createImage(width, height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = at(x, y);
      if (p) image.data.set(p, (y * width + x) * 4);
    }
  return image;
}

export const inside = (x: number, y: number, x0: number, y0: number, x1: number, y1: number): boolean =>
  x >= x0 && x <= x1 && y >= y0 && y <= y1;

// A young tree: a 4 × 5 crown, a trunk, its shadow on the ground row; base (2, 8).
export const standing = paint(4, 9, (x, y) => {
  if (y <= 4) return x === 0 || x === 3 || y === 0 || y === 4 ? OUTLINE : LEAF;
  if (y <= 7) return x === 1 || x === 2 ? WOOD : undefined;
  return SHADE;
});
// Lying where it fell to the left: its crown on its side, its snapped trunk on the right.
export const lying = paint(8, 4, (x, y) => {
  if (x <= 5) return x === 0 || x === 5 || y === 0 || y === 3 ? OUTLINE : LEAF;
  return y >= 2 ? WOOD : undefined;
});
export const stump = paint(2, 2, () => WOOD);
// The drawn fall it follows: a big tree standing, leaning with a motion arc, landing, bursting, gone.
const bigCrown = (x: number, y: number, alpha = 255): Rgba | undefined =>
  inside(x, y, 2, 9, 13, 14) ? [LEAF[0], LEAF[1], LEAF[2], alpha] : undefined;
const oakStump = (x: number, y: number): Rgba | undefined => (inside(x, y, 15, 10, 16, 14) ? WOOD : undefined);
export const follows = [
  ...[0, 1, 2].map(() => (x: number, y: number) => (inside(x, y, 12, 2, 19, 9) ? LEAF : oakStump(x, y))),
  (x: number, y: number) =>
    inside(x, y, 6, 4, 13, 11)
      ? LEAF
      : [3, 4, 5, 6].includes(x) && y === 7 - x + (x > 4 ? 1 : 0)
        ? ARC
        : oakStump(x, y),
  (x: number, y: number) => bigCrown(x, y) ?? (x === 1 && y >= 4 && y <= 7 ? ARC : oakStump(x, y)),
  (x: number, y: number) =>
    inside(x, y, 6, 11, 7, 12)
      ? undefined // a hole in the bursting crown
      : (bigCrown(x, y, 160) ?? (y === 3 && x <= 1 ? LEAF : oakStump(x, y))), // and a leaf flying off
  (x: number, y: number) => (inside(x, y, 15, 13, 16, 14) ? WOOD : undefined),
].map((at) => ({ image: paint(24, 16, at), pivot: { x: 16, y: 14 } }));
export const sources: TreeFallSources = {
  standing: { image: standing, pivot: { x: 2, y: 8 } },
  lying: { image: lying, pivot: { x: 7, y: 3 }, at: { x: -1, y: 0 } },
  stump: { image: stump, pivot: { x: 1, y: 1 } },
  follows,
  cell: { width: 24, height: 16 },
  pivot: { x: 16, y: 14 },
};
