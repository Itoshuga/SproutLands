// Living water (original effects, inventory gap §7): a foam line that laps along every shore, and brief
// glints on the open water. Drawn in source pixels on the world grid, subtle on purpose, and frozen when
// the player asks for reduced motion.
import { Container, Graphics, type Ticker } from 'pixi.js';
import { type IslandTerrain, MODULE_SIZE, TILE } from '@cozy/shared';
import { expandView, type ViewRect } from './camera.ts';
import { motionReduced } from '../settings.ts';

const FOAM = 0xeaf7f2;
const GLINT = 0xfdfdf5;
const FOAM_PERIOD_MS = 2400;
const GLINT_EVERY_MS = 180;
const GLINT_LIFE_MS = 900;

interface ShoreEdge {
  /** Water tile next to the land. */
  readonly x: number;
  readonly y: number;
  /** Direction from the land into the water. */
  readonly dx: number;
  readonly dy: number;
  /** Wavelet of this edge: start and length along the shore, and its own phase. */
  readonly start: number;
  readonly length: number;
  readonly phase: number;
}

interface Glint {
  readonly x: number;
  readonly y: number;
  age: number;
}

/** A number in [0, 1) from a shore edge: its wavelet is the same wherever and whenever it is worked out. */
function edgeRoll(x: number, y: number, side: number, salt: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(side * 4 + salt, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const SIDES = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
] as const;

/** Small deterministic generator: the same island glints the same way on every client. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class WaterLife {
  readonly container = new Container();
  readonly #foam = new Graphics();
  readonly #glints = new Graphics();
  /** Shore edges by the module of their land tile ("mx,my"): an extension works out those around it again. */
  readonly #edges = new Map<string, ShoreEdge[]>();
  #terrain: IslandTerrain;
  readonly #random = random(20261130);
  #elapsed = 0;
  #sinceGlint = 0;
  #live: Glint[] = [];
  #view: ViewRect = { left: 0, top: 0, width: 0, height: 0 };

  /** Reduced visual effects, as the settings say now (lot 3.8). */
  get #reducedMotion(): boolean {
    return motionReduced();
  }

  constructor(terrain: IslandTerrain) {
    this.#terrain = terrain;
    this.#shore(terrain.landTiles());
    this.container.addChild(this.#foam, this.#glints);
    this.#drawFoam();
  }

  /** The island changed shape (an extension): the shores of the modules listed ("mx,my") are worked out again. */
  reshape(terrain: IslandTerrain, modules: ReadonlySet<string>): void {
    this.#terrain = terrain;
    for (const key of modules) this.#edges.delete(key);
    this.#shore(terrain.landTiles(modules));
    this.#drawFoam();
  }

  #shore(land: Iterable<{ x: number; y: number }>): void {
    const terrain = this.#terrain;
    for (const { x, y } of land) {
      SIDES.forEach(([dx, dy], side) => {
        if (terrain.isLand(x + dx, y + dy)) return;
        // Near a corner of the land (no land beside it along the shore), the wavelet shortens, so the foam
        // follows the rounded corners of the sand instead of drawing a frame.
        const [ax, ay] = dx === 0 ? [1, 0] : [0, 1];
        const before = terrain.isLand(x - ax, y - ay);
        const after = terrain.isLand(x + ax, y + ay);
        const roll = edgeRoll(x, y, side, 0);
        const start = (before ? 1 : 5) + Math.floor(roll * 3);
        const end = TILE - (after ? 1 : 5) - Math.floor(edgeRoll(x, y, side, 1) * 3);
        const key = `${Math.floor(x / MODULE_SIZE)},${Math.floor(y / MODULE_SIZE)}`;
        const edges = this.#edges.get(key) ?? [];
        edges.push({ x: x + dx, y: y + dy, dx, dy, start, length: Math.max(2, end - start), phase: roll });
        this.#edges.set(key, edges);
      });
    }
  }

  setView(view: ViewRect): void {
    const previous = this.#view;
    this.#view = view;
    // Still water (reduced motion) is drawn only when the view moves; moving water redraws every frame.
    const moved =
      view.left !== previous.left ||
      view.top !== previous.top ||
      view.width !== previous.width ||
      view.height !== previous.height;
    if (this.#reducedMotion && moved) this.#drawFoam();
  }

  update(ticker: Ticker): void {
    if (this.#reducedMotion) return;
    this.#elapsed += ticker.deltaMS;
    this.#drawFoam();
    this.#sinceGlint += ticker.deltaMS;
    while (this.#sinceGlint >= GLINT_EVERY_MS) {
      this.#sinceGlint -= GLINT_EVERY_MS;
      this.#spawnGlint();
    }
    for (const glint of this.#live) glint.age += ticker.deltaMS;
    this.#live = this.#live.filter((g) => g.age < GLINT_LIFE_MS);
    this.#drawGlints();
  }

  /**
   * Each shore edge has a wavelet: a one-pixel foam segment that rolls 0 → 2 → 0 source pixels away from
   * the land, with its own length and phase, so the foam reads as lapping water rather than an outline.
   */
  #drawFoam(): void {
    this.#foam.clear();
    // The drawn viewport: one tile beyond the view, so that no foam appears at an edge as the camera moves.
    const { left: viewLeft, top: viewTop, width, height } = expandView(this.#view, TILE);
    for (const edges of this.#edges.values()) {
      for (const { x, y, dx, dy, start, length, phase } of edges) {
        // Only the shore near the view: the cost follows the screen, not the length of the coast.
        if (
          x * TILE + TILE < viewLeft ||
          x * TILE > viewLeft + width ||
          y * TILE + TILE < viewTop ||
          y * TILE > viewTop + height
        )
          continue;
        const t = (((this.#elapsed / FOAM_PERIOD_MS + phase) % 1) + 1) % 1;
        const offset = this.#reducedMotion ? 1 : Math.round(Math.sin(t * Math.PI) * 2);
        const left = x * TILE;
        const top = y * TILE;
        if (dx === 0) this.#foam.rect(left + start, dy > 0 ? top + offset : top + TILE - 1 - offset, length, 1);
        else this.#foam.rect(dx > 0 ? left + offset : left + TILE - 1 - offset, top + start, 1, length);
      }
    }
    this.#foam.fill({ color: FOAM, alpha: 0.7 });
  }

  #spawnGlint(): void {
    const { left, top, width, height } = this.#view;
    if (width === 0) return;
    const x = Math.floor(left + this.#random() * width);
    const y = Math.floor(top + this.#random() * height);
    // Open water only, and not right against the shore where the foam already lives.
    const tx = Math.floor(x / TILE);
    const ty = Math.floor(y / TILE);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) if (this.#terrain.isLand(tx + dx, ty + dy)) return;
    this.#live.push({ x, y, age: 0 });
  }

  /** A glint grows from a dot to a small cross, then fades: four pixel steps, never smoothed. */
  #drawGlints(): void {
    this.#glints.clear();
    for (const { x, y, age } of this.#live) {
      const t = age / GLINT_LIFE_MS;
      const arm = t < 0.25 || t > 0.75 ? 0 : 1;
      this.#glints.rect(x, y, 1, 1);
      if (arm) this.#glints.rect(x - 1, y, 3, 1).rect(x, y - 1, 1, 3);
    }
    this.#glints.fill({ color: GLINT, alpha: 0.8 });
  }
}
