// The fall of a tree the pack draws standing and lying but never falling (lot 4.11: the young tree), composed
// at build time so that it falls exactly as the trees the pack does draw falling. It follows the oak's drawn
// fall frame by frame, measured on its cells on 2026-12-03:
// - frame 0, the tree standing;
// - frame 1, its crown swings a pixel back, away from the fall;
// - frames 2 and 3, it leans about 12° then 42°, its stump showing from frame 3;
// - frame 4, it lies on the ground;
// - then its crown breaks up into leaves that fly and fade, until only the stump is left (last frame).
// Every pixel is the pack's:
// - the tree's own sprites (standing, lying, stump), turned with RotSprite (rotsprite.ts);
// - the followed fall's motion arcs, brought in to this tree's smaller sweep;
// - its burst: the holes and fading of its crown, laid over this tree's lying crown;
// - its leaves, moved whole.
// Both trees share the pack's palette.
import { createImage, type RgbaImage } from '@cozy/image-io';
import type { Point } from '../manifest/types.ts';
import { rotSprite } from './rotsprite.ts';

/** A cut-out sprite and its pivot (the tree's base). */
export interface Piece {
  readonly image: RgbaImage;
  readonly pivot: Point;
}

export interface TreeFallSources {
  readonly standing: Piece;
  /** Lying where it fell to the left; `at`: where its pivot lies from the standing tree's base. */
  readonly lying: Piece & { readonly at: Point };
  readonly stump: Piece;
  /** The drawn fall it follows, frame by frame, each with the base of its tree. */
  readonly follows: readonly Piece[];
  readonly cell: { readonly width: number; readonly height: number };
  readonly pivot: Point;
}

/** The followed fall's poses (the pack's oak): swing back, lean twice, land. */
const SWING_FRAME = 1;
const LEANS: readonly (readonly [frame: number, degrees: number])[] = [
  [2, 12],
  [3, 42],
];
const LANDS_FRAME = 4;
/** Its crown's two lowest rows hold to the trunk while the rest swings. */
const CROWN_HOLD_ROWS = 2;
/** A group of leaf pixels larger than this, hugging the landed crown, is its edge moved by the impact. */
const LEAF_MAX_PIXELS = 12;
const NEAR_PIXELS = 2;

type Rgba = [number, number, number, number];
type Mask = boolean[];

const rgba = (image: RgbaImage, x: number, y: number): Rgba => {
  const i = (y * image.width + x) * 4;
  const d = image.data;
  return [d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0, d[i + 3] ?? 0];
};
const put = (image: RgbaImage, x: number, y: number, p: readonly number[]): void => {
  if (x >= 0 && y >= 0 && x < image.width && y < image.height) image.data.set(p, (y * image.width + x) * 4);
};
/** Leaves and crown: green above red and blue. The shadow is bluish, the wood reddish, the arcs light. */
const isGreen = ([r, g, b, a]: readonly number[]): boolean =>
  (a ?? 0) > 0 && (g ?? 0) > (r ?? 0) && (g ?? 0) >= (b ?? 0);
const isShade = ([r, g, b, a]: readonly number[]): boolean =>
  (a ?? 0) > 0 && (b ?? 0) > (g ?? 0) && (b ?? 0) > (r ?? 0);

/** `src` drawn over `dst` (same size), straight alpha. */
function over(dst: RgbaImage, src: RgbaImage): void {
  for (let i = 0; i < src.width * src.height; i++) {
    const sa = (src.data[i * 4 + 3] ?? 0) / 255;
    if (sa === 0) continue;
    const da = (dst.data[i * 4 + 3] ?? 0) / 255;
    const oa = sa + da * (1 - sa);
    for (let c = 0; c < 3; c++) {
      const s = src.data[i * 4 + c] ?? 0;
      const d = dst.data[i * 4 + c] ?? 0;
      dst.data[i * 4 + c] = Math.round((s * sa + d * da * (1 - sa)) / oa);
    }
    dst.data[i * 4 + 3] = Math.round(oa * 255);
  }
}

