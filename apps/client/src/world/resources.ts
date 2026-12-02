// The natural resources as the server shows them (lots 3.1 and 3.3): one sprite each, anchored at the
// bottom-centre of its footprint, depth-sorted with the characters. A resource that is gone leaves the
// scene, or shows what remains of it (a felled tree's stump) until it grows back. A hit shakes it for a
// moment. A felled oak falls (lot 4.9), away from who felled it, with the pack's animation (mirrored to fall
// right), and leaves its stump once fallen. The player's own actions play their feedback at once
// (prediction); the same changes coming back from the server, or made by other players, play it when they
// arrive, never twice.
import type { Content } from '@cozy/content';
import { popOrigin, TILE } from '@cozy/shared';
import { Sprite, type Texture } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { motionReduced } from '../settings.ts';
import type { DepthLayer } from './depth.ts';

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
  /** The side it fell to once felled (−1 left, 1 right, 0 or absent: none). */
  readonly fall?: number;
}

/** A felled tree's crown meets the ground on this frame of the pack's fall (100 ms each). */
const CROWN_LANDS_FRAME = 4;

/** Where a thing of `width` tiles at tile (x, y) stands, in world source pixels. */
export const anchorOf = (x: number, y: number, width: number): { x: number; y: number } => ({
  x: x * TILE + (width * TILE) / 2,
  y: (y + 1) * TILE - BASE_INSET,
});

export interface ResourceEvents {
  /** Someone hit it (it shakes already). */
  hit(def: string, at: { x: number; y: number }): void;
  /**
   * Someone felled or picked it; `falls`: a tree that falls now, its crown meeting the ground later; `own`:
   * the player was hitting it (their last hit, predicted as one more, turned out to fell it).
   */
  taken(def: string, at: { x: number; y: number }, falls: boolean, own: boolean): void;
  /** A falling tree's crown meets the ground, there. */
  landed(def: string, at: { x: number; y: number }): void;
}

interface Shown {
  readonly id: string;
  readonly def: string;
  readonly sprite: Sprite;
  readonly remains: Sprite | undefined;
  readonly at: { x: number; y: number };
  present: boolean;
  hits: number;
  shakeAge: number;
  /** Falling now: the animation's sprite, its frames, how far along, and the side. */
  falling: { sprite: Sprite; frames: readonly string[]; frameMs: number; age: number; side: -1 | 1 } | undefined;
}

