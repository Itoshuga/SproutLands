// The look of a character (lot 5.8a, prototype): the pack's cat recoloured by palette swap (fur, collar), and
// accessories drawn for the project anchored on its head frame by frame. Pure (no rendering): it works on RGBA
// pixels, so the client applies it to the atlas and tools draw the same thing. Every colour comes from the
// pack's own palette (CLAUDE.md §8: no foreign palette); the accessories are original pixel art of the project.
import { DEFAULT_LOOK, type Look } from '@cozy/shared';

/** A look (lot 5.8b: shared, checked by the server). */
export type Appearance = Look;
type Fur = Look['fur'];
type Collar = Look['collar'];
type Hat = Look['hat'];

export const DEFAULT_APPEARANCE: Appearance = DEFAULT_LOOK;

/** The cat's own colours that may change: its fur, the lighter patch on its head, its collar. */
const FUR_BASE = 0xf3f2c0;
const PATCH_BASE = 0xddd5de;
const COLLAR_BASE = 0x766daa;

const FURS: Record<Fur, readonly [fur: number, patch: number]> = {
  cream: [FUR_BASE, PATCH_BASE],
  peach: [0xeeba77, 0xf3d8c5],
  grey: [0xc1c8b9, 0xf3f4e7],
  cocoa: [0xc49a6c, 0xe8cfa6],
};
const COLLARS: Record<Collar, number> = { purple: COLLAR_BASE, red: 0xbd757e, green: 0x78a158, blue: 0x658ca1 };

/** The colour swaps of a look: source colour → its colour (only those that change). */
export function swapsOf(look: Appearance): Map<number, number> {
  const swaps = new Map<number, number>();
  const [fur, patch] = FURS[look.fur];
  if (fur !== FUR_BASE) swaps.set(FUR_BASE, fur);
  if (patch !== PATCH_BASE) swaps.set(PATCH_BASE, patch);
  if (COLLARS[look.collar] !== COLLAR_BASE) swaps.set(COLLAR_BASE, COLLARS[look.collar]);
  return swaps;
}

/** Recolours opaque pixels in place: exact colours only, so that outlines and details stay as drawn. */
export function recolour(rgba: Uint8Array | Uint8ClampedArray, swaps: ReadonlyMap<number, number>): void {
  if (swaps.size === 0) return;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue;
    const to = swaps.get(((rgba[i] ?? 0) << 16) | ((rgba[i + 1] ?? 0) << 8) | (rgba[i + 2] ?? 0));
    if (to === undefined) continue;
    rgba[i] = to >> 16;
    rgba[i + 1] = (to >> 8) & 0xff;
    rgba[i + 2] = to & 0xff;
  }
}

/** Where the head of a frame is: the top of the drawing, and the middle of its head just below the ears. */
export interface HeadAnchor {
  readonly x: number;
  readonly top: number;
}

/** Reads a frame's head (`rect` in an image `width` wide): the first opaque row, centred on the rows under it. */
export function headAnchor(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  rect: { x: number; y: number; w: number; h: number },
): HeadAnchor | undefined {
  const opaque = (x: number, y: number): boolean => (rgba[((rect.y + y) * width + rect.x + x) * 4 + 3] ?? 0) > 0;
  let top = -1;
  for (let y = 0; y < rect.h && top < 0; y++) for (let x = 0; x < rect.w; x++) if (opaque(x, y)) top = y;
  if (top < 0) return undefined;
  let min = rect.w;
  let max = -1;
  for (let y = top + 2; y <= Math.min(rect.h - 1, top + 5); y++)
    for (let x = 0; x < rect.w; x++)
      if (opaque(x, y)) {
        min = Math.min(min, x);
        max = Math.max(max, x);
      }
  return max < 0 ? undefined : { x: Math.round((min + max) / 2), top };
}

/** The cat's outline colour: the shape of its head is found by it. */
const OUTLINE = 0x5c4e92;
/** Rows of the head taken as its shape (from the tip of the ears), and how far it is looked for. */
const HEAD_ROWS = 7;
const SEARCH = 9;

type Frame = { readonly rgba: Uint8Array | Uint8ClampedArray; readonly width: number; readonly rect: Rect };
type Rect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

const isOutline = (frame: Frame, x: number, y: number): boolean => {
  if (x < 0 || y < 0 || x >= frame.rect.w || y >= frame.rect.h) return false;
  const i = ((frame.rect.y + y) * frame.width + frame.rect.x + x) * 4;
  return (
    (frame.rgba[i + 3] ?? 0) > 0 &&
    (((frame.rgba[i] ?? 0) << 16) | ((frame.rgba[i + 1] ?? 0) << 8) | (frame.rgba[i + 2] ?? 0)) === OUTLINE
  );
};

