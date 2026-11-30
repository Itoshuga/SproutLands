// Lightweight metadata readers for GIF previews, WAV sound effects and TrueType fonts.
// They parse container structures; WAV samples are scanned for levels, nothing else is decoded.

export interface GifMetadata {
  width: number;
  height: number;
  frameCount: number;
  delaysMs: number[];
  loops: number | null;
}

/** GIF: logical size, frame count and per-frame delays (from Graphic Control Extensions). */
export function readGifMetadata(buf: Buffer): GifMetadata {
  const signature = buf.toString('latin1', 0, 6);
  if (signature !== 'GIF87a' && signature !== 'GIF89a') throw new Error('Not a GIF file');
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  const packed = buf.readUInt8(10);
  let offset = 13;
  if (packed & 0x80) offset += 3 * (1 << ((packed & 0x07) + 1));

  const delaysMs: number[] = [];
  let pendingDelay = 0;
  let frameCount = 0;
  let loops: number | null = null;

  const skipSubBlocks = (start: number): number => {
    let o = start;
    while (o < buf.length && buf[o] !== 0) o += buf[o] + 1;
    return o + 1;
  };

  while (offset < buf.length) {
    const marker = buf[offset];
    if (marker === 0x3b) break; // trailer
    if (marker === 0x21) {
      const label = buf[offset + 1];
      if (label === 0xf9) {
        pendingDelay = buf.readUInt16LE(offset + 4) * 10;
      } else if (label === 0xff && buf.toString('latin1', offset + 3, offset + 14) === 'NETSCAPE2.0') {
        loops = buf.readUInt16LE(offset + 16);
      }
      offset = skipSubBlocks(offset + 2);
    } else if (marker === 0x2c) {
      const localPacked = buf[offset + 9];
      offset += 10;
      if (localPacked & 0x80) offset += 3 * (1 << ((localPacked & 0x07) + 1));
      offset = skipSubBlocks(offset + 1); // skip LZW minimum code size, then image data
      frameCount++;
      delaysMs.push(pendingDelay);
      pendingDelay = 0;
    } else {
      break; // unknown block: stop rather than misreport
    }
  }
  return { width, height, frameCount, delaysMs, loops };
}

export interface WavSignal {
  peakDbfs: number | null;
  silenceThresholdDbfs: number;
  audibleStartMs: number | null;
  audibleEndMs: number | null;
  trailingSilenceMs: number;
  channelsIdentical: boolean;
}

export interface WavMetadata {
  format: string | null;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  durationMs: number | null;
  info: Record<string, string>;
  chunks: string[];
  signal: WavSignal | null;
}

/**
 * WAV (RIFF/WAVE): format, duration, LIST/INFO metadata (artist, copyright, software...) and,
 * for PCM/float data, a signal analysis: peak level, audible span and whether channels are identical.
 */
export function readWavMetadata(buf: Buffer): WavMetadata {
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error('Not a RIFF/WAVE file');
  }
  const meta: WavMetadata = {
    format: null,
    channels: 0,
    sampleRate: 0,
    bitsPerSample: 0,
    durationMs: null,
    info: {},
    chunks: [],
    signal: null,
  };
  let byteRate = 0;
  let dataSize = 0;
  let dataOffset = -1;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('latin1', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    meta.chunks.push(id.trim());
    if (id === 'fmt ') {
      const formatCode = buf.readUInt16LE(body);
      meta.format =
        formatCode === 1
          ? 'PCM'
          : formatCode === 3
            ? 'IEEE float'
            : formatCode === 0xfffe
              ? 'extensible'
              : `0x${formatCode.toString(16)}`;
      meta.channels = buf.readUInt16LE(body + 2);
      meta.sampleRate = buf.readUInt32LE(body + 4);
      byteRate = buf.readUInt32LE(body + 8);
      meta.bitsPerSample = buf.readUInt16LE(body + 14);
    } else if (id === 'data') {
      dataSize = Math.min(size, buf.length - body);
      dataOffset = body;
    } else if (id === 'LIST' && buf.toString('latin1', body, body + 4) === 'INFO') {
      let o = body + 4;
      while (o + 8 <= body + size) {
        const key = buf.toString('latin1', o, o + 4);
        const len = buf.readUInt32LE(o + 4);
        meta.info[key] = buf.toString('latin1', o + 8, o + 8 + len).replace(/\0+$/, '');
        o += 8 + len + (len & 1);
      }
    }
    offset = body + size + (size & 1);
  }
  if (byteRate > 0) meta.durationMs = Math.round((dataSize / byteRate) * 1000);
  if (dataOffset >= 0 && meta.channels > 0 && meta.sampleRate > 0) {
    meta.signal = analyzeSamples(buf, dataOffset, dataSize, meta);
  }
  return meta;
}

