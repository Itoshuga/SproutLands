// Pixel art turned without breaking its lines (lot 4.11): the RotSprite method (Xenowhirl, 2007), the one pixel
// artists use to draw a sprite at an angle. The sprite is enlarged eight times with Scale2x, which rounds its
// diagonals instead of repeating square pixels, turned at that size with the nearest pixel, then brought back
// with one sample per 8 × 8 block. A plain nearest rotation at the sprite's own size leaves holes, doubled
// pixels and broken outlines; this keeps every colour of the sprite and adds none.
import { createImage, type RgbaImage } from '@cozy/image-io';

/** One pixel as a number, every fully transparent pixel the same. */
const colourAt = (image: RgbaImage, i: number): number => {
  const d = image.data;
  const a = d[i * 4 + 3] ?? 0;
  if (a === 0) return 0;
  return (((d[i * 4] ?? 0) << 24) | ((d[i * 4 + 1] ?? 0) << 16) | ((d[i * 4 + 2] ?? 0) << 8) | a) >>> 0;
};

const fromColours = (width: number, height: number, colours: Uint32Array): RgbaImage => {
  const out = createImage(width, height);
  colours.forEach((c, i) => out.data.set([c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255, c & 255], i * 4));
  return out;
};

const coloursOf = (image: RgbaImage): Uint32Array => {
  const colours = new Uint32Array(image.width * image.height);
  for (let i = 0; i < colours.length; i++) colours[i] = colourAt(image, i);
  return colours;
};

/** Scale2x (EPX): twice the size, a diagonal edge rounded where two neighbours of a pixel agree. */
function scale2x(width: number, height: number, src: Uint32Array): Uint32Array {
  const out = new Uint32Array(width * 2 * height * 2);
  const at = (x: number, y: number): number =>
    src[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))] ?? 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = at(x, y);
      const a = at(x, y - 1); // above
      const b = at(x + 1, y); // right
      const c = at(x - 1, y); // left
      const d = at(x, y + 1); // below
      const o = 2 * y * (2 * width) + 2 * x;
      out[o] = c === a && c !== d && a !== b ? a : p;
      out[o + 1] = a === b && a !== c && b !== d ? b : p;
      out[o + 2 * width] = d === c && d !== b && c !== a ? c : p;
      out[o + 2 * width + 1] = b === d && b !== a && d !== c ? d : p;
    }
  }
  return out;
}

/** The image enlarged with Scale2x: twice, four or eight times. */
export function scale2xTimes(image: RgbaImage, times: number): RgbaImage {
  let width = image.width;
  let height = image.height;
  let colours = coloursOf(image);
  for (let i = 0; i < times; i++) {
    colours = scale2x(width, height, colours);
    width *= 2;
    height *= 2;
  }
  return fromColours(width, height, colours);
}

const UP = 8; // three Scale2x

/**
 * The image turned by `degrees` (positive: clockwise on screen, y downwards) about the centre of its pixel
 * `pivot`, the RotSprite way, on a canvas of the same size: what turns out of it is cut.
 */
export function rotSprite(image: RgbaImage, pivot: { x: number; y: number }, degrees: number): RgbaImage {
  const big = coloursOf(scale2xTimes(image, 3));
  const bigWidth = image.width * UP;
  const bigHeight = image.height * UP;
  const out = new Uint32Array(image.width * image.height);
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const px = (pivot.x + 0.5) * UP;
  const py = (pivot.y + 0.5) * UP;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      // The centre of this pixel at eight times the size, turned back onto the enlarged sprite.
      const dx = (x + 0.5) * UP - px;
      const dy = (y + 0.5) * UP - py;
      const sx = Math.floor(cos * dx + sin * dy + px);
      const sy = Math.floor(-sin * dx + cos * dy + py);
      if (sx >= 0 && sx < bigWidth && sy >= 0 && sy < bigHeight)
        out[y * image.width + x] = big[sy * bigWidth + sx] ?? 0;
    }
  }
  return fromColours(image.width, image.height, out);
}