/**
 * Finds the head of a frame where a tool or a raised arm may stand above it: the outline of the head of a
 * resting frame (`model`, whose head `headAnchor` reads) is looked for around the same place, and the best
 * match moves its anchor. Ties keep the place nearest the model's.
 */
export function headLike(frame: Frame, model: Frame): HeadAnchor | undefined {
  const anchor = headAnchor(model.rgba, model.width, model.rect);
  if (!anchor) return undefined;
  const shape: [number, number][] = [];
  for (let y = anchor.top; y < anchor.top + HEAD_ROWS; y++)
    for (let x = 0; x < model.rect.w; x++) if (isOutline(model, x, y)) shape.push([x, y]);
  let best = { score: -1, dx: 0, dy: 0 };
  for (let dy = -SEARCH; dy <= SEARCH; dy++)
    for (let dx = -SEARCH; dx <= SEARCH; dx++) {
      let score = 0;
      for (const [x, y] of shape) if (isOutline(frame, x + dx, y + dy)) score++;
      const nearer = Math.abs(dx) + Math.abs(dy) < Math.abs(best.dx) + Math.abs(best.dy);
      if (score > best.score || (score === best.score && nearer)) best = { score, dx, dy };
    }
  return { x: anchor.x + best.dx, top: anchor.top + best.dy };
}

/** Pixel art of an accessory: rows of characters, each a colour of its palette ("." is empty). */
export interface AccessoryArt {
  readonly rows: readonly string[];
  readonly palette: Readonly<Record<string, number>>;
  /** How far its bottom row sits below the top of the head, in pixels. */
  readonly sink: number;
}

/** The accessories, seen from the front or back (down, up) and from the side (left; right is mirrored). */
export const HATS: Record<Exclude<Hat, 'none'>, { readonly front: AccessoryArt; readonly side: AccessoryArt }> = {
  straw: {
    front: {
      rows: ['...ooooo...', '..oyyyyyo..', '..obbbbbo..', 'ooyyyyyyyoo', 'oyyyyyyyyyo', '.ooooooooo.'],
      palette: { o: 0x5c4e92, y: 0xeae178, b: 0xbd757e },
      sink: 3,
    },
    side: {
      rows: ['..oooo...', '.oyyyyo..', '.obbbbo..', 'oyyyyyyoo', '.ooooooo.'],
      palette: { o: 0x5c4e92, y: 0xeae178, b: 0xbd757e },
      sink: 3,
    },
  },
  flower: {
    front: {
      rows: ['.o.o.', 'opopo', '.oyo.', 'opopo', '.o.o.'],
      palette: { o: 0x5c4e92, p: 0xf3f4e7, y: 0xeae178 },
      sink: 1,
    },
    side: {
      rows: ['.o.', 'oyo', '.o.'],
      palette: { o: 0x5c4e92, y: 0xeae178 },
      sink: 1,
    },
  },
  bow: {
    front: {
      rows: ['oo...oo', 'opoooqo', 'oppoqqo', 'opoooqo', 'oo...oo'],
      palette: { o: 0x5c4e92, p: 0xd99a9a, q: 0xbd757e },
      sink: 2,
    },
    side: {
      rows: ['oo.oo', 'opopo', 'oo.oo'],
      palette: { o: 0x5c4e92, p: 0xd99a9a },
      sink: 1,
    },
  },
};

/** An accessory as RGBA pixels, mirrored for the right side. */
export function accessoryPixels(
  art: AccessoryArt,
  mirror = false,
): { width: number; height: number; rgba: Uint8Array } {
  const height = art.rows.length;
  const width = Math.max(...art.rows.map((row) => row.length));
  const rgba = new Uint8Array(width * height * 4);
  art.rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const colour = art.palette[row[x] ?? '.'];
      if (colour === undefined) continue;
      const i = (y * width + (mirror ? width - 1 - x : x)) * 4;
      rgba[i] = colour >> 16;
      rgba[i + 1] = (colour >> 8) & 0xff;
      rgba[i + 2] = colour & 0xff;
      rgba[i + 3] = 255;
    }
  });
  return { width, height, rgba };
}

/** Which view of an accessory a facing shows. */
export const viewOf = (facing: 'up' | 'down' | 'left' | 'right'): { side: boolean; mirror: boolean } => ({
  side: facing === 'left' || facing === 'right',
  mirror: facing === 'right',
});

/** Where an accessory's top-left goes in a frame, from the head of that frame. */
export const accessoryAt = (head: HeadAnchor, art: AccessoryArt, width: number): { x: number; y: number } => ({
  x: head.x - Math.floor(width / 2),
  y: head.top + art.sink - art.rows.length + 1,
});
