// How characters look (lot 2.5): the animation of their motion in the direction they face, at a whole
// source pixel (crisp on the low-resolution world target, ADR 0011), depth-sorted with the trees and rocks;
// their names in the interface layer above their heads (no text in the world). Where they stand and how
// they move is decided elsewhere (LocalPlayer, RemotePlayer): this is only their picture.
import type { Direction, Motion } from '@cozy/shared';
import { AnimatedSprite, type Container, type Texture } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { GameStage } from '../stage.ts';
import { COLOURS, Label } from '../ui/text.ts';
import type { ViewRect } from './camera.ts';

/** Height of the name above the feet, in source pixels (just over the head of the 48 px cell). */
const NAME_ABOVE = 20;

interface Clip {
  readonly frames: Texture[];
  readonly speed: number;
  readonly anchor: { x: number; y: number };
}

class CharacterSprite {
  readonly sprite: AnimatedSprite;
  readonly name: Label;
  readonly shadow: Label;
  x = 0;
  y = 0;
  #clip = '';

  constructor(sprite: AnimatedSprite, name: Label, shadow: Label) {
    this.sprite = sprite;
    this.name = name;
    this.shadow = shadow;
  }

  play(id: string, clip: Clip, animate: boolean): void {
    if (id === this.#clip) return;
    this.#clip = id;
    this.sprite.textures = clip.frames;
    this.sprite.animationSpeed = clip.speed;
    this.sprite.anchor.set(clip.anchor.x, clip.anchor.y);
    if (animate) this.sprite.gotoAndPlay(0);
    else this.sprite.gotoAndStop(0);
  }

  destroy(): void {
    this.sprite.destroy();
    this.name.destroy();
    this.shadow.destroy();
  }
}

export class CharacterLayer {
  readonly #assets: GameAssets;
  readonly #stage: GameStage;
  readonly #things: Container;
  readonly #shown = new Map<string, CharacterSprite>();
  readonly #clips = new Map<string, Clip>();
  readonly #reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(assets: GameAssets, stage: GameStage, things: Container) {
    this.#assets = assets;
    this.#stage = stage;
    this.#things = things;
  }

  has(id: string): boolean {
    return this.#shown.has(id);
  }

  add(id: string, name: string): void {
    if (this.#shown.has(id)) return;
    const sprite = new AnimatedSprite(this.#clip('idle', 'down').frames);
    this.#things.addChild(sprite);
    // A dark copy one pixel lower keeps the name readable over sand, grass and water alike.
    const shadow = new Label(this.#assets, name, 'font.sprout.5x5', COLOURS.ink);
    const label = new Label(this.#assets, name, 'font.sprout.5x5', COLOURS.light);
    this.#stage.ui.addChildAt(shadow, 0);
    this.#stage.ui.addChildAt(label, 1);
    const shown = new CharacterSprite(sprite, label, shadow);
    shown.play('idle.down', this.#clip('idle', 'down'), !this.#reducedMotion);
    this.#shown.set(id, shown);
  }

  remove(id: string): void {
    this.#shown.get(id)?.destroy();
    this.#shown.delete(id);
  }

  ids(): IterableIterator<string> {
    return this.#shown.keys();
  }

  /** Places a character at a world position in source pixels, snapped to the pixel grid. */
  place(id: string, x: number, y: number, facing: Direction, motion: Motion): void {
    const shown = this.#shown.get(id);
    if (!shown) return;
    shown.x = Math.round(x);
    shown.y = Math.round(y);
    shown.sprite.position.set(shown.x, shown.y);
    shown.sprite.zIndex = shown.y * 1000 + shown.x;
    shown.play(`${motion}.${facing}`, this.#clip(motion, facing), !this.#reducedMotion || motion !== 'idle');
  }

  /** Puts every name above its character's head, for the camera view drawn this frame. */
  placeNames(view: ViewRect): void {
    const scale = this.#stage.metrics.uiScale;
    for (const shown of this.#shown.values()) {
      const head = this.#stage.worldToScreen(shown.x, shown.y - NAME_ABOVE, view);
      const x = Math.round(head.x - (shown.name.textWidth * scale) / 2);
      const y = Math.round(head.y - shown.name.textHeight * scale);
      shown.name.scale.set(scale);
      shown.shadow.scale.set(scale);
      shown.name.position.set(x, y);
      shown.shadow.position.set(x, y + scale);
    }
  }

  #clip(motion: Motion, facing: Direction): Clip {
    const id = `character.player/${motion}.${facing}`;
    const cached = this.#clips.get(id);
    if (cached) return cached;
    const animation = this.#assets.atlas.animations[id];
    if (!animation) throw new Error(`Atlas lacks ${id}`);
    const frame = this.#assets.atlas.frames[animation.frames[0] ?? ''];
    const clip: Clip = {
      frames: animation.frames.map((f) => this.#assets.texture(f)),
      speed: 1000 / 60 / animation.frameMs,
      anchor: frame ? { x: frame.pivotX / frame.w, y: frame.pivotY / frame.h } : { x: 0.5, y: 1 },
    };
    this.#clips.set(id, clip);
    return clip;
  }

  destroy(): void {
    for (const shown of this.#shown.values()) shown.destroy();
    this.#shown.clear();
  }
}
