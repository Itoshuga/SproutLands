// How characters look (lot 2.5): the animation of their motion in the direction they face, at a whole
// source pixel (crisp on the low-resolution world target, ADR 0011), depth-sorted with the trees and rocks;
// their names in the interface layer above their heads (no text in the world). Where they stand and how
// they move is decided elsewhere (LocalPlayer, RemotePlayer): this is only their picture.
import type { CharacterAction, Direction, Motion } from '@cozy/shared';
import { AnimatedSprite, type Container, Sprite, type Texture } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { GameStage } from '../stage.ts';
import { COLOURS, Label } from '../ui/text.ts';
import type { ViewRect } from './camera.ts';
import { type Appearance, DEFAULT_APPEARANCE } from './appearance-art.ts';
import { Looks } from './looks.ts';
import { motionReduced } from '../settings.ts';
import { type DepthLayer, staysInOrder } from './depth.ts';

/** Height of the name above the feet, in source pixels (just over the head of the 48 px cell). */
const NAME_ABOVE = 20;

/** How long a bubble stays, then fades (ms). */
const BUBBLE_MS = 1600;
const BUBBLE_FADE_MS = 300;

interface Clip {
  readonly frames: Texture[];
  readonly speed: number;
  readonly anchor: { x: number; y: number };
  /** The atlas frame of each texture (where the head is, lot 5.8a), and the facing of the clip. */
  readonly ids: readonly string[];
  readonly facing: Direction;
}

class CharacterSprite {
  readonly sprite: AnimatedSprite;
  readonly name: Label;
  readonly shadow: Label;
  bubble: { label: Label; shadow: Label; age: number } | undefined;
  /** What is written above it: its name, and the title it wears. */
  text = '';
  x = 0;
  y = 0;
  /** Where it belongs in the drawn order now (its zIndex is only written when that order changes). */
  depth = 0;
  /** An action being played: its animation wins over walking until it ends. */
  actingFor = 0;
  /** A small hop when picking something by hand (no animation in the pack). */
  hopFor = 0;
  #clip = '';
  /** Its look (lot 5.8a): the hat follows the head frame by frame. */
  look: Appearance = DEFAULT_APPEARANCE;
  readonly hat = new Sprite();
  #shownClip: Clip | undefined;
  #placeHat:
    ((frameId: string, facing: Direction) => { texture: Texture; x: number; y: number } | undefined) | undefined;

  constructor(sprite: AnimatedSprite, name: Label, shadow: Label) {
    this.sprite = sprite;
    this.name = name;
    this.shadow = shadow;
    sprite.addChild(this.hat);
    sprite.onFrameChange = () => this.#hatOnFrame();
  }

  /** How the hat is placed on a frame (set by the layer, which knows the looks). */
  set hatPlacer(
    placer: (frameId: string, facing: Direction) => { texture: Texture; x: number; y: number } | undefined,
  ) {
    this.#placeHat = placer;
  }

  play(id: string, clip: Clip, animate: boolean, restart = false): void {
    if (id === this.#clip && !restart) return;
    this.#clip = id;
    this.#shownClip = clip;
    this.sprite.textures = clip.frames;
    this.sprite.animationSpeed = clip.speed;
    this.sprite.anchor.set(clip.anchor.x, clip.anchor.y);
    if (animate) this.sprite.gotoAndPlay(0);
    else this.sprite.gotoAndStop(0);
    this.#hatOnFrame();
  }

  #hatOnFrame(): void {
    const clip = this.#shownClip;
    const frameId = clip?.ids[this.sprite.currentFrame];
    const placed = clip && frameId ? this.#placeHat?.(frameId, clip.facing) : undefined;
    this.hat.visible = placed !== undefined;
    if (!placed || !clip) return;
    this.hat.texture = placed.texture;
    // The sprite's origin is its pivot: frame pixels are moved by it.
    const frame = clip.frames[this.sprite.currentFrame];
    const pivotX = Math.round(clip.anchor.x * (frame?.width ?? 0));
    const pivotY = Math.round(clip.anchor.y * (frame?.height ?? 0));
    this.hat.position.set(placed.x - pivotX, placed.y - pivotY);
  }

  destroy(): void {
    this.sprite.destroy();
    this.name.destroy();
    this.shadow.destroy();
    this.bubble?.label.destroy();
    this.bubble?.shadow.destroy();
  }
}

