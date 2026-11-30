// Reads the metadata of an Aseprite (.aseprite/.ase) file without decoding cel pixels:
// canvas size, colour mode, grid, per-frame durations, layers (with the union of their cel
// rectangles, which locates animations laid out on one canvas), animation tags and slices.
// Format reference: https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md

const FILE_MAGIC = 0xa5e0;
const FRAME_MAGIC = 0xf1fa;
const CHUNK_LAYER = 0x2004;
const CHUNK_CEL = 0x2005;
const CHUNK_TAGS = 0x2018;
const CHUNK_SLICE = 0x2022;
const CEL_RAW_IMAGE = 0;
const CEL_COMPRESSED_IMAGE = 2;
const LOOP_DIRECTIONS = ['forward', 'reverse', 'ping-pong', 'ping-pong-reverse'] as const;
const LAYER_TYPES = ['image', 'group', 'tilemap'] as const;

export interface CelBounds {
  x: number;
  y: number;
  right: number;
  bottom: number;
}

export interface AsepriteLayer {
  name: string;
  type: string;
  childLevel: number;
  visible: boolean;
  opacity: number;
  celBounds: CelBounds | null;
}

export interface AsepriteTag {
  name: string;
  from: number;
  to: number;
  direction: string;
  repeat: number;
  frameCount: number;
  totalMs: number;
  uniformFrameMs: number | null;
}

export interface AsepriteMetadata {
  width: number;
  height: number;
  colorDepth: number;
  frameCount: number;
  pixelRatio: [number, number];
  grid: { x: number; y: number; width: number; height: number };
  frameDurationsMs: number[];
  layers: AsepriteLayer[];
  tags: AsepriteTag[];
  slices: string[];
}

export function readAsepriteMetadata(buf: Buffer): AsepriteMetadata {
  if (buf.length < 128 || buf.readUInt16LE(4) !== FILE_MAGIC) {
    throw new Error('Not an Aseprite file (bad magic number)');
  }
  const frameCount = buf.readUInt16LE(6);
  const meta: AsepriteMetadata = {
    width: buf.readUInt16LE(8),
    height: buf.readUInt16LE(10),
    colorDepth: buf.readUInt16LE(12),
    frameCount,
    pixelRatio: [buf.readUInt8(34) || 1, buf.readUInt8(35) || 1],
    grid: { x: buf.readInt16LE(36), y: buf.readInt16LE(38), width: buf.readUInt16LE(40), height: buf.readUInt16LE(42) },
    frameDurationsMs: [],
    layers: [],
    tags: [],
    slices: [],
  };
  const rawTags: Omit<AsepriteTag, 'frameCount' | 'totalMs' | 'uniformFrameMs'>[] = [];

  let offset = 128;
  for (let frame = 0; frame < frameCount && offset + 16 <= buf.length; frame++) {
    const frameBytes = buf.readUInt32LE(offset);
    if (buf.readUInt16LE(offset + 4) !== FRAME_MAGIC) throw new Error(`Bad frame magic in frame ${frame}`);
    const oldChunkCount = buf.readUInt16LE(offset + 6);
    meta.frameDurationsMs.push(buf.readUInt16LE(offset + 8));
    const newChunkCount = buf.readUInt32LE(offset + 12);
    const chunkCount = newChunkCount === 0 ? oldChunkCount : newChunkCount;

    let chunkOffset = offset + 16;
    for (let c = 0; c < chunkCount && chunkOffset + 6 <= offset + frameBytes; c++) {
      const chunkSize = buf.readUInt32LE(chunkOffset);
      const chunkType = buf.readUInt16LE(chunkOffset + 4);
      const body = chunkOffset + 6;
      if (chunkType === CHUNK_LAYER) meta.layers.push(readLayer(buf, body));
      else if (chunkType === CHUNK_CEL) extendCelBounds(meta.layers, buf, body);
      else if (chunkType === CHUNK_TAGS) rawTags.push(...readTags(buf, body));
      else if (chunkType === CHUNK_SLICE) meta.slices.push(readString(buf, body + 12).value);
      if (chunkSize < 6) break;
      chunkOffset += chunkSize;
    }
    offset += frameBytes;
  }

  meta.tags = rawTags.map((tag) => {
    const durations = meta.frameDurationsMs.slice(tag.from, tag.to + 1);
    const first = durations[0] ?? null;
    return {
      ...tag,
      frameCount: tag.to - tag.from + 1,
      totalMs: durations.reduce((sum, d) => sum + d, 0),
      uniformFrameMs: durations.every((d) => d === first) ? first : null,
    };
  });
  return meta;
}

function readString(buf: Buffer, offset: number): { value: string; next: number } {
  const length = buf.readUInt16LE(offset);
  return { value: buf.toString('utf8', offset + 2, offset + 2 + length), next: offset + 2 + length };
}

function readLayer(buf: Buffer, offset: number): AsepriteLayer {
  const flags = buf.readUInt16LE(offset);
  const type = buf.readUInt16LE(offset + 2);
  return {
    name: readString(buf, offset + 16).value,
    type: LAYER_TYPES[type] ?? `unknown(${type})`,
    childLevel: buf.readUInt16LE(offset + 4),
    visible: (flags & 1) === 1,
    opacity: buf.readUInt8(offset + 12),
    celBounds: null,
  };
}

// Grows the layer's bounding rectangle with this cel. Linked cels reuse another frame's cel and
// tilemap cels are measured in tiles, so neither changes the pixel bounds.
function extendCelBounds(layers: AsepriteLayer[], buf: Buffer, offset: number): void {
  const layer = layers[buf.readUInt16LE(offset)];
  const celType = buf.readUInt16LE(offset + 7);
  if (!layer || (celType !== CEL_RAW_IMAGE && celType !== CEL_COMPRESSED_IMAGE)) return;
  const x = buf.readInt16LE(offset + 2);
  const y = buf.readInt16LE(offset + 4);
  const right = x + buf.readUInt16LE(offset + 16);
  const bottom = y + buf.readUInt16LE(offset + 18);
  const b = layer.celBounds;
  layer.celBounds = b
    ? { x: Math.min(b.x, x), y: Math.min(b.y, y), right: Math.max(b.right, right), bottom: Math.max(b.bottom, bottom) }
    : { x, y, right, bottom };
}

function readTags(buf: Buffer, offset: number): Omit<AsepriteTag, 'frameCount' | 'totalMs' | 'uniformFrameMs'>[] {
  const count = buf.readUInt16LE(offset);
  let cursor = offset + 10;
  const tags = [];
  for (let i = 0; i < count; i++) {
    const from = buf.readUInt16LE(cursor);
    const to = buf.readUInt16LE(cursor + 2);
    const direction = buf.readUInt8(cursor + 4);
    const repeat = buf.readUInt16LE(cursor + 5);
    const { value: name, next } = readString(buf, cursor + 17);
    tags.push({ name, from, to, direction: LOOP_DIRECTIONS[direction] ?? `unknown(${direction})`, repeat });
    cursor = next;
  }
  return tags;
}
