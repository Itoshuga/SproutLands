// Deterministic PNG encoder for 8-bit RGBA images (non-interlaced).
// The same pixels always produce the same bytes: no timestamps or text chunks are written, the
// filter of each scanline is chosen by a fixed heuristic and zlib runs at a fixed level.
import { deflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BYTES_PER_PIXEL = 4;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Filters one scanline with the given type into `out` (after the filter byte). */
function filterScanline(type: number, row: Uint8Array, prev: Uint8Array | null, out: Uint8Array): void {
  out[0] = type;
  for (let x = 0; x < row.length; x++) {
    const a = x >= BYTES_PER_PIXEL ? row[x - BYTES_PER_PIXEL]! : 0;
    const b = prev ? prev[x]! : 0;
    const c = prev && x >= BYTES_PER_PIXEL ? prev[x - BYTES_PER_PIXEL]! : 0;
    let predictor = 0;
    if (type === 1) predictor = a;
    else if (type === 2) predictor = b;
    else if (type === 3) predictor = (a + b) >> 1;
    else if (type === 4) predictor = paeth(a, b, c);
    out[x + 1] = (row[x]! - predictor) & 0xff;
  }
}

/** Sum of absolute signed residuals: the classic "minimum sum" filter heuristic of libpng. */
function cost(filtered: Uint8Array): number {
  let sum = 0;
  for (let i = 1; i < filtered.length; i++) {
    const residual = filtered[i]!;
    sum += residual < 128 ? residual : 256 - residual;
  }
  return sum;
}

export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid PNG size ${width}x${height}`);
  }
  if (rgba.length !== width * height * BYTES_PER_PIXEL) {
    throw new Error(`Pixel buffer holds ${rgba.length} bytes, expected ${width * height * BYTES_PER_PIXEL}`);
  }
  const stride = width * BYTES_PER_PIXEL;
  const scanlines = new Uint8Array((stride + 1) * height);
  const candidate = new Uint8Array(stride + 1);
  const best = new Uint8Array(stride + 1);
  for (let y = 0; y < height; y++) {
    const row = rgba.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? rgba.subarray((y - 1) * stride, y * stride) : null;
    let bestCost = Infinity;
    for (let type = 0; type <= 4; type++) {
      filterScanline(type, row, prev, candidate);
      const c = cost(candidate);
      if (c < bestCost) {
        bestCost = c;
        best.set(candidate);
      }
    }
    scanlines.set(best, y * (stride + 1));
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: RGBA
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(scanlines, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
}