export class CharacterLayer {
  readonly #assets: GameAssets;
  readonly #stage: GameStage;
  readonly #depth: DepthLayer;
  readonly #shown = new Map<string, CharacterSprite>();
  readonly #clips = new Map<string, Clip>();
  /** The looks of characters (lot 5.8a). */
  readonly #looks: Looks;
  /** Reduced visual effects, as the settings say now (lot 3.8). */
  get #reducedMotion(): boolean {
    return motionReduced();
  }

  constructor(assets: GameAssets, stage: GameStage, depth: DepthLayer) {
    this.#assets = assets;
    this.#stage = stage;
    this.#depth = depth;
    this.#looks = new Looks(assets);
  }

  /** Gives a character a look (lot 5.8a): its colours at once, its hat on its head. */
  setLook(id: string, look: Appearance): void {
    const shown = this.#shown.get(id);
    if (!shown || (shown.look.fur === look.fur && shown.look.collar === look.collar && shown.look.hat === look.hat))
      return; // unchanged: nothing redrawn
    shown.look = look;
    shown.hatPlacer = (frameId, facing) => this.#looks.hat(look, facing, frameId);
    shown.play('', this.#clip('idle', 'down', look), !this.#reducedMotion, true); // the next place() picks the right clip
  }

  has(id: string): boolean {
    return this.#shown.has(id);
  }

  /** Shows a character, or renames it when what is written above it changed (a title worn, lot 5.6). */
  add(id: string, name: string): void {
    const known = this.#shown.get(id);
    if (known) {
      if (known.text !== name) {
        known.text = name;
        known.name.setText(name);
        known.shadow.setText(name);
      }
      return;
    }
    const sprite = new AnimatedSprite(this.#clip('idle', 'down').frames);
    // Its row is chosen when it is first placed (place below).
    // A dark copy one pixel lower keeps the name readable over sand, grass and water alike.
    const shadow = new Label(this.#assets, name, 'font.sprout.5x5', COLOURS.ink);
    const label = new Label(this.#assets, name, 'font.sprout.5x5', COLOURS.light);
    this.#stage.ui.addChildAt(shadow, 0);
    this.#stage.ui.addChildAt(label, 1);
    const shown = new CharacterSprite(sprite, label, shadow);
    shown.text = name;
    shown.hatPlacer = (frameId, facing) => this.#looks.hat(shown.look, facing, frameId);
    shown.play('idle.down', this.#clip('idle', 'down'), !this.#reducedMotion);
    this.#shown.set(id, shown);
  }

  remove(id: string): void {
    this.#shown.get(id)?.destroy();
    this.#shown.delete(id);
  }

  /**
   * Writes depths only when the drawn order must change (lot 3.9, depth.ts): moving within its place among
   * its neighbours costs nothing; passing one rewrites the depths of every character of its row, so that
   * the sort that follows sees them all where they truly are.
   */
  #keepDepthOrder(shown: CharacterSprite): void {
    const sprite = shown.sprite;
    const row = this.#depth.row(shown.y);
    if (sprite.parent !== row) {
      sprite.zIndex = shown.depth;
      row.addChild(sprite); // into the row of its feet: that row and the one it left are batched again
      return;
    }
    if (sprite.zIndex === shown.depth) return;
    if (!row.sortDirty && staysInOrder(row.children, sprite, shown.depth, (c) => this.#depthOf(c))) return;
    for (const other of this.#shown.values()) if (other.sprite.parent === row) other.sprite.zIndex = other.depth;
  }

  #depthOf(child: Container): number {
    for (const shown of this.#shown.values()) if (shown.sprite === child) return shown.depth;
    return child.zIndex;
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
    shown.sprite.position.set(shown.x, shown.y - (shown.hopFor > 0 ? 1 : 0));
    shown.depth = shown.y * 1000 + shown.x;
    this.#keepDepthOrder(shown);
    if (shown.actingFor > 0) return; // the action's animation plays to its end
    shown.play(
      `${motion}.${facing}`,
      this.#clip(motion, facing, shown.look),
      !this.#reducedMotion || motion !== 'idle',
    );
  }

  /**
   * A character acts: the tool's animation in the faced direction, over `durationMs` (the tool's pace), or a
   * hop for picking by hand. Nothing moves when the player asked for reduced motion, except the frame.
   */
  act(id: string, action: CharacterAction, facing: Direction, durationMs: number): void {
    const shown = this.#shown.get(id);
    if (!shown) return;
    if (action === 'pick') {
      shown.hopFor = this.#reducedMotion ? 0 : 140;
      return;
    }
    const clip = this.#clip(action, facing, shown.look);
    shown.actingFor = durationMs;
    // The whole animation fits the tool's pace: repeated hits stay in step with it.
    shown.play(`${action}.${facing}`, { ...clip, speed: (clip.frames.length * 1000) / 60 / durationMs }, true, true);
    shown.sprite.loop = false;
  }

  /** A short line above a character's name, for a moment (what the character notices). */
  say(id: string, text: string): void {
    const shown = this.#shown.get(id);
    if (!shown) return;
    shown.bubble?.label.destroy();
    shown.bubble?.shadow.destroy();
    const shadow = new Label(this.#assets, text, 'font.sprout.5x5', COLOURS.ink);
    const label = new Label(this.#assets, text, 'font.sprout.5x5', COLOURS.light);
    this.#stage.ui.addChild(shadow, label);
    shown.bubble = { label, shadow, age: 0 };
  }

  /** Bubbles age and fade; actions end. */
  update(frameMs: number): void {
    for (const shown of this.#shown.values()) {
      if (shown.actingFor > 0) {
        shown.actingFor = Math.max(0, shown.actingFor - frameMs);
        if (shown.actingFor === 0) shown.sprite.loop = true;
      }
      if (shown.hopFor > 0) shown.hopFor = Math.max(0, shown.hopFor - frameMs);
      const bubble = shown.bubble;
      if (!bubble) continue;
      bubble.age += frameMs;
      const alpha = Math.max(0, Math.min(1, (BUBBLE_MS + BUBBLE_FADE_MS - bubble.age) / BUBBLE_FADE_MS));
      bubble.label.alpha = alpha;
      bubble.shadow.alpha = alpha;
      if (alpha === 0) {
        bubble.label.destroy();
        bubble.shadow.destroy();
        shown.bubble = undefined;
      }
    }
  }

  /**
   * Puts every name above its character's head, for the camera view drawn this frame; `hidden` says which
   * characters are out of sight (under a house's roof, lot 4.6): their names are too.
   */
  placeNames(view: ViewRect, hidden: (x: number, y: number) => boolean = () => false): void {
    const scale = this.#stage.metrics.uiScale;
    for (const shown of this.#shown.values()) {
      const seen = !hidden(shown.x, shown.y);
      shown.name.visible = seen;
      shown.shadow.visible = seen;
      if (shown.bubble) shown.bubble.label.visible = shown.bubble.shadow.visible = seen;
      const head = this.#stage.worldToScreen(shown.x, shown.y - NAME_ABOVE, view);
      const x = Math.round(head.x - (shown.name.textWidth * scale) / 2);
      const y = Math.round(head.y - shown.name.textHeight * scale);
      shown.name.scale.set(scale);
      shown.shadow.scale.set(scale);
      shown.name.position.set(x, y);
      shown.shadow.position.set(x, y + scale);
      if (shown.bubble) {
        const { label, shadow } = shown.bubble;
        const bx = Math.round(head.x - (label.textWidth * scale) / 2);
        const by = y - (label.textHeight + 3) * scale;
        for (const l of [label, shadow]) l.scale.set(scale);
        label.position.set(bx, by);
        shadow.position.set(bx, by + scale);
      }
    }
  }

  #clip(motion: Motion | Exclude<CharacterAction, 'pick'>, facing: Direction, look = DEFAULT_APPEARANCE): Clip {
    const id = `character.player/${motion}.${facing}`;
    const key = `${look.fur}|${look.collar}|${id}`;
    const cached = this.#clips.get(key);
    if (cached) return cached;
    const animation = this.#assets.atlas.animations[id];
    if (!animation) throw new Error(`Atlas lacks ${id}`);
    const frame = this.#assets.atlas.frames[animation.frames[0] ?? ''];
    const clip: Clip = {
      frames: animation.frames.map((f) => this.#looks.frame(f, look)),
      ids: animation.frames,
      facing,
      speed: 1000 / 60 / animation.frameMs,
      anchor: frame ? { x: frame.pivotX / frame.w, y: frame.pivotY / frame.h } : { x: 0.5, y: 1 },
    };
    this.#clips.set(key, clip);
    return clip;
  }

  destroy(): void {
    for (const shown of this.#shown.values()) shown.destroy();
    this.#shown.clear();
  }
}