const SILENCE_THRESHOLD_DBFS = -50;

/** Peak level, audible span (above -50 dBFS) and channel identity. Returns null for unsupported encodings. */
export function analyzeSamples(
  buf: Buffer,
  offset: number,
  size: number,
  {
    format,
    channels,
    sampleRate,
    bitsPerSample,
  }: Pick<WavMetadata, 'format' | 'channels' | 'sampleRate' | 'bitsPerSample'>,
): WavSignal | null {
  const bytesPerSample = bitsPerSample / 8;
  let read: (o: number) => number;
  if (format === 'IEEE float' && bitsPerSample === 32) read = (o) => buf.readFloatLE(o);
  else if (format === 'PCM' && bitsPerSample === 8) read = (o) => (buf.readUInt8(o) - 128) / 128;
  else if (format === 'PCM' && bitsPerSample === 16) read = (o) => buf.readInt16LE(o) / 32768;
  else if (format === 'PCM' && bitsPerSample === 24) read = (o) => buf.readIntLE(o, 3) / 8388608;
  else if (format === 'PCM' && bitsPerSample === 32) read = (o) => buf.readInt32LE(o) / 2147483648;
  else return null;

  const frameBytes = bytesPerSample * channels;
  const frames = Math.floor(size / frameBytes);
  const threshold = 10 ** (SILENCE_THRESHOLD_DBFS / 20);
  let peak = 0;
  let first = -1;
  let last = -1;
  let channelsIdentical = channels > 1;
  for (let f = 0; f < frames; f++) {
    const base = offset + f * frameBytes;
    let frameMax = 0;
    const firstSample = read(base);
    for (let c = 0; c < channels; c++) {
      const s = c === 0 ? firstSample : read(base + c * bytesPerSample);
      if (channelsIdentical && c > 0 && s !== firstSample) channelsIdentical = false;
      const a = Math.abs(s);
      if (a > frameMax) frameMax = a;
    }
    if (frameMax > peak) peak = frameMax;
    if (frameMax > threshold) {
      if (first < 0) first = f;
      last = f;
    }
  }
  const toMs = (frame: number): number => Math.round((frame / sampleRate) * 1000);
  return {
    peakDbfs: peak > 0 ? Math.round(20 * Math.log10(peak) * 10) / 10 : null,
    silenceThresholdDbfs: SILENCE_THRESHOLD_DBFS,
    audibleStartMs: first < 0 ? null : toMs(first),
    audibleEndMs: last < 0 ? null : toMs(last + 1),
    trailingSilenceMs: last < 0 ? toMs(frames) : toMs(frames - last - 1),
    channelsIdentical,
  };
}

const NAME_IDS: Readonly<Record<number, string>> = {
  0: 'copyright',
  1: 'family',
  2: 'subfamily',
  3: 'uniqueId',
  4: 'fullName',
  5: 'version',
  6: 'postscriptName',
  7: 'trademark',
  8: 'manufacturer',
  9: 'designer',
  10: 'description',
  11: 'vendorUrl',
  12: 'designerUrl',
  13: 'license',
  14: 'licenseUrl',
};

// Characters a French-language UI cannot do without (accents, ligatures, guillemets, euro sign, apostrophe).
const FRENCH_CHARACTERS = 'àâäæçéèêëîïôœùûüÿÀÂÄÆÇÉÈÊËÎÏÔŒÙÛÜŸ«»€’';

