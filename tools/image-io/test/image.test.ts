import { describe, expect, it } from 'vitest';
import { blit, createImage, extrude, isTransparent, readPngImage, type RgbaImage } from '../src/image.ts';
import { decodePng } from '../src/png-decode.ts';
import { encodePng } from '../src/png-encode.ts';

/** Image whose pixel (x, y) is [x, y, x + y, 255], so every pixel is distinguishable. */
function gradient(width: number, height: number): RgbaImage {
  const image = createImage(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) image.data.set([x, y, x + y, 255], (y * width + x) * 4);
  }
  return image;
}

const pixel = (image: RgbaImage, x: number, y: number): number[] => [
  ...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4),
];

describe('encodePng', () => {
  it('round-trips through the decoder', () => {
    const image = gradient(13, 7);
    image.data.set([10, 20, 30, 0], 0); // transparent pixel keeps its colour bytes
    image.data.set([200, 100, 50, 128], 4 * 20); // semi-transparent pixel
    const decoded = decodePng(encodePng(image.width, image.height, image.data));
    expect(decoded.width).toBe(13);
    expect(decoded.height).toBe(7);
    expect([...decoded.rgba]).toEqual([...image.data]);
  });

  it('is deterministic', () => {
    const image = gradient(32, 16);
    expect(encodePng(32, 16, image.data).equals(encodePng(32, 16, image.data))).toBe(true);
  });

  it('rejects a buffer that does not match the size', () => {
    expect(() => encodePng(2, 2, new Uint8Array(15))).toThrow(/expected 16/);
  });
});

describe('pixel operations', () => {
  it('blits a region and reads it back from an encoded PNG', () => {
    const src = gradient(8, 8);
    const dst = createImage(6, 6);
    blit(src, { x: 2, y: 3, width: 3, height: 2 }, dst, 1, 1);
    const roundTrip = readPngImage(encodePng(dst.width, dst.height, dst.data));
    expect(pixel(roundTrip, 1, 1)).toEqual([2, 3, 5, 255]);
    expect(pixel(roundTrip, 3, 2)).toEqual([4, 4, 8, 255]);
    expect(pixel(roundTrip, 0, 0)).toEqual([0, 0, 0, 0]);
  });

  it('refuses regions outside the images', () => {
    expect(() => blit(gradient(4, 4), { x: 2, y: 2, width: 3, height: 1 }, createImage(8, 8), 0, 0)).toThrow(/outside/);
    expect(() => blit(gradient(4, 4), { x: 0, y: 0, width: 2, height: 2 }, createImage(3, 3), 2, 2)).toThrow(/outside/);
  });

  it('extrudes edges and corners outward', () => {
    const atlas = createImage(6, 6);
    blit(gradient(2, 2), { x: 0, y: 0, width: 2, height: 2 }, atlas, 2, 2);
    extrude(atlas, { x: 2, y: 2, width: 2, height: 2 }, 2);
    expect(pixel(atlas, 2, 0)).toEqual(pixel(atlas, 2, 2)); // top edge
    expect(pixel(atlas, 5, 3)).toEqual(pixel(atlas, 3, 3)); // right edge
    expect(pixel(atlas, 0, 0)).toEqual(pixel(atlas, 2, 2)); // top-left corner
    expect(pixel(atlas, 5, 5)).toEqual(pixel(atlas, 3, 3)); // bottom-right corner
  });

  it('detects fully transparent regions', () => {
    const image = createImage(4, 4);
    image.data[(2 * 4 + 3) * 4 + 3] = 1;
    expect(isTransparent(image, { x: 0, y: 0, width: 4, height: 2 })).toBe(true);
    expect(isTransparent(image, { x: 2, y: 2, width: 2, height: 2 })).toBe(false);
  });
});
