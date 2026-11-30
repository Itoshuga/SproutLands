// In-memory 8-bit RGBA images and the few pixel operations the asset pipeline needs.
import { decodePng } from './png-decode.ts';

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  /** Row-major RGBA, 4 bytes per pixel. */
  readonly data: Uint8Array;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function createImage(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

export function readPngImage(buf: Buffer): RgbaImage {
  const png = decodePng(buf);
  return { width: png.width, height: png.height, data: png.rgba };
}

export function containsRect(image: RgbaImage, r: Rect): boolean {
  return (
    r.x >= 0 &&
    r.y >= 0 &&
    r.width > 0 &&
    r.height > 0 &&
    r.x + r.width <= image.width &&
    r.y + r.height <= image.height
  );
}

function assertInside(image: RgbaImage, r: Rect, what: string): void {
  if (!containsRect(image, r)) {
    throw new Error(
      `${what} ${r.x},${r.y} ${r.width}x${r.height} lies outside the ${image.width}x${image.height} image`,
    );
  }
}

/** True when every pixel of the rectangle is fully transparent. */
export function isTransparent(image: RgbaImage, r: Rect): boolean {
  assertInside(image, r, 'Region');
  for (let y = r.y; y < r.y + r.height; y++) {
    for (let x = r.x; x < r.x + r.width; x++) {
      if (image.data[(y * image.width + x) * 4 + 3] !== 0) return false;
    }
  }
  return true;
}

/** Copies the `from` rectangle of `src` into `dst` with its top-left corner at (dx, dy). */
export function blit(src: RgbaImage, from: Rect, dst: RgbaImage, dx: number, dy: number): void {
  assertInside(src, from, 'Source region');
  assertInside(dst, { x: dx, y: dy, width: from.width, height: from.height }, 'Destination region');
  for (let row = 0; row < from.height; row++) {
    const s = ((from.y + row) * src.width + from.x) * 4;
    const d = ((dy + row) * dst.width + dx) * 4;
    dst.data.set(src.data.subarray(s, s + from.width * 4), d);
  }
}

/**
 * Repeats the border pixels of `r` outward by `amount` pixels (edges, then corners).
 * Sampling slightly outside a sprite then returns its own edge colour instead of a neighbour's,
 * which removes texture bleeding between packed sprites at any camera position.
 */
export function extrude(image: RgbaImage, r: Rect, amount: number): void {
  assertInside(
    image,
    { x: r.x - amount, y: r.y - amount, width: r.width + 2 * amount, height: r.height + 2 * amount },
    'Extruded region',
  );
  const { data, width } = image;
  const copyPixel = (fromX: number, fromY: number, toX: number, toY: number): void => {
    const s = (fromY * width + fromX) * 4;
    data.copyWithin((toY * width + toX) * 4, s, s + 4);
  };
  for (let k = 1; k <= amount; k++) {
    for (let x = r.x; x < r.x + r.width; x++) {
      copyPixel(x, r.y, x, r.y - k);
      copyPixel(x, r.y + r.height - 1, x, r.y + r.height - 1 + k);
    }
  }
  for (let y = r.y - amount; y < r.y + r.height + amount; y++) {
    for (let k = 1; k <= amount; k++) {
      copyPixel(r.x, y, r.x - k, y);
      copyPixel(r.x + r.width - 1, y, r.x + r.width - 1 + k, y);
    }
  }
}
