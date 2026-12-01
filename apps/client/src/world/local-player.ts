// The player's own character (lot 2.5): moved at once by the shared simulation (prediction), each input
// sent to the server with a number; when the server's position arrives, the inputs it has not applied yet
// are replayed from it (reconciliation). The simulation is exact and deterministic, so the replay lands on
// the prediction unless the server refused something (rate limit); the visible difference then fades out
// over a few frames instead of snapping, and large ones (> 2 tiles) snap at once.
import {
  type Body,
  type CollisionMap,
  type Motion,
  motionOf,
  MOVEMENT,
  type MoveInput,
  type MoveMessage,
  stepMovement,
  SUBPIXELS,
  TILE,
} from '@cozy/shared';

/** Beyond this gap, the prediction snaps to the server instead of easing towards it (sixteenths). */
const SNAP_DISTANCE = 2 * TILE * SUBPIXELS;
/** Time constant of the visible correction (ms). */
const CORRECTION_MS = 80;
/** A frame longer than this (a stalled tab) does not turn into a burst of steps. */
const MAX_FRAME_MS = 250;
/** Unacknowledged inputs kept for replay; beyond it the connection is dead and the session resumes. */
const MAX_PENDING = 200;

interface Pending {
  readonly seq: number;
  readonly input: MoveInput;
}

export class LocalPlayer {
  #map: CollisionMap;
  readonly #send: (message: MoveMessage) => void;
  #body: Body;
  #previous: Body;
  #pending: Pending[] = [];
  #seq = 0;
  #accumulator = 0;
  #moving = false;
  #motion: Motion = 'idle';
  #correctionX = 0;
  #correctionY = 0;
  /** The last position the server confirmed, for the debug probe. */
  #server: Body;

  constructor(map: CollisionMap, start: Body, send: (message: MoveMessage) => void) {
    this.#map = map;
    this.#send = send;
    this.#body = start;
    this.#previous = start;
    this.#server = start;
  }

  /** What stops the character changed (a resource picked or grown back): predict with the new map. */
  setMap(map: CollisionMap): void {
    this.#map = map;
  }

  get body(): Body {
    return this.#body;
  }

  get motion(): Motion {
    return this.#motion;
  }

  get pendingCount(): number {
    return this.#pending.length;
  }

  get server(): Body {
    return this.#server;
  }

  /** Advances the fixed-step simulation by a frame, with the input held during it. */
  update(frameMs: number, input: MoveInput): void {
    this.#accumulator += Math.min(frameMs, MAX_FRAME_MS);
    while (this.#accumulator >= MOVEMENT.stepMs) {
      this.#accumulator -= MOVEMENT.stepMs;
      this.#step(input);
    }
    const fade = Math.exp(-frameMs / CORRECTION_MS);
    this.#correctionX *= fade;
    this.#correctionY *= fade;
  }

  #step(input: MoveInput): void {
    this.#previous = this.#body;
    const idle = input.dx === 0 && input.dy === 0;
    if (idle && !this.#moving) return; // standing still: nothing to tell the server
    if (this.#pending.length >= MAX_PENDING) return;
    const seq = ++this.#seq;
    this.#send({ seq, ...input });
    this.#pending.push({ seq, input });
    this.#body = stepMovement(this.#body, input, this.#map);
    this.#moving = !idle;
    this.#motion = motionOf(input);
  }

  /** The server's position and the number of the last input it received. */
  reconcile(server: Body, ack: number): void {
    this.#server = server;
    this.#pending = this.#pending.filter((p) => p.seq > ack);
    let replayed = server;
    for (const { input } of this.#pending) replayed = stepMovement(replayed, input, this.#map);
    const dx = this.#body.x - replayed.x;
    const dy = this.#body.y - replayed.y;
    if (dx === 0 && dy === 0) {
      this.#body = replayed; // same place; the facing may still differ
      return;
    }
    if (Math.abs(dx) + Math.abs(dy) > SNAP_DISTANCE) {
      this.reset(replayed);
      return;
    }
    // Shift both ends of the render interpolation, and show the old place fading into the new one.
    this.#body = replayed;
    this.#previous = { ...this.#previous, x: this.#previous.x - dx, y: this.#previous.y - dy };
    this.#correctionX += dx;
    this.#correctionY += dy;
  }

  /** Adopts a position outright (arrival, a new room after a reconnection). Unsent inputs are forgotten. */
  reset(body: Body): void {
    this.#body = body;
    this.#previous = body;
    this.#server = body;
    this.#pending = [];
    this.#correctionX = 0;
    this.#correctionY = 0;
  }

  /** Where to draw the character this frame, in source pixels: between the last two steps. */
  renderPosition(): { x: number; y: number } {
    const alpha = this.#accumulator / MOVEMENT.stepMs;
    const x = this.#previous.x + (this.#body.x - this.#previous.x) * alpha + this.#correctionX;
    const y = this.#previous.y + (this.#body.y - this.#previous.y) * alpha + this.#correctionY;
    return { x: x / SUBPIXELS, y: y / SUBPIXELS };
  }
}
