import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { decodePng } from '../lib/png.mjs';

// --- Minimal PNG encoder used to build fixtures covering every decoder branch ------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
  return Buffer.concat([head, data, crc]);
}

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

function packRow(samples, bitDepth) {
  const out = Buffer.alloc(Math.ceil((samples.length * bitDepth) / 8));
  samples.forEach((s, i) => {
    if (bitDepth === 16) out.writeUInt16BE(s, i * 2);
    else if (bitDepth === 8) out[i] = s;
    else {
      const bit = i * bitDepth;
      out[bit >> 3] |= s << (8 - bitDepth - (bit & 7));
    }
  });
  return out;
}

function filterRow(type, row, prev, bpp) {
  const out = Buffer.alloc(row.length + 1);
  out[0] = type;
  for (let x = 0; x < row.length; x++) {
    const a = x >= bpp ? row[x - bpp] : 0;
    const b = prev ? prev[x] : 0;
    const c = x >= bpp && prev ? prev[x - bpp] : 0;
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    const predictor = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][type];
    out[x + 1] = (row[x] - predictor) & 0xff;
  }
  return out;
}

/** `pixels` is row-major; each entry is the array of raw samples for one pixel. Rows cycle through filters 0-4. */
function encodePng({ width, height, colorType, bitDepth, pixels, palette, trns, interlace = false }) {
  const bpp = Math.max(1, (CHANNELS[colorType] * bitDepth) >> 3);
  const encodeImage = (w, h, at) => {
    const rows = [];
    let prev = null;
    for (let y = 0; y < h; y++) {
      const row = packRow(Array.from({ length: w }, (_, x) => at(x, y)).flat(), bitDepth);
      rows.push(filterRow(y % 5, row, prev, bpp));
      prev = row;
    }
    return rows;
  };
  const scanlines = [];
  if (!interlace) {
    scanlines.push(...encodeImage(width, height, (x, y) => pixels[y * width + x]));
  } else {
    for (const [x0, y0, dx, dy] of ADAM7) {
      const w = Math.ceil((width - x0) / dx);
      const h = Math.ceil((height - y0) / dy);
      if (w > 0 && h > 0) scanlines.push(...encodeImage(w, h, (x, y) => pixels[(y0 + y * dy) * width + x0 + x * dx]));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[12] = interlace ? 1 : 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...(palette ? [chunk('PLTE', Buffer.from(palette.flat()))] : []),
    ...(trns ? [chunk('tRNS', Buffer.from(trns))] : []),
    chunk('IDAT', deflateSync(Buffer.concat(scanlines))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const rgbaPixels = (w, h) =>
  Array.from({ length: w * h }, (_, i) => [(i * 37) & 255, (i * 91) & 255, (i * 13 + 7) & 255, [0, 128, 255][i % 3]]);

// --- Tests -------------------------------------------------------------------------------------

test('decodes 8-bit RGBA rows using every filter type', () => {
  const pixels = rgbaPixels(4, 5);
  const image = decodePng(encodePng({ width: 4, height: 5, colorType: 6, bitDepth: 8, pixels }));
  assert.equal(image.width, 4);
  assert.equal(image.height, 5);
  assert.deepEqual([...image.rgba], pixels.flat());
});

test('decodes Adam7-interlaced images', () => {
  const pixels = rgbaPixels(9, 7);
  const image = decodePng(encodePng({ width: 9, height: 7, colorType: 6, bitDepth: 8, pixels, interlace: true }));
  assert.equal(image.interlaced, true);
  assert.deepEqual([...image.rgba], pixels.flat());
});

test('decodes 2-bit indexed colour with partial tRNS alpha', () => {
  const palette = [[10, 20, 30], [40, 50, 60], [70, 80, 90], [100, 110, 120]];
  const trns = [0, 128]; // entries 2 and 3 have no alpha entry and stay opaque
  const indices = [0, 1, 2, 3, 3, 2, 1, 0, 1, 2];
  const image = decodePng(encodePng({ width: 5, height: 2, colorType: 3, bitDepth: 2, pixels: indices.map((i) => [i]), palette, trns }));
  assert.deepEqual([...image.rgba], indices.flatMap((i) => [...palette[i], trns[i] ?? 255]));
});

test('decodes 1-bit greyscale across byte boundaries with a transparent grey level', () => {
  const bits = [0, 1, 1, 0, 1, 0, 0, 1, 1];
  const image = decodePng(encodePng({ width: 9, height: 1, colorType: 0, bitDepth: 1, pixels: bits.map((b) => [b]), trns: [0, 1] }));
  assert.deepEqual([...image.rgba], bits.flatMap((b) => (b ? [255, 255, 255, 0] : [0, 0, 0, 255])));
});

test('decodes 8-bit grey with alpha', () => {
  const pixels = [[0, 0], [100, 50], [255, 255]];
  const image = decodePng(encodePng({ width: 3, height: 1, colorType: 4, bitDepth: 8, pixels }));
  assert.deepEqual([...image.rgba], pixels.flatMap(([g, a]) => [g, g, g, a]));
});

test('reduces 16-bit RGB to 8 bits and compares tRNS at full precision', () => {
  const pixels = [[0x1234, 0xabcd, 0xffff], [0x0001, 0x0002, 0x0003], [0x8000, 0x8000, 0x8000]];
  const trns = [0x00, 0x01, 0x00, 0x02, 0x00, 0x03];
  const image = decodePng(encodePng({ width: 3, height: 1, colorType: 2, bitDepth: 16, pixels, trns }));
  assert.deepEqual([...image.rgba], [0x12, 0xab, 0xff, 255, 0x00, 0x00, 0x00, 0, 0x80, 0x80, 0x80, 255]);
});

test('rejects data that is not a PNG', () => {
  assert.throws(() => decodePng(Buffer.from('GIF89a-not-a-png')), /Not a PNG/);
});