export interface FontMetadata {
  tables: string[];
  names: Record<string, string>;
  unitsPerEm: number | null;
  embedding: { fsType: number; meaning: string } | null;
  coverage: {
    /** Code points that render a real glyph (not .notdef, not an empty outline unless whitespace). */
    mappedCodePoints: number;
    /** Every printable character that renders a real glyph, in code point order. */
    characters: string;
    /** Printable non-whitespace characters mapped to an empty outline: they would render as nothing. */
    emptyGlyphs: string;
    missingPrintableAscii: string;
    missingFrench: string;
  } | null;
}

/**
 * TrueType/OpenType: naming table (copyright, licence...), units per em, OS/2 embedding flags and
 * character coverage (missing printable ASCII and French characters), read from the cmap table, resolved
 * to glyph identifiers and, when the font has TrueType outlines, checked against empty glyphs.
 */
export function readFontMetadata(buf: Buffer): FontMetadata {
  const numTables = buf.readUInt16BE(4);
  const tables: Record<string, { offset: number; length: number }> = {};
  for (let i = 0; i < numTables; i++) {
    const record = 12 + i * 16;
    tables[buf.toString('latin1', record, record + 4)] = {
      offset: buf.readUInt32BE(record + 8),
      length: buf.readUInt32BE(record + 12),
    };
  }
  const meta: FontMetadata = {
    tables: Object.keys(tables).sort(),
    names: {},
    unitsPerEm: null,
    embedding: null,
    coverage: null,
  };

  const cmap = tables['cmap'];
  if (cmap) {
    const glyphs = readCmapGlyphs(buf, cmap.offset);
    const isEmpty = emptyGlyphTest(buf, tables);
    const renders = (cp: number): boolean => {
      const glyph = glyphs.get(cp);
      return glyph !== undefined && glyph !== 0 && (!isEmpty(glyph) || /\s/u.test(String.fromCodePoint(cp)));
    };
    const printable = [...glyphs.keys()].filter((cp) => cp >= 0x20 && cp !== 0x7f && !(cp >= 0x80 && cp < 0xa0));
    const missingAscii: string[] = [];
    for (let cp = 0x20; cp <= 0x7e; cp++) if (!renders(cp)) missingAscii.push(String.fromCodePoint(cp));
    meta.coverage = {
      mappedCodePoints: [...glyphs.keys()].filter(renders).length,
      characters: printable
        .filter(renders)
        .sort((a, b) => a - b)
        .map((cp) => String.fromCodePoint(cp))
        .join(''),
      emptyGlyphs: printable
        .filter((cp) => !renders(cp) && glyphs.get(cp) !== 0)
        .sort((a, b) => a - b)
        .map((cp) => String.fromCodePoint(cp))
        .join(''),
      missingPrintableAscii: missingAscii.join(''),
      missingFrench: [...FRENCH_CHARACTERS].filter((ch) => !renders(ch.codePointAt(0) ?? -1)).join(''),
    };
  }

  const head = tables['head'];
  if (head) meta.unitsPerEm = buf.readUInt16BE(head.offset + 18);
  const os2 = tables['OS/2'];
  if (os2) {
    const fsType = buf.readUInt16BE(os2.offset + 8);
    meta.embedding = { fsType, meaning: describeFsType(fsType) };
  }
  const name = tables['name'];
  if (name) {
    const base = name.offset;
    const count = buf.readUInt16BE(base + 2);
    const stringOffset = base + buf.readUInt16BE(base + 4);
    for (let i = 0; i < count; i++) {
      const r = base + 6 + i * 12;
      const platformId = buf.readUInt16BE(r);
      const nameId = buf.readUInt16BE(r + 6);
      const length = buf.readUInt16BE(r + 8);
      const start = stringOffset + buf.readUInt16BE(r + 10);
      const key = NAME_IDS[nameId] ?? `name${nameId}`;
      let value: string;
      if (platformId === 3 || platformId === 0) {
        const chars: number[] = [];
        for (let o = start; o + 1 < start + length; o += 2) chars.push(buf.readUInt16BE(o));
        value = String.fromCharCode(...chars);
      } else {
        value = buf.toString('latin1', start, start + length);
      }
      if (!(key in meta.names) || platformId === 3) meta.names[key] = value;
    }
  }
  return meta;
}

