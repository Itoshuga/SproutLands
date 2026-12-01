// Footsteps (lot 3.8): the player's own, one every stride walked or run, with the sound of the ground under
// their feet: grass, sand, tilled soil, an object walked on (a stone path), the pier's planks. Driven by the
// distance the predicted body travels, so that the steps follow the actual pace (a blocked walk makes no
// steps). Other players' steps are not played: eight people walking would cover everything else (to try in
// playtests).
import { type Body, FACING_STEP, feetTile, type IslandDocument, MOVEMENT, SUBPIXELS, terrainOf } from '@cozy/shared';
import { stepIds } from '../audio/procedural.ts';
import type { Sounds } from '../audio/sound-board.ts';
import type { Surface } from '../audio/synth.ts';

/** Distance between two steps, in source pixels, walking and running (about 3.7 and 4.5 steps a second). */
const STRIDE = { walk: 15, run: 19 } as const;
/** A jump larger than this between two frames is a correction from the server, not a step. */
const JUMP = 24;
/** After standing still this long, the next move steps at once rather than after a whole stride. */
const STILL_MS = 150;

/** What the ground is made of on a tile, for the sound of a step; undefined over open water. */
export interface GroundState {
  readonly island: IslandDocument;
  /** Tiles of tilled soil, "x,y". */
  readonly soil: ReadonlySet<string>;
  /** Tiles under an object one walks on (a path), and what it sounds like (content: `surface`), "x,y". */
  readonly underfoot: ReadonlyMap<string, Surface>;
}

export function surfaceAt(ground: GroundState, x: number, y: number): Surface | undefined {
  const key = `${x},${y}`;
  const object = ground.underfoot.get(key);
  if (object) return object;
  if (ground.soil.has(key)) return 'soil';
  const terrain = terrainOf(ground.island);
  if (terrain.has('grass', x, y) || terrain.has('darkGrass', x, y)) return 'grass';
  if (terrain.isLand(x, y)) return 'sand';
  // The pier: the two tiles over the water beyond the dock (movement.ts).
  const { dock } = ground.island;
  const [fx, fy] = FACING_STEP[dock.facing];
  for (let i = 1; i <= 2; i++) if (x === dock.x + fx * i && y === dock.y + fy * i) return 'wood';
  return undefined;
}

export class Footsteps {
  readonly #sounds: Sounds;
  readonly #ground: () => GroundState;
  #last: { x: number; y: number } | undefined;
  #travelled = 0;
  /** How long the body has stood still (from the start: the first move steps at once). */
  #still = STILL_MS;

  constructor(sounds: Sounds, ground: () => GroundState) {
    this.#sounds = sounds;
    this.#ground = ground;
  }

  /** Called every frame with the player's predicted body (positions in sixteenths of a pixel). */
  update(body: Body | undefined, deltaMs: number): void {
    if (!body) return;
    const last = this.#last;
    this.#last = { x: body.x, y: body.y };
    if (!last || deltaMs <= 0) return;
    const moved = Math.hypot(body.x - last.x, body.y - last.y) / SUBPIXELS;
    if (moved === 0) {
      this.#still += deltaMs;
      return;
    }
    // The first move after standing still steps at once: the foot leaves the ground with the first frame.
    const fresh = this.#still >= STILL_MS;
    this.#still = 0;
    if (moved > JUMP) return;
    const running = moved / (deltaMs / 1000) > (MOVEMENT.walkSpeed + MOVEMENT.runSpeed) / 2;
    const stride = running ? STRIDE.run : STRIDE.walk;
    this.#travelled = fresh ? stride : this.#travelled + moved;
    if (this.#travelled < stride) return;
    this.#travelled %= stride;
    const tile = feetTile(body);
    const surface = surfaceAt(this.#ground(), tile.x, tile.y);
    if (surface) this.#sounds.playOneOf(stepIds(surface), { vary: 80, volume: running ? 0.3 : 0.22 });
  }
}
