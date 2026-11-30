// Reads the metadata of an Aseprite (.aseprite/.ase) file without decoding cel pixels:
// canvas size, colour mode, grid, per-frame durations, layers (with the union of their cel
// rectangles, which locates animations laid out on one canvas), animation tags and slices.
// Format reference: https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md

const FILE_MAGIC = 0xa5e0;
const FRAME_MAGIC = 0xf1fa;
const CHUNK_LAYER = 0x2004;
const CHUNK_CEL = 0x2005;
const CEL_RAW_IMAGE = 0;
const CEL_COMPRESSED_IMAGE = 2;
const CHUNK_TAGS = 0x2018;
const CHUNK_SLICE = 0x2022;
const LOOP_DIRECTIONS = ['forward', 'reverse', 'ping-pong', 'ping-pong-reverse'];
const LAYER_TYPES = ['image', 'group', 'tilemap'];

/** @param {Buffer} buf */
export function readAsepriteMetadata(buf) {
  if (buf.length < 128 || buf.readUInt16LE(4) !== FILE_MAGIC) {
    throw new Error('Not an Aseprite file (bad magic number)');
  }
  const frameCount = buf.readUInt16LE(6);
  const meta = {
    width: buf.readUInt16LE(8),
    height: buf.readUInt16LE(10),
    colorDepth: buf.readUInt16LE(12),
    frameCount,
    pixelRatio: [buf[34] || 1, buf[35] || 1],
    grid: { x: buf.readInt16LE(36), y: buf.readInt16LE(38), width: buf.readUInt16LE(40), height: buf.readUInt16LE(42) },
    frameDurationsMs: [],
    layers: [],
    tags: [],
    slices: [],
  };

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
      else if (chunkType === CHUNK_TAGS) meta.tags.push(...readTags(buf, body));
      else if (chunkType === CHUNK_SLICE) meta.slices.push(readString(buf, body + 12).value);
      if (chunkSize < 6) break;
      chunkOffset += chunkSize;
    }
    offset += frameBytes;
  }

  for (const tag of meta.tags) {
    const durations = meta.frameDurationsMs.slice(tag.from, tag.to + 1);
    tag.frameCount = tag.to - tag.from + 1;
    tag.totalMs = durations.reduce((sum, d) => sum + d, 0);
    tag.uniformFrameMs = durations.every((d) => d === durations[0]) ? durations[0] : null;
  }
  return meta;
}

function readString(buf, offset) {
  const length = buf.readUInt16LE(offset);
  return { value: buf.toString('utf8', offset + 2, offset + 2 + length), next: offset + 2 + length };
}

function readLayer(buf, offset) {
  const flags = buf.readUInt16LE(offset);
  const type = buf.readUInt16LE(offset + 2);
  return {
    name: readString(buf, offset + 16).value,
    type: LAYER_TYPES[type] ?? `unknown(${type})`,
    childLevel: buf.readUInt16LE(offset + 4),
    visible: (flags & 1) === 1,
    opacity: buf[offset + 12],
    celBounds: null,
  };
}

// Grows the layer's bounding rectangle with this cel. Linked cels reuse another frame's cel and
// tilemap cels are measured in tiles, so neither changes the pixel bounds.
function extendCelBounds(layers, buf, offset) {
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

function readTags(buf, offset) {
  const count = buf.readUInt16LE(offset);
  let cursor = offset + 10;
  const tags = [];
  for (let i = 0; i < count; i++) {
    const from = buf.readUInt16LE(cursor);
    const to = buf.readUInt16LE(cursor + 2);
    const direction = buf[cursor + 4];
    const repeat = buf.readUInt16LE(cursor + 5);
    const { value: name, next } = readString(buf, cursor + 17);
    tags.push({ name, from, to, direction: LOOP_DIRECTIONS[direction] ?? `unknown(${direction})`, repeat });
    cursor = next;
  }
  return tags;
}
