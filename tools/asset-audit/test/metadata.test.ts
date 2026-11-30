import { describe, expect, it } from 'vitest';
import { readAsepriteMetadata } from '../src/lib/aseprite.ts';
import { readFontMetadata, readGifMetadata, readWavMetadata } from '../src/lib/media.ts';

// --- WAV ---------------------------------------------------------------------------------------

function riff(id: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(id, 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

function wav16(sampleRate: number, frames: number[][]): Buffer {
  const channels = frames[0].length;
  const data = Buffer.alloc(frames.length * channels * 2);
  frames.forEach((frame, i) =>
    frame.forEach((s, c) => data.writeInt16LE(Math.round(s * 32767), (i * channels + c) * 2)),
  );
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(sampleRate, 4);
  fmt.writeUInt32LE(sampleRate * channels * 2, 8);
  fmt.writeUInt16LE(channels * 2, 12);
  fmt.writeUInt16LE(16, 14);
  return riff('RIFF', Buffer.concat([Buffer.from('WAVE'), riff('fmt ', fmt), riff('data', data)]));
}

describe('readWavMetadata', () => {
  it('measures audible span, trailing silence, peak and channel identity', () => {
    const frames = Array.from({ length: 100 }, (_, i) => (i < 20 ? [0.5, 0.5] : [0, 0]));
    const meta = readWavMetadata(wav16(1000, frames));
    expect(meta.format).toBe('PCM');
    expect(meta.channels).toBe(2);
    expect(meta.durationMs).toBe(100);
    expect(meta.signal).toEqual({
      peakDbfs: -6,
      silenceThresholdDbfs: -50,
      audibleStartMs: 0,
      audibleEndMs: 20,
      trailingSilenceMs: 80,
      channelsIdentical: true,
    });
  });

  it('detects stereo files whose channels differ', () => {
    const meta = readWavMetadata(
      wav16(1000, [
        [0.5, 0.25],
        [0, 0],
      ]),
    );
    expect(meta.signal?.channelsIdentical).toBe(false);
  });
});

// --- GIF ---------------------------------------------------------------------------------------

describe('readGifMetadata', () => {
  it('counts frames, delays and loop count', () => {
    const frame = (delayCs: number): number[] => [
      ...[0x21, 0xf9, 0x04, 0x00, delayCs, 0x00, 0x00, 0x00], // graphic control extension
      ...[0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0x00], // image descriptor 2x1, no local colour table
      ...[0x02, 0x02, 0x4c, 0x01, 0x00], // LZW minimum code size + one data sub-block + terminator
    ];
    const gif = Buffer.from([
      ...Buffer.from('GIF89a'),
      ...[2, 0, 1, 0, 0x80, 0, 0], // logical screen with a 2-entry global colour table
      ...[0, 0, 0, 255, 255, 255],
      ...[0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01, 0x00, 0x00, 0x00],
      ...frame(5),
      ...frame(10),
      0x3b,
    ]);
    expect(readGifMetadata(gif)).toEqual({ width: 2, height: 1, frameCount: 2, delaysMs: [50, 100], loops: 0 });
  });
});

// --- Fonts -------------------------------------------------------------------------------------

/** Builds a font holding only a format 4 cmap mapping the given [start, end] code point ranges. */
function fontWithCmap(segments: [number, number][]): Buffer {
  const segCount = segments.length + 1; // + mandatory 0xFFFF terminator segment
  const ends = [...segments.map(([, end]) => end), 0xffff];
  const starts = [...segments.map(([start]) => start), 0xffff];
  const words = [
    ...[4, 16 + segCount * 8, 0, segCount * 2, 0, 0, 0],
    ...ends,
    0,
    ...starts,
    ...(Array(segCount).fill(1) as number[]),
    ...(Array(segCount).fill(0) as number[]),
  ];
  const subtable = Buffer.alloc(words.length * 2);
  words.forEach((w, i) => subtable.writeUInt16BE(w, i * 2));
  const cmapHeader = Buffer.alloc(12);
  cmapHeader.writeUInt16BE(1, 2); // one encoding record
  cmapHeader.writeUInt16BE(3, 4); // platform: Windows
  cmapHeader.writeUInt16BE(1, 6); // encoding: Unicode BMP
  cmapHeader.writeUInt32BE(12, 8);
  const offsetTable = Buffer.alloc(28);
  offsetTable.writeUInt32BE(0x00010000, 0);
  offsetTable.writeUInt16BE(1, 4);
  offsetTable.write('cmap', 12, 'latin1');
  offsetTable.writeUInt32BE(28, 20);
  offsetTable.writeUInt32BE(12 + subtable.length, 24);
  return Buffer.concat([offsetTable, cmapHeader, subtable]);
}

interface TableSpec {
  tag: string;
  body: Buffer;
}

/** Assembles a TrueType file from its tables (4-byte aligned, as in a real font). */
function sfnt(tables: TableSpec[]): Buffer {
  const header = Buffer.alloc(12 + tables.length * 16);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(tables.length, 4);
  let offset = header.length;
  const bodies: Buffer[] = [];
  tables.forEach(({ tag, body }, i) => {
    const padded = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4)]);
    header.write(tag, 12 + i * 16, 'latin1');
    header.writeUInt32BE(offset, 12 + i * 16 + 8);
    header.writeUInt32BE(body.length, 12 + i * 16 + 12);
    bodies.push(padded);
    offset += padded.length;
  });
  return Buffer.concat([header, ...bodies]);
}

