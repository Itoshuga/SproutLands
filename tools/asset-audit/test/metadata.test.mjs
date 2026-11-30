import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAsepriteMetadata } from '../lib/aseprite.mjs';
import { readFontMetadata, readGifMetadata, readWavMetadata } from '../lib/media.mjs';

// --- WAV ---------------------------------------------------------------------------------------

function riff(id, body) {
  const head = Buffer.alloc(8);
  head.write(id, 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

function wav16({ sampleRate, frames }) {
  const channels = frames[0].length;
  const data = Buffer.alloc(frames.length * channels * 2);
  frames.forEach((frame, i) => frame.forEach((s, c) => data.writeInt16LE(Math.round(s * 32767), (i * channels + c) * 2)));
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(sampleRate, 4);
  fmt.writeUInt32LE(sampleRate * channels * 2, 8);
  fmt.writeUInt16LE(channels * 2, 12);
  fmt.writeUInt16LE(16, 14);
  return riff('RIFF', Buffer.concat([Buffer.from('WAVE'), riff('fmt ', fmt), riff('data', data)]));
}

test('measures audible span, trailing silence, peak and channel identity of a WAV', () => {
  const frames = Array.from({ length: 100 }, (_, i) => (i < 20 ? [0.5, 0.5] : [0, 0]));
  const meta = readWavMetadata(wav16({ sampleRate: 1000, frames }));
  assert.equal(meta.format, 'PCM');
  assert.equal(meta.channels, 2);
  assert.equal(meta.durationMs, 100);
  assert.deepEqual(meta.signal, {
    peakDbfs: -6,
    silenceThresholdDbfs: -50,
    audibleStartMs: 0,
    audibleEndMs: 20,
    trailingSilenceMs: 80,
    channelsIdentical: true,
  });
});

test('detects stereo files whose channels differ', () => {
  const meta = readWavMetadata(wav16({ sampleRate: 1000, frames: [[0.5, 0.25], [0, 0]] }));
  assert.equal(meta.signal.channelsIdentical, false);
});

// --- GIF ---------------------------------------------------------------------------------------

test('counts GIF frames, delays and loop count', () => {
  const frame = (delayCs) => [
    0x21, 0xf9, 0x04, 0x00, delayCs, 0x00, 0x00, 0x00, // graphic control extension
    0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0x00, // image descriptor 2x1, no local colour table
    0x02, 0x02, 0x4c, 0x01, 0x00, // LZW minimum code size + one data sub-block + terminator
  ];
  const gif = Buffer.from([
    ...Buffer.from('GIF89a'), 2, 0, 1, 0, 0x80, 0, 0, // logical screen, 2-entry global colour table
    0, 0, 0, 255, 255, 255,
    0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01, 0x00, 0x00, 0x00,
    ...frame(5), ...frame(10),
    0x3b,
  ]);
  assert.deepEqual(readGifMetadata(gif), { width: 2, height: 1, frameCount: 2, delaysMs: [50, 100], loops: 0 });
});

// --- Fonts -------------------------------------------------------------------------------------

function fontWithCmap(segments) {
  const segCount = segments.length + 1; // + mandatory 0xFFFF terminator segment
  const ends = [...segments.map(([, end]) => end), 0xffff];
  const starts = [...segments.map(([start]) => start), 0xffff];
  const words = [4, 16 + segCount * 8, 0, segCount * 2, 0, 0, 0, ...ends, 0, ...starts, ...Array(segCount).fill(1), ...Array(segCount).fill(0)];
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

test('reports missing printable ASCII and French characters from the cmap', () => {
  const meta = readFontMetadata(fontWithCmap([[0x20, 0x7e], [0xe9, 0xe9]])); // ASCII + "é"
  assert.equal(meta.coverage.mappedCodePoints, 96);
  assert.equal(meta.coverage.missingPrintableAscii, '');
  assert.ok(!meta.coverage.missingFrench.includes('é'));
  assert.ok(meta.coverage.missingFrench.includes('è'));

  const lettersOnly = readFontMetadata(fontWithCmap([[0x41, 0x5a]]));
  assert.ok(lettersOnly.coverage.missingPrintableAscii.includes('#'));
  assert.ok(!lettersOnly.coverage.missingPrintableAscii.includes('A'));
});

// --- Aseprite ----------------------------------------------------------------------------------

const aseChunk = (type, body) => {
  const head = Buffer.alloc(6);
  head.writeUInt32LE(body.length + 6, 0);
  head.writeUInt16LE(type, 4);
  return Buffer.concat([head, body]);
};
const aseString = (s) => {
  const bytes = Buffer.from(s, 'utf8');
  const length = Buffer.alloc(2);
  length.writeUInt16LE(bytes.length);
  return Buffer.concat([length, bytes]);
};
const aseFrame = (durationMs, chunks) => {
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(16);
  head.writeUInt32LE(16 + body.length, 0);
  head.writeUInt16LE(0xf1fa, 4);
  head.writeUInt16LE(chunks.length, 6);
  head.writeUInt16LE(durationMs, 8);
  head.writeUInt32LE(chunks.length, 12);
  return Buffer.concat([head, body]);
};
const aseLayer = (name) => {
  const body = Buffer.alloc(16);
  body.writeUInt16LE(1, 0); // visible
  body[12] = 255;
  return aseChunk(0x2004, Buffer.concat([body, aseString(name)]));
};
const aseCel = (x, y, w, h) => {
  const body = Buffer.alloc(24);
  body.writeInt16LE(x, 2);
  body.writeInt16LE(y, 4);
  body[6] = 255;
  body.writeUInt16LE(2, 7); // compressed image
  body.writeUInt16LE(w, 16);
  body.writeUInt16LE(h, 18);
  return aseChunk(0x2005, body);
};
const aseTags = (tags) => {
  const parts = [Buffer.alloc(10)];
  parts[0].writeUInt16LE(tags.length, 0);
  for (const { name, from, to, direction } of tags) {
    const t = Buffer.alloc(17);
    t.writeUInt16LE(from, 0);
    t.writeUInt16LE(to, 2);
    t[4] = direction;
    parts.push(t, aseString(name));
  }
  return aseChunk(0x2018, Buffer.concat(parts));
};

test('reads Aseprite durations, tags and per-layer cel bounds', () => {
  const frames = [
    aseFrame(100, [aseLayer('walk'), aseCel(16, 0, 16, 16), aseTags([{ name: 'walk', from: 0, to: 1, direction: 2 }])]),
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

  assert.equal(meta.frameCount, 2);
  assert.deepEqual(meta.frameDurationsMs, [100, 150]);
  assert.deepEqual(meta.grid, { x: 0, y: 0, width: 16, height: 16 });
  assert.equal(meta.layers.length, 1);
  assert.deepEqual(meta.layers[0].celBounds, { x: 0, y: 0, right: 32, bottom: 16 });
  assert.deepEqual(meta.tags, [
    { name: 'walk', from: 0, to: 1, direction: 'ping-pong', repeat: 0, frameCount: 2, totalMs: 250, uniformFrameMs: null },
  ]);
});
