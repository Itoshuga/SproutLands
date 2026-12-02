// Character movement (lot 2.5), shared by the client (prediction) and the server (authority): the same
// pure function, so a prediction replayed from the server's position lands exactly where the server does.
// Integer arithmetic in sixteenths of a source pixel: exact on every JavaScript engine, no drift of the
// speed, and a character stops in contact with an obstacle instead of a fraction of a pixel short of it.
import { FACING_STEP, type IslandDocument, isPresent, type PlacementCatalog } from './island/document.ts';
import { blockingTiles, footprintTiles, type PlacementRule, type TilePoint } from './island/footprint.ts';
import { IslandTerrain, TILE } from './island/terrain.ts';

/** Positions are integers in sixteenths of a source pixel (exact in the state, the network and replays). */
export const SUBPIXELS = 16;
const TILE_SUB = TILE * SUBPIXELS;

/** Balance values, tuned by playtests. Speeds in source pixels per second, multiples of 0.32 px/s. */
export const MOVEMENT = {
  /** Fixed simulation step: at most one input per step, 20 per second. */
  stepMs: 50,
  walkSpeed: 55,
  runSpeed: 85,
  /** Inputs the server accepts in a burst beyond the steady rate (network jitter, a stalled tab). */
  burstSteps: 10,
  /** Feet box of a character around its position (x centre, y bottom), in source pixels. */
  feet: { halfWidth: 4, height: 3 },
} as const;

export type Direction = 'down' | 'up' | 'right' | 'left';
export const DIRECTIONS: readonly Direction[] = ['down', 'up', 'right', 'left'];

export type Motion = 'idle' | 'walk' | 'run';
export const MOTIONS: readonly Motion[] = ['idle', 'walk', 'run'];

export interface MoveInput {
  readonly dx: -1 | 0 | 1;
  readonly dy: -1 | 0 | 1;
  readonly run: boolean;
}

/** A character's position (feet, in sixteenths of a source pixel) and the way it faces. */
export interface Body {
  readonly x: number;
  readonly y: number;
  readonly facing: Direction;
}

/** A box in sixteenths of a source pixel, the unit of positions: right and bottom excluded. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * What stops a character: tiles (water except the pier, blocking resources and objects), and boxes finer
 * than a tile (a house's thin side walls, lot 4.6).
 */
export interface CollisionMap {
  isBlocked(tx: number, ty: number): boolean;
  readonly boxes?: readonly Box[];
}

/** A house's side walls: over the edge of the tiles beside it, along its whole depth. */
export function houseWallBoxes(thing: TilePoint, rule: PlacementRule): Box[] {
  if (!rule.house) return [];
  const wall = rule.house.sideWall * SUBPIXELS;
  const top = (thing.y - rule.footprint.height + 1) * TILE_SUB;
  const bottom = (thing.y + 1) * TILE_SUB;
  const left = thing.x * TILE_SUB;
  const right = (thing.x + rule.footprint.width) * TILE_SUB;
  return [
    { left: left - wall, top, right: left, bottom },
    { left: right, top, right: right + wall, bottom },
  ];
}

/**
 * `blocksWhileGone` says which resources still block while they grow back (a felled tree's stump):
 * use `collisionsOf` (rules/use.ts) to take it from the content.
 */
export function createCollisionMap(
  island: IslandDocument,
  catalog: PlacementCatalog,
  blocksWhileGone: (def: string) => boolean = () => false,
): CollisionMap {
  const terrain = new IslandTerrain(island.modules);
  const blocked = new Set<string>();
  for (const thing of island.resources) {
    const rule = catalog(thing.def);
    // A resource waiting to grow back is not there: it blocks nothing until it reappears.
    const blocks = rule?.blocking === true && (isPresent(thing) || blocksWhileGone(thing.def));
    if (rule && blocks) for (const t of footprintTiles(thing, rule)) blocked.add(`${t.x},${t.y}`);
  }
  const boxes: Box[] = [];
  for (const thing of island.objects) {
    const rule = catalog(thing.def);
    if (!rule) continue;
    for (const t of blockingTiles(thing, rule)) blocked.add(`${t.x},${t.y}`);
    boxes.push(...houseWallBoxes(thing, rule));
  }
  // The pier is walkable: two tiles over the water beyond the dock tile (the boat beyond it is not).
  const pier = new Set<string>();
  const [fx, fy] = FACING_STEP[island.dock.facing];
  for (let i = 1; i <= 2; i++) pier.add(`${island.dock.x + fx * i},${island.dock.y + fy * i}`);
  return {
    isBlocked(tx, ty) {
      const key = `${tx},${ty}`;
      return blocked.has(key) || (!terrain.isLand(tx, ty) && !pier.has(key));
    },
    boxes,
  };
}

