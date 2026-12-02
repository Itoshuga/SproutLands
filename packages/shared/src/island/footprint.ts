// Which tiles a placed thing takes. Most take their whole footprint: a rectangle growing up and to the right
// from its anchor, the bottom-left tile. A house (lot 4.6) is walls round an interior, in place on the
// island: its footprint is the back wall (top row), the interior rows and the front wall (bottom row, the
// anchor's), with the door in the front wall. Only its walls and its door take their tiles: the interior is
// free for characters and furniture, except the tile inside the door, kept free of anything standing so that
// the house can always be entered. Its side walls are thin: drawn over the edge of the tiles beside the
// house, they stop characters by a box (movement.ts) rather than a whole tile.

export interface TilePoint {
  readonly x: number;
  readonly y: number;
}

/** A house's own rules (lot 4.6). */
export interface HouseRule {
  /** The door's column in the front wall, counted from the left. */
  readonly door: number;
  /** How far the side walls reach over the tiles beside the house, in source pixels. */
  readonly sideWall: number;
}

/** What validation needs to know about a definition (from @cozy/content). */
export interface PlacementRule {
  readonly footprint: { readonly width: number; readonly height: number };
  readonly blocking: boolean;
  /** Where it may stand: any land, grass only, or open water near the island. */
  readonly on: 'ground' | 'grass' | 'water';
  /** Slots it stores (a chest, lot 3.6). */
  readonly storage?: number;
  /**
   * Laid flat on the floor (a path, a rug, lot 4.5): something standing may be placed over it, and it under
   * something standing. Absent: it stands, alone on its tiles among standing things.
   */
  readonly layer?: 'floor';
  /** A house: walls round an interior (lot 4.6). */
  readonly house?: HouseRule;
}
export type PlacementCatalog = (def: string) => PlacementRule | undefined;

/** A rectangle of tiles: its top-left tile and its size. */
export interface TileRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export const inRect = (rect: TileRect, x: number, y: number): boolean =>
  x >= rect.left && x < rect.left + rect.width && y >= rect.top && y < rect.top + rect.height;

export function footprintTiles(thing: TilePoint, rule: PlacementRule): TilePoint[] {
  const tiles: TilePoint[] = [];
  for (let dy = 0; dy < rule.footprint.height; dy++)
    for (let dx = 0; dx < rule.footprint.width; dx++) tiles.push({ x: thing.x + dx, y: thing.y - dy });
  return tiles;
}

/** The whole footprint, as a rectangle. */
export function footprintRect(thing: TilePoint, rule: PlacementRule): TileRect {
  const { width, height } = rule.footprint;
  return { left: thing.x, top: thing.y - height + 1, width, height };
}

/** A house's interior: the rows between its back and front walls, wall to wall. */
export function houseInterior(thing: TilePoint, rule: PlacementRule): TileRect | undefined {
  if (!rule.house) return undefined;
  const { width, height } = rule.footprint;
  return { left: thing.x, top: thing.y - height + 2, width, height: height - 2 };
}

/** A house's door, in its front wall. */
export function houseDoor(thing: TilePoint, rule: PlacementRule): TilePoint | undefined {
  return rule.house ? { x: thing.x + rule.house.door, y: thing.y } : undefined;
}

/** The tile inside a house's door: nothing standing is placed there. */
export function houseEntrance(thing: TilePoint, rule: PlacementRule): TilePoint | undefined {
  return rule.house ? { x: thing.x + rule.house.door, y: thing.y - 1 } : undefined;
}

/** The tile in front of a house's door, outside: the door opens onto it, so nothing standing goes there. */
export function houseDoorstep(thing: TilePoint, rule: PlacementRule): TilePoint | undefined {
  return rule.house ? { x: thing.x + rule.house.door, y: thing.y + 1 } : undefined;
}

/** The tiles a thing is made of: its footprint, except a house's interior (its walls and its door). */
export function structureTiles(thing: TilePoint, rule: PlacementRule): TilePoint[] {
  const interior = houseInterior(thing, rule);
  const tiles = footprintTiles(thing, rule);
  return interior ? tiles.filter((t) => !inRect(interior, t.x, t.y)) : tiles;
}

/** The tiles that stop a character: a blocking thing's structure, except a house's door. */
export function blockingTiles(thing: TilePoint, rule: PlacementRule): TilePoint[] {
  if (!rule.blocking) return [];
  const door = houseDoor(thing, rule);
  return structureTiles(thing, rule).filter((t) => !(door && t.x === door.x && t.y === door.y));
}

/** The tiles beside a house's side walls, along its depth: the walls reach over their edge. */
export function besideHouse(thing: TilePoint, rule: PlacementRule): TilePoint[] {
  if (!rule.house) return [];
  const { width, height } = rule.footprint;
  const tiles: TilePoint[] = [];
  for (let dy = 0; dy < height; dy++)
    tiles.push({ x: thing.x - 1, y: thing.y - dy }, { x: thing.x + width, y: thing.y - dy });
  return tiles;
}
