// Picked things fly to the player (lot 3.1): the item pops up from where it was, then is drawn to the
// character, fading into it. Whole source pixels all the way (crisp), eased, a third of a second; with
// reduced motion, nothing flies (the inventory shows the gain).
import { type Container, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { motionReduced } from '../settings.ts';

const POP_MS = 120;
const FLY_MS = 260;
const POP_HEIGHT = 8;

interface Flight {
  readonly sprite: Sprite;
  readonly from: { x: number; y: number };
  readonly to: () => { x: number; y: number };
  readonly arrived: () => void;
  age: number;
}

const easeOut = (t: number): number => 1 - (1 - t) * (1 - t);
const easeIn = (t: number): number => t * t;

export class Pickups {
  readonly #assets: GameAssets;
  readonly #layer: Container;
  readonly #flights: Flight[] = [];
  /** Reduced visual effects, as the settings say now (lot 3.8). */
  get #reducedMotion(): boolean {
    return motionReduced();
  }

  constructor(assets: GameAssets, layer: Container) {
    this.#assets = assets;
    this.#layer = layer;
  }

  /** An item (its icon frame) flies from a world point to wherever `to` says the player is. */
  fly(icon: string, from: { x: number; y: number }, to: () => { x: number; y: number }, arrived: () => void): void {
    if (this.#reducedMotion) {
      arrived();
      return;
    }
    const sprite = new Sprite(this.#assets.texture(icon));
    sprite.anchor.set(0.5, 1);
    sprite.position.set(Math.round(from.x), Math.round(from.y));
    this.#layer.addChild(sprite);
    this.#flights.push({ sprite, from, to, arrived, age: 0 });
  }

  update(frameMs: number): void {
    for (let i = this.#flights.length - 1; i >= 0; i--) {
      const flight = this.#flights[i];
      if (!flight) continue;
      flight.age += frameMs;
      const { sprite, from } = flight;
      if (flight.age < POP_MS) {
        const t = easeOut(flight.age / POP_MS);
        sprite.position.set(Math.round(from.x), Math.round(from.y - POP_HEIGHT * t));
        continue;
      }
      const t = Math.min(1, (flight.age - POP_MS) / FLY_MS);
      const target = flight.to();
      const k = easeIn(t);
      const startY = from.y - POP_HEIGHT;
      sprite.position.set(Math.round(from.x + (target.x - from.x) * k), Math.round(startY + (target.y - startY) * k));
      // Fades rather than shrinks: a scaled pixel-art sprite would lose pixels.
      sprite.alpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
      if (t >= 1) {
        flight.arrived();
        sprite.destroy();
        this.#flights.splice(i, 1);
      }
    }
  }

  destroy(): void {
    for (const flight of this.#flights) flight.sprite.destroy();
    this.#flights.length = 0;
  }
}
