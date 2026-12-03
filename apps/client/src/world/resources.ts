// The natural resources as the server shows them (lots 3.1 and 3.3): one sprite each, anchored at the
// bottom-centre of its footprint, depth-sorted with the characters. A resource that is gone leaves the
// scene, or shows what remains of it (a felled tree's stump) until it grows back. A hit shakes it for a
// moment. A felled tree falls (lots 4.9 and 4.10), away from who felled it: the oak and the fruit trees with
// the pack's animation (mirrored to fall right), the young tree, which the pack draws only standing and
// lying, toppling onto its lying sprite; each leaves its stump once fallen. A fruit tree (lot 4.10) wears its
// fruit over it while it bears it: shaken off, the fruit leaves the crown as it falls to the ground (drops.ts),
// and grows back in view with the pack's animation. The player's own actions play their feedback at once
// (prediction); the same changes coming back from the server, or made by other players, play it when they
// arrive, never twice.
import type { Content } from '@cozy/content';
import { popOrigin, TILE } from '@cozy/shared';
import { Sprite } from 'pixi.js';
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
  /** A fruit tree bearing its fruit now (lot 4.10). */
  readonly fruit?: boolean;
}

/** A felled tree's crown meets the ground on this frame of the pack's fall (100 ms each). */
const CROWN_LANDS_FRAME = 4;
/**
 * A young tree topples (lot 4.10) as the oak falls: it leans faster and faster about its base until its crown
 * meets the ground, at the same moment as the oak's (frame 4 of 100 ms), in steps of 50 ms (the pack draws
 * at 100 ms: twice as many steps, still drawn, not slid); it then lies, and fades in steps as the oak's fall
 * ends, both lasting the pack's 13 frames. Its lying sprite lies against its stump's side.
 */
const TOPPLE_MS = CROWN_LANDS_FRAME * 100;
const TOPPLE_STEP_MS = 50;
const LIE_MS = 900;
const FADE = [0.75, 0.5, 0.25] as const;
const FADE_STEP_MS = 100;
const LYING_GAP = 4;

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

interface Falling {
  readonly sprite: Sprite;
  readonly side: -1 | 1;
  age: number;
  landed: boolean;
  /** The pack's fall, frame by frame, and the frame shown; or none: the tree topples onto `lying`. */
  readonly frames: readonly string[] | undefined;
  readonly frameMs: number;
  frame: number;
  readonly lying: string | undefined;
}