/**
 * Code point → glyph identifier, from every format 4 (BMP) and format 12 (full Unicode) cmap subtable.
 * Glyph 0 is .notdef: a code point that maps to it is not supported.
 */
function readCmapGlyphs(buf: Buffer, base: number): Map<number, number> {
  const glyphs = new Map<number, number>();
  const set = (cp: number, glyph: number): void => {
    if (!glyphs.get(cp)) glyphs.set(cp, glyph); // a real glyph from any subtable wins over .notdef
  };
  const subtableCount = buf.readUInt16BE(base + 2);
  for (let i = 0; i < subtableCount; i++) {
    const subtable = base + buf.readUInt32BE(base + 4 + i * 8 + 4);
    const format = buf.readUInt16BE(subtable);
    if (format === 4) {
      const segCount = buf.readUInt16BE(subtable + 6) / 2;
      const endCodes = subtable + 14;
      const startCodes = endCodes + segCount * 2 + 2;
      const idDeltas = startCodes + segCount * 2;
      const idRangeOffsets = idDeltas + segCount * 2;
      for (let s = 0; s < segCount; s++) {
        const start = buf.readUInt16BE(startCodes + s * 2);
        const end = buf.readUInt16BE(endCodes + s * 2);
        const delta = buf.readUInt16BE(idDeltas + s * 2);
        const rangeOffset = buf.readUInt16BE(idRangeOffsets + s * 2);
        for (let cp = start; cp <= end && cp !== 0xffff; cp++) {
          if (rangeOffset === 0) {
            set(cp, (cp + delta) & 0xffff);
          } else {
            const address = idRangeOffsets + s * 2 + rangeOffset + (cp - start) * 2;
            const glyph = address + 2 <= buf.length ? buf.readUInt16BE(address) : 0;
            set(cp, glyph === 0 ? 0 : (glyph + delta) & 0xffff);
          }
        }
      }
    } else if (format === 12) {
      const groups = buf.readUInt32BE(subtable + 12);
      for (let g = 0; g < groups; g++) {
        const start = buf.readUInt32BE(subtable + 16 + g * 12);
        const end = buf.readUInt32BE(subtable + 20 + g * 12);
        const startGlyph = buf.readUInt32BE(subtable + 24 + g * 12);
        for (let cp = start; cp <= end; cp++) set(cp, startGlyph + cp - start);
      }
    }
  }
  return glyphs;
}

/**
 * Whether a glyph has no outline (zero length in the loca table). Fonts without TrueType outlines
 * (CFF) cannot be checked this way: their glyphs are assumed non-empty.
 */
function emptyGlyphTest(
  buf: Buffer,
  tables: Record<string, { offset: number; length: number }>,
): (glyph: number) => boolean {
  const head = tables['head'];
  const maxp = tables['maxp'];
  const loca = tables['loca'];
  if (!head || !maxp || !loca || !tables['glyf']) return () => false;
  const longOffsets = buf.readInt16BE(head.offset + 50) === 1;
  const numGlyphs = buf.readUInt16BE(maxp.offset + 4);
  const offsetOf = (glyph: number): number =>
    longOffsets ? buf.readUInt32BE(loca.offset + glyph * 4) : buf.readUInt16BE(loca.offset + glyph * 2) * 2;
  return (glyph) => glyph >= numGlyphs || offsetOf(glyph + 1) === offsetOf(glyph);
}

function describeFsType(fsType: number): string {
  if (fsType === 0) return 'installable (no embedding restriction declared)';
  const flags: string[] = [];
  if (fsType & 0x0002) flags.push('restricted license embedding');
  if (fsType & 0x0004) flags.push('preview & print embedding');
  if (fsType & 0x0008) flags.push('editable embedding');
  if (fsType & 0x0100) flags.push('no subsetting');
  if (fsType & 0x0200) flags.push('bitmap embedding only');
  return flags.join(', ') || `fsType=${fsType}`;
}
