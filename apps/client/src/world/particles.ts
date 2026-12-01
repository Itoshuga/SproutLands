// Small pixel particles (lot 3.3): leaves from a struck tree, chips from a rock, a burst when it falls;
// clods of earth and droplets in the field (lot 3.4).
// One source pixel each, on whole pixels (crisp), a little gravity and a quick fade; a few at a time, never
// enough to hide the game. None at all when the player asked for reduced motion.
import { type Container, Sprite, Texture } from 'pixi.js';
import { motionReduced } from '../settings.ts';

interface Particle {
  readonly sprite: Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  readonly life: number;
}

/** Source pixels per second², downwards. */
const GRAVITY = 160;

export class Particles {
  readonly #layer: Container;
  readonly #live: Particle[] = [];
  /** Reduced visual effects, as the settings say now (lot 3.8). */
  get #reducedMotion(): boolean {
    return motionReduced();
  }

  constructor(layer: Container) {
    this.#layer = layer;
  }

  /** `count` particles from a world point, in the given colours, thrown upwards and sideways. */
  burst(at: { x: number; y: number }, colours: readonly number[], count: number, spread = 1): void {
    if (this.#reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const sprite = new Sprite(Texture.WHITE);
      sprite.width = 1;
      sprite.height = 1;
      sprite.tint = colours[Math.floor(Math.random() * colours.length)] ?? 0xffffff;
      this.#layer.addChild(sprite);
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * spread;
      const speed = 25 + Math.random() * 35;
      this.#live.push({
        sprite,
        x: at.x + (Math.random() - 0.5) * 6,
        y: at.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        age: 0,
        life: 350 + Math.random() * 300,
      });
    }
  }

  update(frameMs: number): void {
    const dt = frameMs / 1000;
    for (let i = this.#live.length - 1; i >= 0; i--) {
      const p = this.#live[i];
      if (!p) continue;
      p.age += frameMs;
      p.vy += GRAVITY * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.sprite.position.set(Math.round(p.x), Math.round(p.y));
      p.sprite.alpha = Math.max(0, 1 - p.age / p.life);
      if (p.age >= p.life) {
        p.sprite.destroy();
        this.#live.splice(i, 1);
      }
    }
  }

  destroy(): void {
    for (const p of this.#live) p.sprite.destroy();
    this.#live.length = 0;
  }
}

/** Colours of the pack's foliage and stones (sampled from the trees and rocks). */
export const LEAVES = [0x8fb76b, 0x6f9f5a, 0xa8c97e] as const;
export const CHIPS = [0x9aa39a, 0x7c857f, 0xc1c8b9] as const;
export const WOOD = [0xb6896a, 0x90625d] as const;
/** Tilled earth and water (sampled from the tilled soil and the water tiles), a glint for a ripe crop. */
export const DIRT = [0xdcb98a, 0xe1c397, 0xc9a070] as const;
export const WATER = [0x9bd4c3, 0xb1e0be, 0xe4f5ec] as const;
export const SPARKLE = [0xfff6c8, 0xffffff] as const;