interface Shown {
  readonly id: string;
  readonly def: string;
  /** Its sprite at rest (a fruit tree's crown without its fruit). */
  readonly frame: string;
  readonly sprite: Sprite;
  readonly remains: Sprite | undefined;
  /** A fruit tree's fruit, drawn over it (lot 4.10). */
  readonly fruit: Sprite | undefined;
  readonly at: { x: number; y: number };
  present: boolean;
  hits: number;
  bearing: boolean;
  shakeAge: number;
  /** Its fruit growing back in view: how far along. */
  growAge: number | undefined;
  falling: Falling | undefined;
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
      const bearing = resource.fruit === true;
      // Its fruit grows back in view (it simply hangs there on a tree that has just grown back, or arriving).
      if (bearing && !shown.bearing && resource.present && shown.present && !this.#hidden.has(resource.id)) {
        if (!this.#reducedMotion) shown.growAge = 0;
      }
      if (!bearing) this.#stopGrowing(shown);
      shown.bearing = bearing;
      shown.present = resource.present;
      shown.hits = resource.hits;
      if (!resource.present) this.#hidden.delete(resource.id);
      this.#place(resource.id);
    }
    for (const [id, shown] of this.#shown) {
      if (seen.has(id)) continue;
      this.#destroyShown(shown);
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
      if (shown.growAge !== undefined) this.#stepGrow(shown, frameMs);
      if (shown.shakeAge >= SHAKE.length * SHAKE_STEP_MS) continue;
      shown.shakeAge += frameMs;
      const step = Math.floor(shown.shakeAge / SHAKE_STEP_MS);
      shown.sprite.x = shown.at.x + (SHAKE[step] ?? 0);
      if (shown.fruit) shown.fruit.x = shown.sprite.x; // the fruit shakes with its crown
    }
  }

  #create(resource: ShownResource): Shown | undefined {
    const definition = this.#content.resources.get(resource.def);
    if (!definition) return undefined;
    const at = anchorOf(resource.x, resource.y, definition.footprint.width);
    const sprite = this.#anchored(definition.sprite, at);
    const remainsFrame = definition.harvest?.remains?.sprite;
    const hanging = this.#firstFrame(definition.harvest?.fruit?.hanging);
    const fruit = hanging ? this.#anchored(hanging, at) : undefined;
    if (fruit) fruit.zIndex += 0.5; // over its own crown, under whatever stands just below it
    const shown: Shown = {
      id: resource.id,
      def: resource.def,
      frame: definition.sprite,
      sprite,
      remains: remainsFrame ? this.#anchored(remainsFrame, at) : undefined,
      fruit,
      at,
      present: resource.present,
      hits: resource.hits,
      bearing: resource.fruit === true,
      shakeAge: Infinity,
      growAge: undefined,
      falling: undefined,
    };
    this.#shown.set(resource.id, shown);
    return shown;
  }

  #firstFrame(animation: string | undefined): string | undefined {
    return animation ? this.#assets.atlas.animations[animation]?.frames[0] : undefined;
  }

  #anchored(frameId: string, at: { x: number; y: number }): Sprite {
    const sprite = new Sprite();
    this.#setFrame(sprite, frameId);
    sprite.position.set(at.x, at.y);
    sprite.zIndex = at.y * 1000 + at.x;
    return sprite;
  }

  /** Shows a frame on a sprite, anchored at its pivot (every frame of a resource shares its base pixel). */
  #setFrame(sprite: Sprite, frameId: string): void {
    sprite.texture = this.#assets.texture(frameId);
    const frame = this.#assets.atlas.frames[frameId];
    if (frame) sprite.anchor.set(frame.pivotX / frame.w, frame.pivotY / frame.h);
  }

  #shake(shown: Shown): void {
    if (!this.#reducedMotion) shown.shakeAge = 0;
  }

  /**
   * Starts a felled tree's fall to a side, if it falls (and effects are not reduced): the pack's fall, or a
   * topple onto its lying sprite.
   */
  #fall(shown: Shown, side: -1 | 1 | undefined): boolean {
    const harvest = this.#content.resources.get(shown.def)?.harvest;
    const animation = harvest?.fall ? this.#assets.atlas.animations[harvest.fall] : undefined;
    if (!side || (!animation && !harvest?.topple) || this.#reducedMotion) return false;
    this.#stopGrowing(shown);
    this.#removeFalling(shown);
    const sprite = new Sprite();
    sprite.position.set(shown.at.x, shown.at.y);
    sprite.zIndex = shown.at.y * 1000 + shown.at.x;
    shown.falling = {
      sprite,
      side,
      age: 0,
      landed: false,
      frames: animation?.frames,
      frameMs: animation?.frameMs ?? 0,
      frame: 0,
      lying: animation ? undefined : harvest?.topple,
    };
    if (animation) this.#fallFrame(shown.falling, 0);
    else {
      this.#setFrame(sprite, shown.frame); // the tree itself, about to lean, over its stump
      sprite.zIndex += 0.25;
    }
    this.#depth.add(sprite, shown.at.y);
    return true;
  }

  #stepFall(shown: Shown, frameMs: number): void {
    const falling = shown.falling;
    if (!falling) return;
    falling.age += frameMs;
    const lands = falling.frames ? CROWN_LANDS_FRAME * falling.frameMs : TOPPLE_MS;
    if (!falling.landed && falling.age >= lands) {
      falling.landed = true;
      this.events?.landed(shown.def, popOrigin({ x: shown.at.x, y: shown.at.y, fall: falling.side }));
    }
    if (falling.frames) {
      const frame = Math.floor(falling.age / falling.frameMs);
      if (frame >= falling.frames.length) {
        this.#stopFalling(shown); // fallen: its stump stays
        return;
      }
      if (frame !== falling.frame) this.#fallFrame(falling, frame);
      return;
    }
    this.#stepTopple(shown, falling);
  }

  /**
   * Shows one frame of a fall, anchored at its pivot (every frame shares the tree's base pixel). The first
   * frame is the standing oak itself, never mirrored: a tree falling right turns to its mirror (its light
   * from the other side) only as it starts to lean, where the eye does not catch it.
   */
  #fallFrame(falling: Falling, index: number): void {
    const id = falling.frames?.[index];
    if (!id) return;
    falling.frame = index;
    this.#setFrame(falling.sprite, id);
    falling.sprite.scale.x = index === 0 || falling.side === -1 ? 1 : -1;
  }

  /** A young tree toppling (lot 4.10): leaning about its base, then lying, then fading; its stump stays. */
  #stepTopple(shown: Shown, falling: Falling): void {
    const { sprite, side, age } = falling;
    if (age >= TOPPLE_MS + LIE_MS) {
      this.#stopFalling(shown);
      return;
    }
    if (age < TOPPLE_MS) {
      // Faster and faster, in drawn steps: a quarter turn once its crown meets the ground.
      const t = (Math.floor(age / TOPPLE_STEP_MS) * TOPPLE_STEP_MS) / TOPPLE_MS;
      sprite.rotation = side * (Math.PI / 2) * t * t;
      return;
    }
    if (falling.lying && sprite.rotation !== 0) {
      // Lying against its stump's side: the pack draws it fallen to the left, mirrored to lie on the right.
      sprite.rotation = 0;
      this.#setFrame(sprite, falling.lying);
      sprite.scale.x = side === -1 ? 1 : -1;
      sprite.x = shown.at.x + side * LYING_GAP;
    }
    const fading = Math.floor((age - (TOPPLE_MS + LIE_MS - FADE.length * FADE_STEP_MS)) / FADE_STEP_MS);
    const alpha = fading < 0 ? 1 : (FADE[fading] ?? 0);
    if (sprite.alpha !== alpha) sprite.alpha = alpha;
  }

  #stopFalling(shown: Shown): void {
    if (!shown.falling) return;
    this.#removeFalling(shown);
    this.#place(shown.id);
  }

  #removeFalling(shown: Shown): void {
    if (!shown.falling) return;
    this.#depth.remove(shown.falling.sprite);
    shown.falling.sprite.destroy();
    shown.falling = undefined;
  }

  /** A fruit tree's fruit growing back (lot 4.10): its crown swells as the fruit appears, then hangs. */
  #stepGrow(shown: Shown, frameMs: number): void {
    const fruit = this.#content.resources.get(shown.def)?.harvest?.fruit;
    const grow = fruit ? this.#assets.atlas.animations[fruit.grow] : undefined;
    const crown = fruit ? this.#assets.atlas.animations[fruit.crownGrow] : undefined;
    if (shown.growAge === undefined || !grow || !crown || !shown.fruit) {
      this.#stopGrowing(shown);
      return;
    }
    const before = Math.floor(shown.growAge / grow.frameMs);
    shown.growAge += frameMs;
    const frame = Math.floor(shown.growAge / grow.frameMs);
    if (frame >= grow.frames.length) {
      this.#stopGrowing(shown);
      return;
    }
    if (frame === before && shown.growAge > frameMs) return;
    const fruitFrame = grow.frames[frame];
    const crownFrame = crown.frames[frame];
    if (fruitFrame) this.#setFrame(shown.fruit, fruitFrame);
    if (crownFrame) this.#setFrame(shown.sprite, crownFrame);
  }

  /** Back to the tree at rest, and its fruit hanging. */
  #stopGrowing(shown: Shown): void {
    if (shown.growAge === undefined) return;
    shown.growAge = undefined;
    this.#setFrame(shown.sprite, shown.frame);
    const hanging = this.#firstFrame(this.#content.resources.get(shown.def)?.harvest?.fruit?.hanging);
    if (shown.fruit && hanging) this.#setFrame(shown.fruit, hanging);
  }

  #place(id: string): void {
    const shown = this.#shown.get(id);
    if (!shown) return;
    const standing = shown.present && !this.#hidden.has(id);
    this.#show(shown.sprite, standing && !shown.falling, shown.at.y);
    // The stump shows once the pack's fall is over (its last frames hold it), or as soon as a tree topples
    // from it (the trunk breaks off at the ground: the toppling tree is drawn over it).
    const stump = !standing && (!shown.falling || shown.falling.lying !== undefined);
    if (shown.remains) this.#show(shown.remains, stump, shown.at.y);
    if (shown.fruit) this.#show(shown.fruit, standing && !shown.falling && shown.bearing, shown.at.y);
  }

  #show(sprite: Sprite, visible: boolean, y: number): void {
    if (visible) this.#depth.add(sprite, y);
    else this.#depth.remove(sprite);
  }

  #destroyShown(shown: Shown): void {
    shown.sprite.destroy();
    shown.remains?.destroy();
    shown.fruit?.destroy();
    shown.falling?.sprite.destroy();
  }

  destroy(): void {
    for (const shown of this.#shown.values()) this.#destroyShown(shown);
    this.#shown.clear();
  }
}
