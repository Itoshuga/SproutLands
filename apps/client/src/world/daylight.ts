// Day and night (lot 5.7): the common clock of the world (shared/clock.ts) read at the server's time, the
// world tinted by the hour, and the glow of lamps at night. The tint multiplies the enlarged world image (one
// draw, whatever the island holds) and leaves the interface untouched, so every text stays readable. Glows are
// soft discs added over the world, redrawn only when the zoom changes; with reduced effects they hold still.
import { type ClockRule, gameTime, type GameTime } from '@cozy/shared';
import { Container, Graphics } from 'pixi.js';
import type { GameStage } from '../stage.ts';
import type { ViewRect } from './camera.ts';
import type { ShownObject } from './objects.ts';

/** The world at the deepest of the night: a cool blue, dark enough to feel late, light enough to play. */
const NIGHT_TINT = { r: 0x6a, g: 0x78, b: 0xb8 };
/** The warm light of a lamp. */
const GLOW = 0xffc46e;
const TILE = 16;

const lerp = (a: number, b: number, t: number): number => Math.round(a + (b - a) * t);
const tintAt = (night: number): number =>
  (lerp(0xff, NIGHT_TINT.r, night) << 16) | (lerp(0xff, NIGHT_TINT.g, night) << 8) | lerp(0xff, NIGHT_TINT.b, night);

interface Lamp {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly glow: Graphics;
}

export class Daylight {
  readonly #stage: GameStage;
  readonly #rule: ClockRule;
  readonly #lightOf: (def: string) => number | undefined;
  readonly #layer = new Container();
  #offset = 0;
  #lamps: Lamp[] = [];
  #zoom = 0;

  constructor(stage: GameStage, rule: ClockRule, lightOf: (def: string) => number | undefined) {
    this.#stage = stage;
    this.#rule = rule;
    this.#lightOf = lightOf;
    stage.light.addChild(this.#layer);
    // Development only: set the hour, to look at dusk and night without waiting (end-to-end captures).
    if (import.meta.env.DEV)
      (window as { __cozyHour?: (hour: number) => void }).__cozyHour = (hour) => {
        const now = Date.now() + this.#offset;
        const dayStart = Math.floor(now / this.#rule.dayMs) * this.#rule.dayMs;
        this.#offset += dayStart + (hour / 24) * this.#rule.dayMs - now;
      };
  }

  /** The server's time, as it said on arrival: the hour is theirs, whatever this computer's clock says. */
  setServerTime(now: number): void {
    this.#offset = now - Date.now();
  }

  /** The game time now. */
  now(): GameTime {
    return gameTime(Date.now() + this.#offset, this.#rule);
  }

  /** The objects of the island: those giving light glow at night. */
  setObjects(objects: readonly ShownObject[]): void {
    for (const lamp of this.#lamps) lamp.glow.destroy();
    this.#lamps = objects.flatMap((object) => {
      const radius = this.#lightOf(object.def);
      if (radius === undefined) return [];
      const glow = new Graphics();
      glow.blendMode = 'add';
      this.#layer.addChild(glow);
      return [{ x: object.x * TILE + TILE / 2, y: object.y * TILE + 4, radius, glow }];
    });
    this.#zoom = 0; // drawn at the next frame
  }

  /** Each frame, for the camera view drawn: the tint of the hour and the glows where the lamps are. */
  update(view: ViewRect): void {
    const { night } = this.now();
    this.#stage.setWorldTint(tintAt(night));
    this.#layer.visible = night > 0.05 && this.#lamps.length > 0;
    if (!this.#layer.visible) return;
    this.#layer.alpha = night;
    const zoom = this.#stage.metrics.zoom;
    if (zoom !== this.#zoom) {
      this.#zoom = zoom;
      for (const lamp of this.#lamps) drawGlow(lamp.glow, lamp.radius * TILE * zoom);
    }
    for (const lamp of this.#lamps) {
      const at = this.#stage.worldToScreen(lamp.x, lamp.y, view);
      lamp.glow.position.set(Math.round(at.x), Math.round(at.y));
    }
  }

  destroy(): void {
    if (import.meta.env.DEV) delete (window as { __cozyHour?: unknown }).__cozyHour;
    this.#stage.setWorldTint(0xffffff);
    this.#layer.destroy({ children: true });
  }
}

/** A soft disc in a few steps (pixel art has no smooth gradient): brighter towards its centre. */
function drawGlow(glow: Graphics, radius: number): void {
  glow.clear();
  const steps = [
    [1, 0.07],
    [0.72, 0.08],
    [0.46, 0.1],
    [0.24, 0.12],
  ] as const;
  for (const [size, alpha] of steps) glow.circle(0, 0, Math.round(radius * size)).fill({ color: GLOW, alpha });
}
