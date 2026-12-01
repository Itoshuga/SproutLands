// Which tile of the tilled sheet a tilled tile shows (lot 3.4): pure, so that it can be tested without a
// renderer. The pack's older generation has the tilled soil, in its "wide" sheet (Tilled_Dirt_Wide.png, 11
// x 7 tiles of 16 px): a grid-aligned 3 x 3 block, strips, a single plot and inner corners, assembled by
// the four neighbours of each tile (its own blob layout is offset by half a tile, so it is not used).

/**
 * Tile of Tilled_Dirt_Wide.png for each set of tilled neighbours (bits: north 1, east 2, south 4, west 8),
 * measured on the sheet (2026-12-01): a lone plot, the ends and middles of the strips, the corners and
 * edges of the block, and its centre.
 */
export const BY_NEIGHBOURS: Readonly<Record<number, number>> = {
  0: 36,
  1: 25,
  4: 3,
  5: 14,
  2: 33,
  8: 35,
  10: 34,
  6: 0,
  12: 2,
  3: 22,
  9: 24,
  14: 1,
  11: 23,
  7: 11,
  13: 13,
  15: 12,
};
/** Inner corners: tilled on all four sides, but not on one diagonal. */
export const NOTCHES = { se: 16, sw: 17, ne: 27, nw: 28 } as const;
/** Plain centres, now and then one with a few clods, placed by position (stable, not random per frame). */
export const CENTRES = [12, 12, 12, 56, 12, 57, 12, 67] as const;
/** Small clods of the same sheet, laid on the plain tiles so that a field reads as tilled earth. */
export const CLODS = [44, 45, 46] as const;

/** The atlas frame of a tile of the sheet. */
export const tilledFrame = (index: number): string => `terrain.tilled#${index}`;

/** The frame of a tilled tile, from which of its neighbours are tilled too. */
export function soilFrame(isTilled: (x: number, y: number) => boolean, x: number, y: number): string {
  const n = isTilled(x, y - 1);
  const e = isTilled(x + 1, y);
  const s = isTilled(x, y + 1);
  const w = isTilled(x - 1, y);
  const mask = (n ? 1 : 0) | (e ? 2 : 0) | (s ? 4 : 0) | (w ? 8 : 0);
  if (mask === 15) {
    const missing = (
      [
        ['se', 1, 1],
        ['sw', -1, 1],
        ['ne', 1, -1],
        ['nw', -1, -1],
      ] as const
    ).filter(([, dx, dy]) => !isTilled(x + dx, y + dy));
    const only = missing.length === 1 ? missing[0] : undefined;
    if (only) return tilledFrame(NOTCHES[only[0]]);
    return tilledFrame(CENTRES[Math.abs(x * 7 + y * 13) % CENTRES.length] ?? 12);
  }
  return tilledFrame(BY_NEIGHBOURS[mask] ?? 36);
}

/** The clods laid on a tilled tile, if its own tile has none (the centres with clods keep theirs). */
export function soilClods(frame: string, x: number, y: number): string | undefined {
  if (CENTRES.some((c) => c !== 12 && tilledFrame(c) === frame)) return undefined;
  return tilledFrame(CLODS[Math.abs(x * 7 + y * 3) % CLODS.length] ?? 44);
}
