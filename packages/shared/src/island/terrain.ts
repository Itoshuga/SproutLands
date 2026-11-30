// Island terrain: global tile coordinates, modules of 10 × 10 tiles, and layers stored as compact bitsets.
// A module's layer is 100 bits (row-major, bit i = tile (i % 10, ⌊i / 10⌋)), i.e. 13 bytes, written in
// base64url: 18 characters. Everything outside the modules is water.

export const TILE = 16;
export const MODULE_SIZE = 10;
/** Extension radius of hypothesis H-09: modules stay within |mx|, |my| ≤ 3 (7 × 7 modules). */
export const MAX_MODULE_RADIUS = 3;

/** Bottom to top. Each layer lies inside the one below it (ground ⊇ grass ⊇ darkGrass). */
export const TERRAIN_LAYERS = ['ground', 'grass', 'darkGrass'] as const;
export type TerrainLayer = (typeof TERRAIN_LAYERS)[number];

const CELLS = MODULE_SIZE * MODULE_SIZE;
const BYTES = Math.ceil(CELLS / 8);
const ENCODED = /^[A-Za-z0-9_-]{18}$/;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Encodes the 100 cells of a module layer (row-major). */
export function encodeLayer(cells: readonly boolean[]): string {
  if (cells.length !== CELLS) throw new Error(`a module layer has ${CELLS} cells, got ${cells.length}`);
  const bytes = new Uint8Array(BYTES);
  cells.forEach((on, i) => {
    if (on) bytes[i >> 3] = (bytes[i >> 3] ?? 0) | (1 << (i & 7));
  });
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      out += ALPHABET[(value >> bits) & 63];
    }
  }
  if (bits > 0) out += ALPHABET[(value << (6 - bits)) & 63];
  return out;
}

/** Decodes a module layer; throws on anything but a canonical 18-character encoding. */
export function decodeLayer(text: string): boolean[] {
  if (!ENCODED.test(text)) throw new Error(`invalid layer encoding "${text}"`);
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of text) {
    value = ((value << 6) | ALPHABET.indexOf(ch)) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  const cells = Array.from({ length: CELLS }, (_, i) => (((bytes[i >> 3] ?? 0) >> (i & 7)) & 1) === 1);
  if (encodeLayer(cells) !== text) throw new Error(`non-canonical layer encoding "${text}"`);
  return cells;
}

export const moduleKey = (mx: number, my: number): string => `${mx},${my}`;

export function parseModuleKey(key: string): { mx: number; my: number } | null {
  const match = /^(-?\d+),(-?\d+)$/.exec(key);
  return match ? { mx: Number(match[1]), my: Number(match[2]) } : null;
}

/** Decoded terrain of a whole island, for lookups by global tile. */
export class IslandTerrain {
  readonly #cells = new Map<string, number>(); // tile key -> bit per layer

  constructor(modules: Readonly<Record<string, { readonly terrain: Readonly<Record<TerrainLayer, string>> }>>) {
    for (const [key, module] of Object.entries(modules)) {
      const origin = parseModuleKey(key);
      if (!origin) throw new Error(`invalid module key "${key}"`);
      TERRAIN_LAYERS.forEach((layer, bit) => {
        decodeLayer(module.terrain[layer]).forEach((on, i) => {
          if (!on) return;
          const tile = `${origin.mx * MODULE_SIZE + (i % MODULE_SIZE)},${origin.my * MODULE_SIZE + Math.floor(i / MODULE_SIZE)}`;
          this.#cells.set(tile, (this.#cells.get(tile) ?? 0) | (1 << bit));
        });
      });
    }
  }

  has(layer: TerrainLayer, x: number, y: number): boolean {
    return (((this.#cells.get(`${x},${y}`) ?? 0) >> TERRAIN_LAYERS.indexOf(layer)) & 1) === 1;
  }

  isLand(x: number, y: number): boolean {
    return this.has('ground', x, y);
  }

  /** Every tile that holds at least one layer. */
  *tiles(): Generator<{ x: number; y: number }> {
    for (const key of this.#cells.keys()) {
      const [x = 0, y = 0] = key.split(',').map(Number);
      yield { x, y };
    }
  }

  /** Every land tile. */
  *landTiles(): Generator<{ x: number; y: number }> {
    for (const [key, bits] of this.#cells) {
      if ((bits & 1) === 0) continue;
      const [x = 0, y = 0] = key.split(',').map(Number);
      yield { x, y };
    }
  }
}
