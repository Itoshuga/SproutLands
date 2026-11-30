// Minimal, dependency-free PNG decoder used by the asset audit tool.
// Supports every color type (0, 2, 3, 4, 6), bit depths 1-16 and Adam7 interlacing.
// Output is always 8-bit RGBA. 16-bit samples are reduced to their high byte,
// which is sufficient for inventory statistics (not for colour-exact processing).
import { inflateSync } from 'node:zlib';

export interface DecodedPng {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlaced: boolean;
  chunkTypes: string[];
  textChunks: Record<string, string>;
  rgba: Uint8Array;
}

interface PixelContext {
  bitDepth: number;
  colorType: number;
  channels: number;
  palette: Buffer | null;
  transparency: Buffer | null;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

export function decodePng(buf: Buffer): DecodedPng {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Not a PNG file (bad signature)');
  }
  let offset = 8;
  let header: { width: number; height: number; bitDepth: number; colorType: number; interlace: number } | null = null;
  let palette: Buffer | null = null;
  let transparency: Buffer | null = null;
  const idat: Buffer[] = [];
  const chunkTypes: string[] = [];
  const textChunks: Record<string, string> = {};

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('latin1', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (!chunkTypes.includes(type)) chunkTypes.push(type);
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data.readUInt8(8),
        colorType: data.readUInt8(9),
        interlace: data.readUInt8(12),
      };
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      transparency = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'tEXt') {
      const sep = data.indexOf(0);
      if (sep > 0) textChunks[data.toString('latin1', 0, sep)] = data.toString('latin1', sep + 1);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }

  if (!header) throw new Error('Missing IHDR chunk');
  const { width, height, bitDepth, colorType, interlace } = header;
  const channels = CHANNELS[colorType];
  if (channels === undefined) throw new Error(`Unsupported color type ${colorType}`);
  if (colorType === 3 && !palette) throw new Error('Indexed PNG without PLTE chunk');

  const raw = inflateSync(Buffer.concat(idat));
  const rgba = new Uint8Array(width * height * 4);
  const ctx: PixelContext = { bitDepth, colorType, channels, palette, transparency };

  if (interlace === 0) {
    const pixels = unfilter(raw, 0, width, height, channels, bitDepth);
    writePixels(ctx, pixels, width, height, (x, y) => (y * width + x) * 4, rgba);
  } else {
    let cursor = 0;
    for (const [x0, y0, dx, dy] of ADAM7) {
      const passWidth = Math.ceil((width - x0) / dx);
      const passHeight = Math.ceil((height - y0) / dy);
      if (passWidth <= 0 || passHeight <= 0) continue;
      const stride = Math.ceil((passWidth * channels * bitDepth) / 8);
      const pixels = unfilter(raw, cursor, passWidth, passHeight, channels, bitDepth);
      cursor += passHeight * (stride + 1);
      writePixels(ctx, pixels, passWidth, passHeight, (x, y) => ((y0 + y * dy) * width + (x0 + x * dx)) * 4, rgba);
    }
  }

  return { width, height, bitDepth, colorType, interlaced: interlace !== 0, chunkTypes, textChunks, rgba };
}

function unfilter(
  raw: Buffer,
  start: number,
  width: number,
  height: number,
  channels: number,
  bitDepth: number,
): Uint8Array {
  const bpp = Math.max(1, (channels * bitDepth) >> 3);
  const stride = Math.ceil((width * channels * bitDepth) / 8);
  const out = new Uint8Array(stride * height);
  let r = start;
  for (let y = 0; y < height; y++) {
    const filter = raw[r++]!;
    const row = y * stride;
    const prev = row - stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[r++]!;
      const a = x >= bpp ? out[row + x - bpp]! : 0;
      const b = y > 0 ? out[prev + x]! : 0;
      const c = x >= bpp && y > 0 ? out[prev + x - bpp]! : 0;
      let v: number;
      switch (filter) {
        case 0:
          v = value;
          break;
        case 1:
          v = value + a;
          break;
        case 2:
          v = value + b;
          break;
        case 3:
          v = value + ((a + b) >> 1);
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = value + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          throw new Error(`Invalid PNG filter type ${filter}`);
      }
      out[row + x] = v & 0xff;
    }
  }
  return out;
}

function writePixels(
  ctx: PixelContext,
  pixels: Uint8Array,
  width: number,
  height: number,
  targetIndex: (x: number, y: number) => number,
  rgba: Uint8Array,
): void {
  const { bitDepth, colorType, channels, palette, transparency } = ctx;
  const stride = Math.ceil((width * channels * bitDepth) / 8);
  const maxSample = (1 << Math.min(bitDepth, 8)) - 1;

  // Raw sample value at full precision (comparisons with tRNS need it).
  const sampleAt = (row: number, sampleIndex: number): number => {
    if (bitDepth === 8) return pixels[row + sampleIndex]!;
    if (bitDepth === 16) return (pixels[row + sampleIndex * 2]! << 8) | pixels[row + sampleIndex * 2 + 1]!;
    const bitOffset = sampleIndex * bitDepth;
    const byte = pixels[row + (bitOffset >> 3)]!;
    return (byte >> (8 - bitDepth - (bitOffset & 7))) & maxSample;
  };
  const to8 = (sample: number): number => {
    if (bitDepth === 8) return sample;
    if (bitDepth === 16) return sample >> 8;
    return Math.round((sample * 255) / maxSample);
  };

  for (let y = 0; y < height; y++) {
    const row = y * stride;
    for (let x = 0; x < width; x++) {
      const i = targetIndex(x, y);
      const s = x * channels;
      switch (colorType) {
        case 0: {
          const g = sampleAt(row, s);
          const v = to8(g);
          rgba[i] = v;
          rgba[i + 1] = v;
          rgba[i + 2] = v;
          rgba[i + 3] = transparency && transparency.length >= 2 && g === transparency.readUInt16BE(0) ? 0 : 255;
          break;
        }
        case 2: {
          const r = sampleAt(row, s);
          const g = sampleAt(row, s + 1);
          const b = sampleAt(row, s + 2);
          rgba[i] = to8(r);
          rgba[i + 1] = to8(g);
          rgba[i + 2] = to8(b);
          const transparent =
            transparency !== null &&
            transparency.length >= 6 &&
            r === transparency.readUInt16BE(0) &&
            g === transparency.readUInt16BE(2) &&
            b === transparency.readUInt16BE(4);
          rgba[i + 3] = transparent ? 0 : 255;
          break;
        }
        case 3: {
          const index = sampleAt(row, s);
          rgba[i] = palette?.[index * 3] ?? 0;
          rgba[i + 1] = palette?.[index * 3 + 1] ?? 0;
          rgba[i + 2] = palette?.[index * 3 + 2] ?? 0;
          rgba[i + 3] = transparency && index < transparency.length ? transparency[index]! : 255;
          break;
        }
        case 4: {
          const v = to8(sampleAt(row, s));
          rgba[i] = v;
          rgba[i + 1] = v;
          rgba[i + 2] = v;
          rgba[i + 3] = to8(sampleAt(row, s + 1));
          break;
        }
        case 6: {
          rgba[i] = to8(sampleAt(row, s));
          rgba[i + 1] = to8(sampleAt(row, s + 1));
          rgba[i + 2] = to8(sampleAt(row, s + 2));
          rgba[i + 3] = to8(sampleAt(row, s + 3));
          break;
        }
      }
    }
  }
}
