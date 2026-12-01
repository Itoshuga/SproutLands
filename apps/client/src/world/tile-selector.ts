// The selected tile (lot 2.5): the four corner brackets of the UI pack around the tile an interaction
// would target. They breathe outwards by one pixel, slowly (still when motion is reduced), and glide to a
// new tile in a few frames rather than jumping. Drawn in the world, above the characters and the trees.
import { Container, Sprite } from 'pixi.js';
import { TILE } from '@cozy/shared';
import type { GameAssets } from '../assets.ts';
import { motionReduced } from '../settings.ts';

type Corner = 'tl' | 'tr' | 'bl' | 'br';
/** Breathing period (ms): out for half of it, in for the other half. */
const BREATH_MS = 1200;
/** Time constant of the glide to a new tile (ms). */
const GLIDE_MS = 45;

export class TileSelector {
  readonly container = new Container();
  readonly #corners: Record<Corner, Sprite>;
  /** Reduced visual effects, as the settings say now (lot 3.8). */
  get #reducedMotion(): boolean {
    return motionReduced();
  }
  #target: { x: number; y: number } | undefined;
  #x = 0;
  #y = 0;
  #elapsed = 0;

  constructor(assets: GameAssets) {
    const make = (corner: Corner): Sprite => {
      const id = `ui.selector/${corner}`;
      const sprite = new Sprite(assets.texture(id));
      const frame = assets.atlas.frames[id];
      if (frame) sprite.anchor.set(frame.pivotX / frame.w, frame.pivotY / frame.h);
      this.container.addChild(sprite);
      return sprite;
    };
    this.#corners = { tl: make('tl'), tr: make('tr'), bl: make('bl'), br: make('br') };
    this.container.visible = false;
  }

  /** Selects a tile, or nothing. */
  select(tile: { x: number; y: number } | undefined): void {
    if (tile && !this.#target) {
      this.#x = tile.x * TILE; // appearing: no glide from wherever it was last
      this.#y = tile.y * TILE;
    }
    this.#target = tile;
    this.container.visible = tile !== undefined;
  }

  get selected(): { x: number; y: number } | undefined {
    return this.#target;
  }

  update(frameMs: number): void {
    const target = this.#target;
    if (!target) return;
    this.#elapsed += frameMs;
    const follow = this.#reducedMotion ? 1 : 1 - Math.exp(-frameMs / GLIDE_MS);
    this.#x += (target.x * TILE - this.#x) * follow;
    this.#y += (target.y * TILE - this.#y) * follow;
    const left = Math.round(this.#x);
    const top = Math.round(this.#y);
    const out = !this.#reducedMotion && this.#elapsed % BREATH_MS < BREATH_MS / 2 ? 1 : 0;
    // The brackets sit one pixel outside the tile, two when breathing out.
    const near = 1 + out;
    this.#corners.tl.position.set(left - near, top - near);
    this.#corners.tr.position.set(left + TILE + near, top - near);
    this.#corners.bl.position.set(left - near, top + TILE + near);
    this.#corners.br.position.set(left + TILE + near, top + TILE + near);
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