export class ResourceLayer {
  readonly #assets: GameAssets;
  readonly #content: Content;
  readonly #depth: DepthLayer;
  readonly #shown = new Map<string, Shown>();
  readonly #hidden = new Set<string>();
  readonly #quiet = new Map<string, number>();
  /** Reduced visual effects, as the settings say now (lot 3.8). */
  get #reducedMotion(): boolean {
    return motionReduced();
  }
  events: ResourceEvents | undefined;

  constructor(assets: GameAssets, content: Content, depth: DepthLayer) {
    this.#assets = assets;
    this.#content = content;
    this.#depth = depth;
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
      // Taken, and not predicted so (a predicted taking was shown already): felt now, the player's own too.
      if (!resource.present && shown.present && !this.#hidden.has(resource.id)) {
        const falls = this.#fall(shown, resource.fall === 1 ? 1 : resource.fall === -1 ? -1 : undefined);
        this.events?.taken(shown.def, shown.at, falls, quiet);
      }
      if (resource.present && shown.falling) this.#stopFalling(shown); // grown back meanwhile
      shown.present = resource.present;
      shown.hits = resource.hits;
      if (!resource.present) this.#hidden.delete(resource.id);
      this.#place(resource.id);
    }
    for (const [id, shown] of this.#shown) {
      if (seen.has(id)) continue;
      shown.sprite.destroy();
      shown.remains?.destroy();
      shown.falling?.sprite.destroy();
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

  /**
   * Predicted gone (the player just took it): shown as gone until the server confirms or contradicts; a tree
   * felled to a side falls there. Returns whether it falls (its crown meets the ground later).
   */
  hide(id: string, now = performance.now(), fell?: -1 | 1): boolean {
    this.#quiet.set(id, now + QUIET_MS);
    this.#hidden.add(id);
    const shown = this.#shown.get(id);
    const falls = shown ? this.#fall(shown, fell) : false;
    this.#place(id);
    return falls;
  }

  /** The prediction was wrong: show it again (if it still stands). */
  unhide(id: string): void {
    this.#hidden.delete(id);
    const shown = this.#shown.get(id);
    if (shown?.falling) this.#stopFalling(shown);
    this.#place(id);
  }

  /** Where a resource stands, in world source pixels. */
  position(id: string): { x: number; y: number } | undefined {
    return this.#shown.get(id)?.at;
  }

  update(frameMs: number): void {
    for (const shown of this.#shown.values()) {
      if (shown.falling) this.#stepFall(shown, frameMs);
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
      id: resource.id,
      def: resource.def,
      sprite,
      remains: remainsFrame ? this.#anchored(remainsFrame, at) : undefined,
      at,
      present: resource.present,
      hits: resource.hits,
      shakeAge: Infinity,
      falling: undefined,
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

  /** Starts a felled tree's fall to a side, if it has one (and effects are not reduced). */
  #fall(shown: Shown, side: -1 | 1 | undefined): boolean {
    const animation = this.#content.resources.get(shown.def)?.harvest?.fall;
    const frames = animation ? this.#assets.atlas.animations[animation] : undefined;
    if (!side || !frames || this.#reducedMotion) return false;
    shown.falling?.sprite.destroy();
    const sprite = new Sprite();
    sprite.position.set(shown.at.x, shown.at.y);
    sprite.zIndex = shown.at.y * 1000 + shown.at.x;
    shown.falling = { sprite, frames: frames.frames, frameMs: frames.frameMs, age: 0, side };
    this.#frame(shown.falling, 0);
    this.#depth.add(sprite, shown.at.y);
    return true;
  }

  #stepFall(shown: Shown, frameMs: number): void {
    const falling = shown.falling;
    if (!falling) return;
    const before = Math.floor(falling.age / falling.frameMs);
    falling.age += frameMs;
    const frame = Math.floor(falling.age / falling.frameMs);
    if (before < CROWN_LANDS_FRAME && frame >= CROWN_LANDS_FRAME) {
      this.events?.landed(shown.def, popOrigin({ x: shown.at.x, y: shown.at.y, fall: falling.side }));
    }
    if (frame >= falling.frames.length) {
      this.#stopFalling(shown); // fallen: its stump stays
      return;
    }
    if (frame !== before) this.#frame(falling, frame);
  }

  /**
   * Shows one frame of a fall, anchored at its pivot (every frame shares the tree's base pixel). The first
   * frame is the standing oak itself, never mirrored: a tree falling right turns to its mirror (its light
   * from the other side) only as it starts to lean, where the eye does not catch it.
   */
  #frame(falling: NonNullable<Shown['falling']>, index: number): void {
    const id = falling.frames[index];
    if (!id) return;
    const texture: Texture = this.#assets.texture(id);
    falling.sprite.texture = texture;
    falling.sprite.scale.x = index === 0 || falling.side === -1 ? 1 : -1;
    const frame = this.#assets.atlas.frames[id];
    if (frame) falling.sprite.anchor.set(frame.pivotX / frame.w, frame.pivotY / frame.h);
  }

  #stopFalling(shown: Shown): void {
    if (!shown.falling) return;
    this.#depth.remove(shown.falling.sprite);
    shown.falling.sprite.destroy();
    shown.falling = undefined;
    this.#place(shown.id);
  }

  #place(id: string): void {
    const shown = this.#shown.get(id);
    if (!shown) return;
    const standing = shown.present && !this.#hidden.has(id);
    this.#show(shown.sprite, standing && !shown.falling, shown.at.y);
    if (shown.remains) this.#show(shown.remains, !standing && !shown.falling, shown.at.y);
  }

  #show(sprite: Sprite, visible: boolean, y: number): void {
    if (visible) this.#depth.add(sprite, y);
    else this.#depth.remove(sprite);
  }

  destroy(): void {
    for (const shown of this.#shown.values()) {
      shown.sprite.destroy();
      shown.remains?.destroy();
      shown.falling?.sprite.destroy();
    }
    this.#shown.clear();
  }
}