const FEET_HALF = MOVEMENT.feet.halfWidth * SUBPIXELS;
const FEET_HEIGHT = MOVEMENT.feet.height * SUBPIXELS;

/** Whether the feet box at (x, y), in sixteenths, overlaps a blocked tile or a box. */
export function collides(map: CollisionMap, x: number, y: number): boolean {
  const left = Math.floor((x - FEET_HALF) / TILE_SUB);
  const right = Math.floor((x + FEET_HALF - 1) / TILE_SUB);
  const top = Math.floor((y - FEET_HEIGHT) / TILE_SUB);
  const bottom = Math.floor((y - 1) / TILE_SUB);
  for (let ty = top; ty <= bottom; ty++) for (let tx = left; tx <= right; tx++) if (map.isBlocked(tx, ty)) return true;
  for (const box of map.boxes ?? []) {
    if (x - FEET_HALF < box.right && x + FEET_HALF > box.left && y - FEET_HEIGHT < box.bottom && y > box.top)
      return true;
  }
  return false;
}

/** The direction a character faces for an input; horizontal wins on diagonals, idle keeps the last one. */
export function facingOf(input: MoveInput, previous: Direction): Direction {
  if (input.dx !== 0) return input.dx > 0 ? 'right' : 'left';
  if (input.dy !== 0) return input.dy > 0 ? 'down' : 'up';
  return previous;
}

const perStep = (speed: number): number => Math.round((speed * MOVEMENT.stepMs * SUBPIXELS) / 1000);
const STRAIGHT = { walk: perStep(MOVEMENT.walkSpeed), run: perStep(MOVEMENT.runSpeed) };
const DIAGONAL = { walk: Math.round(STRAIGHT.walk * Math.SQRT1_2), run: Math.round(STRAIGHT.run * Math.SQRT1_2) };

/** Moves one axis by `delta` sixteenths: one pixel at a time, then sixteenth by sixteenth against a wall. */
function slide(map: CollisionMap, x: number, y: number, delta: number, horizontal: boolean): number {
  const sign = Math.sign(delta);
  let position = horizontal ? x : y;
  let remaining = Math.abs(delta);
  const free = (p: number): boolean => !collides(map, horizontal ? p : x, horizontal ? y : p);
  while (remaining > 0) {
    const chunk = Math.min(SUBPIXELS, remaining);
    if (free(position + sign * chunk)) {
      position += sign * chunk;
      remaining -= chunk;
      continue;
    }
    for (let i = 1; i < chunk && free(position + sign); i++) position += sign;
    break;
  }
  return position;
}

/**
 * One fixed step of movement. The axes move one after the other, so a character slides along a wall
 * instead of sticking to it, and never tunnels through a corner.
 */
export function stepMovement(body: Body, input: MoveInput, map: CollisionMap): Body {
  const facing = facingOf(input, body.facing);
  if (input.dx === 0 && input.dy === 0) return { x: body.x, y: body.y, facing };
  const speeds = input.dx !== 0 && input.dy !== 0 ? DIAGONAL : STRAIGHT;
  const distance = input.run ? speeds.run : speeds.walk;
  const x = input.dx === 0 ? body.x : slide(map, body.x, body.y, input.dx * distance, true);
  const y = input.dy === 0 ? body.y : slide(map, x, body.y, input.dy * distance, false);
  return { x, y, facing };
}

/** The motion shown for an input (the animation others see). */
export const motionOf = (input: MoveInput): Motion =>
  input.dx === 0 && input.dy === 0 ? 'idle' : input.run ? 'run' : 'walk';

/** The tile under a character's feet. */
export function feetTile(body: Pick<Body, 'x' | 'y'>): { x: number; y: number } {
  return { x: Math.floor(body.x / TILE_SUB), y: Math.floor((body.y - 1) / TILE_SUB) };
}

const FACING_OFFSET: Readonly<Record<Direction, readonly [number, number]>> = {
  down: [0, 1],
  up: [0, -1],
  right: [1, 0],
  left: [-1, 0],
};

/** The tile a character faces: the default target of an interaction. */
export function facingTile(body: Body): { x: number; y: number } {
  const feet = feetTile(body);
  const [dx, dy] = FACING_OFFSET[body.facing];
  return { x: feet.x + dx, y: feet.y + dy };
}

/** Tiles within reach of a character: its own tile and the eight around it. */
export const REACH = 1;
export function withinReach(body: Pick<Body, 'x' | 'y'>, tile: { x: number; y: number }): boolean {
  const feet = feetTile(body);
  return Math.abs(tile.x - feet.x) <= REACH && Math.abs(tile.y - feet.y) <= REACH;
}