const words = (values: number[]): Buffer => {
  const b = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => b.writeUInt16BE(v & 0xffff, i * 2));
  return b;
};

/**
 * A font whose cmap maps code points to explicit glyph ids, and whose glyphs have the given outline
 * lengths (0 = empty). Segment 0 uses the glyph id array (idRangeOffset), the others idDelta.
 */
function fontWithGlyphs(
  arrayed: { start: number; glyphs: number[] },
  direct: [number, number][],
  glyphLengths: number[],
): Buffer {
  const segments = [
    { start: arrayed.start, end: arrayed.start + arrayed.glyphs.length - 1, delta: 0, arrayed: true },
    ...direct.map(([cp, glyph]) => ({ start: cp, end: cp, delta: glyph - cp, arrayed: false })),
    { start: 0xffff, end: 0xffff, delta: 1, arrayed: false },
  ];
  const segCount = segments.length;
  // The glyph id array follows idRangeOffset[]; from entry 0, it starts segCount words further.
  const rangeOffsets = segments.map((s, i) => (s.arrayed ? (segCount - i) * 2 : 0));
  const cmapBody = words([
    4,
    0, // length (unused by the reader)
    0,
    segCount * 2,
    0,
    0,
    0,
    ...segments.map((s) => s.end),
    0,
    ...segments.map((s) => s.start),
    ...segments.map((s) => s.delta),
    ...rangeOffsets,
    ...arrayed.glyphs,
  ]);
  const cmap = Buffer.concat([words([0, 1, 3, 1, 0, 12]), cmapBody]);
  const head = Buffer.alloc(54);
  head.writeUInt16BE(16, 18); // unitsPerEm
  head.writeInt16BE(0, 50); // short loca offsets
  const maxp = Buffer.alloc(6);
  maxp.writeUInt32BE(0x00005000, 0);
  maxp.writeUInt16BE(glyphLengths.length, 4);
  const offsets = [0];
  for (const length of glyphLengths) offsets.push((offsets.at(-1) ?? 0) + length);
  const loca = words(offsets.map((o) => o / 2));
  const glyf = Buffer.alloc(offsets.at(-1) ?? 0);
  return sfnt([
    { tag: 'cmap', body: cmap },
    { tag: 'glyf', body: glyf },
    { tag: 'head', body: head },
    { tag: 'loca', body: loca },
    { tag: 'maxp', body: maxp },
  ]);
}

describe('readFontMetadata glyph resolution', () => {
  // Glyphs: 0 .notdef, 1 "A", 2 empty, 3 "C", 4 space (empty, legitimately), 5 "é".
  const font = fontWithGlyphs(
    { start: 0x41, glyphs: [1, 0, 3, 2] }, // A → 1, B → .notdef, C → 3, D → empty outline
    [
      [0x20, 4],
      [0xe9, 5],
      [0xe8, 2], // è → empty outline
    ],
    [8, 8, 0, 8, 0, 8],
  );
  const coverage = readFontMetadata(font).coverage;

  it('follows idRangeOffset and idDelta to real glyph ids, and treats .notdef as missing', () => {
    expect(coverage?.characters).toBe(' ACé');
    expect(coverage?.missingPrintableAscii).toContain('B');
    expect(coverage?.missingPrintableAscii).not.toContain('A');
  });

  it('reports printable characters mapped to an empty outline, but accepts an empty space', () => {
    expect(coverage?.emptyGlyphs).toBe('Dè');
    expect(coverage?.missingPrintableAscii).toContain('D');
    expect(coverage?.missingPrintableAscii).not.toContain(' ');
    expect(coverage?.missingFrench).toContain('è');
    expect(coverage?.missingFrench).not.toContain('é');
    expect(coverage?.mappedCodePoints).toBe(4);
  });
});