export function composeTreeFall(sources: TreeFallSources): { frames: RgbaImage[]; problems: string[] } {
  const { cell, pivot, follows } = sources;
  const problems: string[] = [];
  if (follows.length < LANDS_FRAME + 3)
    problems.push(`the followed fall has ${follows.length} frames: it needs a lean, a landing and a burst`);
  if (problems.length > 0) return { frames: [], problems };
  const blank = (): RgbaImage => createImage(cell.width, cell.height);
  const each = (fn: (x: number, y: number) => void): void => {
    for (let y = 0; y < cell.height; y++) for (let x = 0; x < cell.width; x++) fn(x, y);
  };
  /** A piece on a cell, its pivot at the cell's pivot moved by `at`. */
  const place = (piece: Piece, at: Point = { x: 0, y: 0 }): RgbaImage => {
    const out = blank();
    const ox = pivot.x + at.x - piece.pivot.x;
    const oy = pivot.y + at.y - piece.pivot.y;
    for (let y = 0; y < piece.image.height; y++)
      for (let x = 0; x < piece.image.width; x++) {
        const p = rgba(piece.image, x, y);
        if (p[3] > 0) put(out, ox + x, oy + y, p);
      }
    return out;
  };
  const split = (image: RgbaImage, keep: (p: Rgba) => boolean): RgbaImage => {
    const out = blank();
    each((x, y) => {
      const p = rgba(image, x, y);
      if (p[3] > 0 && keep(p)) put(out, x, y, p);
    });
    return out;
  };
  const frame = (...layers: RgbaImage[]): RgbaImage => {
    const out = blank();
    for (const layer of layers) over(out, layer);
    return out;
  };
  /** Motion arcs behind the tree: where it is, the tree (the pack never blends an arc into a crown). */
  const behind = (image: RgbaImage, arcs: RgbaImage): RgbaImage => {
    each((x, y) => {
      const p = rgba(arcs, x, y);
      if (p[3] > 0 && rgba(image, x, y)[3] === 0) put(image, x, y, p);
    });
    return image;
  };
  const radius = (x: number, y: number): number => Math.hypot(x - pivot.x, y - pivot.y);
  const maskOf = (image: RgbaImage, test: (p: Rgba) => boolean): Mask => {
    const mask: Mask = [];
    each((x, y) => mask.push(test(rgba(image, x, y))));
    return mask;
  };
  const inMask = (mask: Mask, x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < cell.width && y < cell.height && mask[y * cell.width + x] === true;

  const placed = place(sources.standing);
  const shadow = split(placed, isShade);
  const tree = split(placed, (p) => !isShade(p));
  // The motion arcs are lighter than any colour of the tree; its leaves, green and no lighter.
  let lightest = 0;
  each((x, y) => {
    const [r, g, b, a] = rgba(tree, x, y);
    if (a > 0) lightest = Math.max(lightest, r + g + b);
  });
  const isArc = ([r, g, b, a]: readonly number[]): boolean => (a ?? 0) > 0 && (r ?? 0) + (g ?? 0) + (b ?? 0) > lightest;
  const isLeaf = (p: Rgba): boolean => isGreen(p) && !isArc(p);
  const crownRadius = (image: RgbaImage): number => {
    let r = 0;
    each((x, y) => {
      if (isLeaf(rgba(image, x, y))) r = Math.max(r, radius(x, y));
    });
    return r;
  };
  const stump = place(sources.stump);
  const lying = place(sources.lying, sources.lying.at);
  const followed = follows.map((piece) => place(piece));
  // Without its crown, nothing tells its leaves from the motion arcs: nothing else can be checked.
  if (crownRadius(tree) === 0) return { frames: [], problems: ['the standing tree has no crown (no green pixel)'] };
  if (crownRadius(lying) === 0) problems.push('the lying tree has no crown (no green pixel)');
  const landed = followed[LANDS_FRAME];
  if (!landed || crownRadius(landed) === 0) problems.push('the followed fall shows no crown where it lands');
  if (problems.length > 0 || !landed) return { frames: [], problems };

  // Frame 1: the crown swings a pixel back (to the right: the fall is to the left); its lowest rows hold.
  let lowestGreen = 0;
  each((x, y) => {
    if (isLeaf(rgba(tree, x, y))) lowestGreen = Math.max(lowestGreen, y);
  });
  const swung = blank();
  each((x, y) => {
    const p = rgba(tree, x, y);
    if (p[3] > 0) put(swung, y <= lowestGreen - CROWN_HOLD_ROWS ? x + 1 : x, y, p);
  });
  const leans = new Map(LEANS.map(([at, degrees]) => [at, rotSprite(tree, pivot, -degrees)]));

  // The motion arcs follow the followed crown's sweep, brought in by as much as this crown is shorter when
  // the arc first shows (the last lean).
  const lastLean = LEANS[LEANS.length - 1];
  const leaned = lastLean ? leans.get(lastLean[0]) : undefined;
  const reference = lastLean ? followed[lastLean[0]] : undefined;
  const inset = leaned && reference ? Math.max(0, crownRadius(reference) - crownRadius(leaned)) : 0;
  const arcOf = (from: RgbaImage): RgbaImage => {
    const out = blank();
    each((x, y) => {
      const dx = x + 0.5 - (pivot.x + 0.5);
      const dy = y + 0.5 - (pivot.y + 0.5);
      const r = Math.hypot(dx, dy);
      if (r < 1) return;
      const k = (r + inset) / r;
      const sx = Math.floor(pivot.x + 0.5 + dx * k);
      const sy = Math.floor(pivot.y + 0.5 + dy * k);
      if (sx < 0 || sy < 0 || sx >= cell.width || sy >= cell.height) return;
      const p = rgba(from, sx, sy);
      if (isArc(p)) put(out, x, y, p);
    });
    return out;
  };

  // The burst: the followed crown, landed, laid over this lying crown (same scale both ways, from the centre of
  // one to the other). Inside this crown, its holes and its fading; outside, its leaves, moved whole.
  const landedBody = filled(maskOf(landed, isLeaf), cell.width, cell.height);
  const near = dilate(landedBody, cell.width, cell.height, NEAR_PIXELS);
  const lyingCrown = maskOf(lying, isLeaf);
  const from = boundsOf(landedBody, cell.width);
  const to = boundsOf(lyingCrown, cell.width);
  const scale = to.width / from.width;
  const toFollowed = (x: number, y: number): [number, number] => [
    Math.floor(from.cx + (x + 0.5 - to.cx) / scale),
    Math.floor(from.cy + (y + 0.5 - to.cy) / scale),
  ];
  const edge = (x: number, y: number): boolean =>
    [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].some(([dx, dy]) => !inMask(lyingCrown, x + (dx ?? 0), y + (dy ?? 0)));
  // The lying tree's wood and shadow fade as the followed crown does (its faintest pixels, never coming back).
  let fading = 255;
  const burst = (index: number): RgbaImage => {
    const source = followed[index] ?? blank();
    const out = blank();
    each((x, y) => {
      if (!inMask(lyingCrown, x, y)) return;
      const [fx, fy] = toFollowed(x, y);
      if (fx < 0 || fy < 0 || fx >= cell.width || fy >= cell.height) return;
      const p = rgba(source, fx, fy);
      if (!isLeaf(p)) return; // a hole
      // Its own outline where it still stands; the followed crown's light rims inside.
      const colour = edge(x, y) ? rgba(lying, x, y) : p;
      put(out, x, y, [colour[0], colour[1], colour[2], p[3]]);
    });
    let faintest = 255;
    each((x, y) => {
      const p = rgba(source, x, y);
      if (isLeaf(p)) faintest = Math.min(faintest, p[3]);
    });
    fading = Math.min(fading, faintest);
    each((x, y) => {
      const p = rgba(lying, x, y);
      if (p[3] > 0 && !inMask(lyingCrown, x, y)) put(out, x, y, [p[0], p[1], p[2], Math.round((p[3] * fading) / 255)]);
    });
    const leaves: [number, number][] = [];
    each((x, y) => {
      if (isLeaf(rgba(source, x, y)) && !inMask(landedBody, x, y)) leaves.push([x, y]);
    });
    for (const leaf of groups(leaves)) {
      const hugging = leaf.filter(([x, y]) => inMask(near, x, y)).length;
      if (leaf.length > LEAF_MAX_PIXELS && hugging * 2 > leaf.length) continue; // the crown's edge, not a leaf
      const cx = leaf.reduce((n, [x]) => n + x, 0) / leaf.length;
      const cy = leaf.reduce((n, [, y]) => n + y, 0) / leaf.length;
      const ox = Math.round(to.cx + (cx + 0.5 - from.cx) * scale - 0.5 - cx);
      const oy = Math.round(to.cy + (cy + 0.5 - from.cy) * scale - 0.5 - cy);
      for (const [x, y] of leaf) {
        const tx = x + ox;
        const ty = y + oy;
        if (tx >= 0 && ty >= 0 && tx < cell.width && ty < cell.height && rgba(out, tx, ty)[3] === 0)
          put(out, tx, ty, rgba(source, x, y));
      }
    }
    return out;
  };

  const lastLeanFrame = lastLean?.[0] ?? -1;
  const frames: RgbaImage[] = [];
  for (let i = 0; i < follows.length; i++) {
    const arcs = arcOf(followed[i] ?? blank());
    const lean = leans.get(i);
    if (i === 0) frames.push(frame(shadow, tree));
    else if (i === SWING_FRAME) frames.push(frame(shadow, swung));
    else if (lean && i < lastLeanFrame) frames.push(frame(shadow, lean));
    else if (lean)
      frames.push(behind(frame(lean, stump), arcs)); // the stump shows, the crown's shadow goes with it
    else if (i === LANDS_FRAME) frames.push(behind(frame(lying, stump), arcs));
    else if (i === follows.length - 1) frames.push(frame(stump));
    else frames.push(behind(frame(burst(i), stump), arcs));
  }
  return { frames, problems };
}

/** A silhouette with its holes filled (what the outside cannot reach). */
function filled(mask: Mask, width: number, height: number): Mask {
  const outside: Mask = mask.map(() => false);
  const stack: [number, number][] = [];
  for (let x = 0; x < width; x++) stack.push([x, 0], [x, height - 1]);
  for (let y = 0; y < height; y++) stack.push([0, y], [width - 1, y]);
  while (stack.length > 0) {
    const [x, y] = stack.pop() ?? [0, 0];
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const i = y * width + x;
    if (outside[i] || mask[i]) continue;
    outside[i] = true;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return outside.map((o) => !o);
}

function dilate(mask: Mask, width: number, height: number, times: number): Mask {
  let out = mask;
  for (let t = 0; t < times; t++) {
    const before = out;
    out = before.map((on, i) => {
      if (on) return true;
      const x = i % width;
      const y = Math.floor(i / width);
      return (
        (x > 0 && before[i - 1] === true) ||
        (x < width - 1 && before[i + 1] === true) ||
        (y > 0 && before[i - width] === true) ||
        (y < height - 1 && before[i + width] === true)
      );
    });
  }
  return out;
}

/** The bounding box of a mask: its width and its centre (pixel edges). */
function boundsOf(mask: Mask, width: number): { width: number; cx: number; cy: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  mask.forEach((on, i) => {
    if (!on) return;
    const x = i % width;
    const y = Math.floor(i / width);
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  });
  return { width: x1 - x0 + 1, cx: (x0 + x1 + 1) / 2, cy: (y0 + y1 + 1) / 2 };
}

/** Groups of pixels touching by a side. */
function groups(pixels: readonly [number, number][]): [number, number][][] {
  const left = new Set(pixels.map(([x, y]) => `${x},${y}`));
  const found: [number, number][][] = [];
  for (const [x0, y0] of pixels) {
    if (!left.delete(`${x0},${y0}`)) continue;
    const group: [number, number][] = [[x0, y0]];
    const stack: [number, number][] = [[x0, y0]];
    while (stack.length > 0) {
      const [x, y] = stack.pop() ?? [0, 0];
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ] as const) {
        if (left.delete(`${nx},${ny}`)) {
          group.push([nx, ny]);
          stack.push([nx, ny]);
        }
      }
    }
    found.push(group);
  }
  return found;
}
