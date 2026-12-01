// The natural resources as the server shows them (lots 3.1 and 3.3): one sprite each, anchored at the
// bottom-centre of its footprint, depth-sorted with the characters. A resource that is gone leaves the
// scene, or shows what remains of it (a felled tree's stump) until it grows back. A hit shakes it for a
// moment. The player's own actions play their feedback at once (prediction); the same changes coming
// back from the server, or made by other players, play it when they arrive, never twice.
import type { Content } from '@cozy/content';
import { TILE } from '@cozy/shared';
import { type Container, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { motionReduced } from '../settings.ts';

/** Things stand slightly above the bottom of their tile, where the eye reads "on the ground". */
export const BASE_INSET = 3;
/** A shake: one pixel right, left, right, left, back, a step every 35 ms. */
const SHAKE = [1, -1, 1, -1, 0] as const;
const SHAKE_STEP_MS = 35;
/** How long the player's own predicted feedback silences the server's echo of the same change. */
const QUIET_MS = 800;

export interface ShownResource {
  readonly id: string;
  readonly def: string;
  readonly x: number;
  readonly y: number;
  readonly hits: number;
  readonly present: boolean;
}

/** Where a thing of `width` tiles at tile (x, y) stands, in world source pixels. */
export const anchorOf = (x: number, y: number, width: number): { x: number; y: number } => ({
  x: x * TILE + (width * TILE) / 2,
  y: (y + 1) * TILE - BASE_INSET,
});

export interface ResourceEvents {
  /** Someone hit it (it shakes already). */
  hit(def: string, at: { x: number; y: number }): void;
  /** Someone felled or picked it. */
  taken(def: string, at: { x: number; y: number }): void;
}

interface Shown {
  readonly def: string;
  readonly sprite: Sprite;
  readonly remains: Sprite | undefined;
  readonly at: { x: number; y: number };
  present: boolean;
  hits: number;
  shakeAge: number;
}

export class ResourceLayer {
  readonly #assets: GameAssets;
  readonly #content: Content;
  readonly #things: Container;
  readonly #shown = new Map<string, Shown>();
  readonly #hidden = new Set<string>();
  readonly #quiet = new Map<string, number>();
  /** Reduced visual effects, as the settings say now (lot 3.8). */
  get #reducedMotion(): boolean {
    return motionReduced();
  }
  events: ResourceEvents | undefined;

  constructor(assets: GameAssets, content: Content, things: Container) {
    this.#assets = assets;
    this.#content = content;
    this.#things = things;
  }

  /** The resources as the server shows them now. */
  sync(resources: readonly ShownResource[], now = performance.now()): void {
    const seen = new Set<string>();
    for (const resource of resources) {
      seen.add(resource.id);
      const shown = this.#shown.get(resource.id) ?? this.#create(resource);
      if (!shown) continue;
      const quiet = (this.#quiet.get(resource.id) ?? 0) > now;
      if (resource.present && shown.present && resource.hits > shown.hits && !quiet) {
        this.#shake(shown);
        this.events?.hit(shown.def, shown.at);
      }
      if (!resource.present && shown.present && !quiet && !this.#hidden.has(resource.id)) {
        this.events?.taken(shown.def, shown.at);
      }
      shown.present = resource.present;
      shown.hits = resource.hits;
      if (!resource.present) this.#hidden.delete(resource.id);
      this.#place(resource.id);
    }
    for (const [id, shown] of this.#shown) {
      if (seen.has(id)) continue;
      shown.sprite.destroy();
      shown.remains?.destroy();
      this.#shown.delete(id);
      this.#hidden.delete(id);
    }
  }

  /** The player's own hit, predicted: shakes now, and the server's echo of it will stay quiet. */
  struck(id: string, now = performance.now()): void {
    const shown = this.#shown.get(id);
    if (!shown) return;
    this.#quiet.set(id, now + QUIET_MS);
    this.#shake(shown);
  }

  /** Predicted gone (the player just took it): shown as gone until the server confirms or contradicts. */
  hide(id: string, now = performance.now()): void {
    this.#quiet.set(id, now + QUIET_MS);
    this.#hidden.add(id);
    this.#place(id);
  }

  /** The prediction was wrong: show it again (if it still stands). */
  unhide(id: string): void {
    this.#hidden.delete(id);
    this.#place(id);
  }

  /** Where a resource stands, in world source pixels. */
  position(id: string): { x: number; y: number } | undefined {
    return this.#shown.get(id)?.at;
  }

  update(frameMs: number): void {
    for (const shown of this.#shown.values()) {
      if (shown.shakeAge >= SHAKE.length * SHAKE_STEP_MS) continue;
      shown.shakeAge += frameMs;
      const step = Math.floor(shown.shakeAge / SHAKE_STEP_MS);
      shown.sprite.x = shown.at.x + (SHAKE[step] ?? 0);
    }
  }

  #create(resource: ShownResource): Shown | undefined {
    const definition = this.#content.resources.get(resource.def);
    if (!definition) return undefined;
    const at = anchorOf(resource.x, resource.y, definition.footprint.width);
    const sprite = this.#anchored(definition.sprite, at);
    const remainsFrame = definition.harvest?.remains?.sprite;
    const shown: Shown = {
      def: resource.def,
      sprite,
      remains: remainsFrame ? this.#anchored(remainsFrame, at) : undefined,
      at,
      present: resource.present,
      hits: resource.hits,
      shakeAge: Infinity,
    };
    this.#shown.set(resource.id, shown);
    return shown;
  }

  #anchored(frameId: string, at: { x: number; y: number }): Sprite {
    const sprite = new Sprite(this.#assets.texture(frameId));
    const frame = this.#assets.atlas.frames[frameId];
    if (frame) sprite.anchor.set(frame.pivotX / frame.w, frame.pivotY / frame.h);
    sprite.position.set(at.x, at.y);
    sprite.zIndex = at.y * 1000 + at.x;
    return sprite;
  }

  #shake(shown: Shown): void {
    if (!this.#reducedMotion) shown.shakeAge = 0;
  }

  #place(id: string): void {
    const shown = this.#shown.get(id);
    if (!shown) return;
    const standing = shown.present && !this.#hidden.has(id);
    this.#show(shown.sprite, standing);
    if (shown.remains) this.#show(shown.remains, !standing);
  }

  #show(sprite: Sprite, visible: boolean): void {
    if (visible && sprite.parent !== this.#things) this.#things.addChild(sprite);
    if (!visible && sprite.parent) sprite.parent.removeChild(sprite);
  }

  destroy(): void {
    for (const shown of this.#shown.values()) {
      shown.sprite.destroy();
      shown.remains?.destroy();
    }
    this.#shown.clear();
  }
}