describe('readFontMetadata', () => {
  it('reports missing printable ASCII and French characters from the cmap', () => {
    const meta = readFontMetadata(
      fontWithCmap([
        [0x20, 0x7e],
        [0xe9, 0xe9],
      ]),
    ); // ASCII + "é"
    expect(meta.coverage?.mappedCodePoints).toBe(96);
    expect(meta.coverage?.missingPrintableAscii).toBe('');
    expect(meta.coverage?.missingFrench).not.toContain('é');
    expect(meta.coverage?.missingFrench).toContain('è');

    const lettersOnly = readFontMetadata(fontWithCmap([[0x41, 0x5a]]));
    expect(lettersOnly.coverage?.missingPrintableAscii).toContain('#');
    expect(lettersOnly.coverage?.missingPrintableAscii).not.toContain('A');
  });
});

// --- Aseprite ----------------------------------------------------------------------------------

function aseChunk(type: number, body: Buffer): Buffer {
  const head = Buffer.alloc(6);
  head.writeUInt32LE(body.length + 6, 0);
  head.writeUInt16LE(type, 4);
  return Buffer.concat([head, body]);
}

function aseString(s: string): Buffer {
  const bytes = Buffer.from(s, 'utf8');
  const length = Buffer.alloc(2);
  length.writeUInt16LE(bytes.length);
  return Buffer.concat([length, bytes]);
}

function aseFrame(durationMs: number, chunks: Buffer[]): Buffer {
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(16);
  head.writeUInt32LE(16 + body.length, 0);
  head.writeUInt16LE(0xf1fa, 4);
  head.writeUInt16LE(chunks.length, 6);
  head.writeUInt16LE(durationMs, 8);
  head.writeUInt32LE(chunks.length, 12);
  return Buffer.concat([head, body]);
}

function aseLayer(name: string): Buffer {
  const body = Buffer.alloc(16);
  body.writeUInt16LE(1, 0); // visible
  body[12] = 255;
  return aseChunk(0x2004, Buffer.concat([body, aseString(name)]));
}

function aseCel(x: number, y: number, w: number, h: number): Buffer {
  const body = Buffer.alloc(24);
  body.writeInt16LE(x, 2);
  body.writeInt16LE(y, 4);
  body[6] = 255;
  body.writeUInt16LE(2, 7); // compressed image
  body.writeUInt16LE(w, 16);
  body.writeUInt16LE(h, 18);
  return aseChunk(0x2005, body);
}

function aseTags(tags: { name: string; from: number; to: number; direction: number }[]): Buffer {
  const header = Buffer.alloc(10);
  header.writeUInt16LE(tags.length, 0);
  const parts: Buffer[] = [header];
  for (const { name, from, to, direction } of tags) {
    const t = Buffer.alloc(17);
    t.writeUInt16LE(from, 0);
    t.writeUInt16LE(to, 2);
    t[4] = direction;
    parts.push(t, aseString(name));
  }
  return aseChunk(0x2018, Buffer.concat(parts));
}

describe('readAsepriteMetadata', () => {
  it('reads durations, tags and per-layer cel bounds', () => {
    const frames = [
      aseFrame(100, [
        aseLayer('walk'),
        aseCel(16, 0, 16, 16),
        aseTags([{ name: 'walk', from: 0, to: 1, direction: 2 }]),
      ]),
      aseFrame(150, [aseCel(0, 4, 8, 8)]),
    ];
    const header = Buffer.alloc(128);
    header.writeUInt16LE(0xa5e0, 4);
    header.writeUInt16LE(frames.length, 6);
    header.writeUInt16LE(32, 8);
    header.writeUInt16LE(16, 10);
    header.writeUInt16LE(32, 12);
    header.writeUInt16LE(16, 40);
    header.writeUInt16LE(16, 42);
    const meta = readAsepriteMetadata(Buffer.concat([header, ...frames]));

    expect(meta.frameCount).toBe(2);
    expect(meta.frameDurationsMs).toEqual([100, 150]);
    expect(meta.grid).toEqual({ x: 0, y: 0, width: 16, height: 16 });
    expect(meta.layers).toHaveLength(1);
    expect(meta.layers[0]?.celBounds).toEqual({ x: 0, y: 0, right: 32, bottom: 16 });
    expect(meta.tags).toEqual([
      {
        name: 'walk',
        from: 0,
        to: 1,
        direction: 'ping-pong',
        repeat: 0,
        frameCount: 2,
        totalMs: 250,
        uniformFrameMs: null,
      },
    ]);
  });
});
