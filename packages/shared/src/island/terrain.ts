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

type ModuleTerrain = Readonly<Record<TerrainLayer, string>>;

/** The bit of each layer in a tile's byte. */
const LAYER_BIT: Readonly<Record<TerrainLayer, number>> = Object.fromEntries(
  TERRAIN_LAYERS.map((layer, bit) => [layer, 1 << bit]),
) as Record<TerrainLayer, number>;

/** A module's number, for lookups without building text (modules lie well within ±32767). */
const slotOf = (mx: number, my: number): number => mx * 0x10000 + my;

interface DecodedModule {
  readonly mx: number;
  readonly my: number;
  readonly source: ModuleTerrain;
  /** One byte per tile, row by row: a bit per layer. */
  readonly cells: Uint8Array;
}

/**
 * Decoded terrain of a whole island, for lookups by global tile: per module, a byte per tile (a bit per
 * layer), found by the module's number. Lookups are what the autotiles, the foam, the collisions and the
 * checks do by the hundred thousand on the largest island: they build no text (lot 4.3). Built again after
 * a change (an extension), it reuses the modules of the previous terrain whose layers are the same.
 */
export class IslandTerrain {
  readonly #modules = new Map<number, DecodedModule>();

  constructor(modules: Readonly<Record<string, { readonly terrain: ModuleTerrain }>>, previous?: IslandTerrain) {
    for (const [key, module] of Object.entries(modules)) {
      const origin = parseModuleKey(key);
      if (!origin) throw new Error(`invalid module key "${key}"`);
      const { mx, my } = origin;
      if (Math.abs(mx) > 0x7fff || Math.abs(my) > 0x7fff) throw new Error(`module ${key} out of range`);
      const slot = slotOf(mx, my);
      const known = previous ? previous.#modules.get(slot) : undefined;
      if (known && TERRAIN_LAYERS.every((layer) => known.source[layer] === module.terrain[layer])) {
        this.#modules.set(slot, known); // never written after construction: shared safely
        continue;
      }
      const cells = new Uint8Array(MODULE_SIZE * MODULE_SIZE);
      for (const layer of TERRAIN_LAYERS) {
        const bit = LAYER_BIT[layer];
        decodeLayer(module.terrain[layer]).forEach((on, i) => {
          if (on) cells[i] = (cells[i] ?? 0) | bit;
        });
      }
      this.#modules.set(slot, { mx, my, source: module.terrain, cells });
    }
  }

  has(layer: TerrainLayer, x: number, y: number): boolean {
    const mx = Math.floor(x / MODULE_SIZE);
    const my = Math.floor(y / MODULE_SIZE);
    const module = this.#modules.get(slotOf(mx, my));
    if (!module) return false;
    return (
      ((module.cells[(y - my * MODULE_SIZE) * MODULE_SIZE + (x - mx * MODULE_SIZE)] ?? 0) & LAYER_BIT[layer]) !== 0
    );
  }

  isLand(x: number, y: number): boolean {
    return this.has('ground', x, y);
  }

  /** Every tile that holds at least one layer (of the modules listed, "mx,my", when given). */
  *tiles(modules?: ReadonlySet<string>): Generator<{ x: number; y: number }> {
    yield* this.#where(0xff, modules);
  }

  /** Every land tile (of the modules listed, when given). */
  *landTiles(modules?: ReadonlySet<string>): Generator<{ x: number; y: number }> {
    yield* this.#where(LAYER_BIT.ground, modules);
  }

  *#where(bits: number, only?: ReadonlySet<string>): Generator<{ x: number; y: number }> {
    const chosen = only
      ? [...only].flatMap((key) => {
          const at = parseModuleKey(key);
          const module = at ? this.#modules.get(slotOf(at.mx, at.my)) : undefined;
          return module ? [module] : [];
        })
      : this.#modules.values();
    for (const { mx, my, cells } of chosen) {
      for (let i = 0; i < cells.length; i++) {
        if (((cells[i] ?? 0) & bits) === 0) continue;
        yield { x: mx * MODULE_SIZE + (i % MODULE_SIZE), y: my * MODULE_SIZE + Math.floor(i / MODULE_SIZE) };
      }
    }
  }
}
