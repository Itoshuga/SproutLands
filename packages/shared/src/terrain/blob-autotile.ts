// "Blob" autotiling with 47 tiles: a cell picks its tile from which of its 8 neighbours belong to
// the same terrain layer. A diagonal neighbour only matters when both orthogonal neighbours that
// touch it are filled, which reduces the 256 combinations to 47 visually distinct tiles.

/** Neighbour bits. North is -y (screen up). */
export const NEIGHBOUR = {
  north: 1,
  northEast: 2,
  east: 4,
  southEast: 8,
  south: 16,
  southWest: 32,
  west: 64,
  northWest: 128,
} as const;

const N = NEIGHBOUR.north;
const E = NEIGHBOUR.east;
const S = NEIGHBOUR.south;
const W = NEIGHBOUR.west;

/** Offsets of each neighbour bit, in bit order. */
export const NEIGHBOUR_OFFSETS: readonly (readonly [bit: number, dx: number, dy: number])[] = [
  [NEIGHBOUR.north, 0, -1],
  [NEIGHBOUR.northEast, 1, -1],
  [NEIGHBOUR.east, 1, 0],
  [NEIGHBOUR.southEast, 1, 1],
  [NEIGHBOUR.south, 0, 1],
  [NEIGHBOUR.southWest, -1, 1],
  [NEIGHBOUR.west, -1, 0],
  [NEIGHBOUR.northWest, -1, -1],
];

/** Drops every corner bit whose two adjacent edge bits are not both set. */
export function reduceBlobMask(mask: number): number {
  let reduced = mask & (N | E | S | W);
  if ((mask & NEIGHBOUR.northEast) !== 0 && (mask & (N | E)) === (N | E)) reduced |= NEIGHBOUR.northEast;
  if ((mask & NEIGHBOUR.southEast) !== 0 && (mask & (S | E)) === (S | E)) reduced |= NEIGHBOUR.southEast;
  if ((mask & NEIGHBOUR.southWest) !== 0 && (mask & (S | W)) === (S | W)) reduced |= NEIGHBOUR.southWest;
  if ((mask & NEIGHBOUR.northWest) !== 0 && (mask & (N | W)) === (N | W)) reduced |= NEIGHBOUR.northWest;
  return reduced;
}

/** The 47 canonical masks, ascending. */
export const BLOB_MASKS: readonly number[] = [
  ...new Set(Array.from({ length: 256 }, (_, mask) => reduceBlobMask(mask))),
].sort((a, b) => a - b);

/** Reduced neighbour mask of the cell (x, y) for a layer described by `isFilled`. */
export function blobMaskAt(isFilled: (x: number, y: number) => boolean, x: number, y: number): number {
  let mask = 0;
  for (const [bit, dx, dy] of NEIGHBOUR_OFFSETS) if (isFilled(x + dx, y + dy)) mask |= bit;
  return reduceBlobMask(mask);
}
