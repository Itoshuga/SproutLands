// The look of a character (lot 5.8a), on synthetic pixels: the licensed cat is never needed.
import { describe, expect, it } from 'vitest';
import {
  accessoryAt,
  accessoryPixels,
  DEFAULT_APPEARANCE,
  HATS,
  headAnchor,
  headLike,
  recolour,
  swapsOf,
} from '../src/world/appearance-art.ts';

const OUTLINE = [0x5c, 0x4e, 0x92];
const FUR = [0xf3, 0xf2, 0xc0];

/** A 16 × 16 frame with a head outline: a box from (x, y), 6 wide and 5 high, fur inside. */
function frame(x: number, y: number, extra?: [number, number]): Uint8Array {
  const rgba = new Uint8Array(16 * 16 * 4);
  const put = (px: number, py: number, c: number[]) => rgba.set([...c, 255], (py * 16 + px) * 4);
  for (let py = y; py < y + 5; py++)
    for (let px = x; px < x + 6; px++)
      put(px, py, px === x || px === x + 5 || py === y || py === y + 4 ? OUTLINE : FUR);
  if (extra) put(extra[0], extra[1], [0x81, 0x81, 0x81]);
  return rgba;
}
const rect = { x: 0, y: 0, w: 16, h: 16 };

describe('looks', () => {
  it('changes no colour for the default look, and only the cat’s own colours otherwise', () => {
    expect(swapsOf(DEFAULT_APPEARANCE).size).toBe(0);
    const rgba = frame(2, 4);
    recolour(rgba, swapsOf({ fur: 'grey', collar: 'purple', hat: 'none' }));
    expect([...rgba.subarray((5 * 16 + 3) * 4, (5 * 16 + 3) * 4 + 3)]).toEqual([0xc1, 0xc8, 0xb9]);
    expect([...rgba.subarray((4 * 16 + 2) * 4, (4 * 16 + 2) * 4 + 3)]).toEqual(OUTLINE);
  });

  it('reads the head of a resting frame', () => {
    expect(headAnchor(frame(2, 4), 16, rect)).toEqual({ x: 5, top: 4 });
  });

  it('finds the head by its outline even under a raised tool', () => {
    const model = { rgba: frame(2, 4), width: 16, rect };
    const acting = { rgba: frame(4, 6, [7, 0]), width: 16, rect };
    expect(headLike(acting, model)).toEqual({ x: 7, top: 6 });
  });

  it('draws hats from their rows, mirrored for the right side, sitting on the head', () => {
    const art = HATS.bow.side;
    const plain = accessoryPixels(art);
    const mirrored = accessoryPixels(art, true);
    expect([plain.width, plain.height]).toEqual([5, 3]);
    expect(plain.rgba[3]).toBe(255);
    expect(mirrored.rgba[4 * 4 + 3]).toBe(255);
    expect(accessoryAt({ x: 10, top: 5 }, art, plain.width)).toEqual({ x: 8, y: 4 });
  });
});
