import { decodePng } from '@cozy/image-io';

/** Share of zoom x zoom screen blocks that are not one flat colour, at the best grid alignment. */
export function crispness(png: Buffer, zoom: number): { nonUniformBlocks: number; offset: [number, number] } {
  const { width, height, rgba } = decodePng(png);
  const pixel = (x: number, y: number): number => {
    const i = (y * width + x) * 4;
    return ((rgba[i] ?? 0) << 16) | ((rgba[i + 1] ?? 0) << 8) | (rgba[i + 2] ?? 0);
  };
  let best = { nonUniformBlocks: 1, offset: [0, 0] as [number, number] };
  for (let oy = 0; oy < zoom; oy++) {
    for (let ox = 0; ox < zoom; ox++) {
      let blocks = 0;
      let mixed = 0;
      for (let by = oy; by + zoom <= height; by += zoom) {
        for (let bx = ox; bx + zoom <= width; bx += zoom) {
          blocks++;
          const first = pixel(bx, by);
          outer: for (let y = by; y < by + zoom; y++) {
            for (let x = bx; x < bx + zoom; x++) {
              if (pixel(x, y) !== first) {
                mixed++;
                break outer;
              }
            }
          }
        }
      }
      const share = mixed / blocks;
      if (share < best.nonUniformBlocks) best = { nonUniformBlocks: Math.round(share * 1e6) / 1e6, offset: [ox, oy] };
    }
  }
  return best;
}
