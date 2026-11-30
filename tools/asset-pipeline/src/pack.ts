// Deterministic shelf packing for texture atlases.

export interface PackItem {
  readonly key: string;
  readonly width: number;
  readonly height: number;
}

export interface PackResult {
  readonly width: number;
  readonly height: number;
  /** Top-left corner of each item's pixels (the extrusion border surrounds it). */
  readonly positions: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
}

const nextPowerOfTwo = (n: number): number => 2 ** Math.ceil(Math.log2(Math.max(1, n)));

/**
 * Places items on horizontal shelves, tallest first, ties broken by width then key, so the same
 * input always yields the same layout. Each item reserves `border` extra pixels on every side.
 * The atlas is the smallest square-ish power-of-two size (up to `maxSize`) that fits everything.
 */
export function packShelves(items: readonly PackItem[], border: number, maxSize: number): PackResult {
  const sorted = [...items].sort(
    (a, b) => b.height - a.height || b.width - a.width || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  const widest = Math.max(0, ...sorted.map((i) => i.width + 2 * border));
  if (widest > maxSize) throw new Error(`An item is wider (${widest}px) than the maximum atlas size (${maxSize}px)`);

  for (let width = nextPowerOfTwo(Math.max(widest, 64)); width <= maxSize; width *= 2) {
    const positions = new Map<string, { x: number; y: number }>();
    let shelfX = 0;
    let shelfY = 0;
    let shelfHeight = 0;
    for (const item of sorted) {
      const w = item.width + 2 * border;
      const h = item.height + 2 * border;
      if (shelfX + w > width) {
        shelfY += shelfHeight;
        shelfX = 0;
        shelfHeight = 0;
      }
      positions.set(item.key, { x: shelfX + border, y: shelfY + border });
      shelfX += w;
      shelfHeight = Math.max(shelfHeight, h);
    }
    const usedHeight = shelfY + shelfHeight;
    // Prefer a near-square atlas; accept a taller one only at the maximum width.
    if (usedHeight <= width || width * 2 > maxSize) {
      const height = nextPowerOfTwo(usedHeight);
      if (height > maxSize) break;
      return { width, height, positions };
    }
  }
  throw new Error(`Sprites do not fit in a ${maxSize}x${maxSize} atlas: split the manifest into several atlases`);
}
