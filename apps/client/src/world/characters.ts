// Characters present on the island (lot 2.4): idle at their position in the world, depth-sorted with the
// trees and rocks, and their names drawn in the interface layer above their heads (ADR 0011: no text in
// the world). Movement and walking animations arrive with lot 2.5.
import { AnimatedSprite, type Container } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { PresentCharacter } from '../net/island-session.ts';
import type { GameStage } from '../stage.ts';
import { COLOURS, Label } from '../ui/text.ts';
import type { Camera } from './camera.ts';

const IDLE = 'character.player/idle.down';
/** Height of the name above the feet, in source pixels (the head of the 48 px cell). */
const NAME_ABOVE = 20;

interface Shown {
  readonly sprite: AnimatedSprite;
  readonly name: Label;
  readonly shadow: Label;
  x: number;
  y: number;
}

export class CharacterLayer {
  readonly #assets: GameAssets;
  readonly #stage: GameStage;
  readonly #things: Container;
  readonly #camera: Camera;
  readonly #shown = new Map<string, Shown>();
  readonly #reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly #tick = (): void => this.#placeNames();

  constructor(assets: GameAssets, stage: GameStage, things: Container, camera: Camera) {
    this.#assets = assets;
    this.#stage = stage;
    this.#things = things;
    this.#camera = camera;
    stage.app.ticker.add(this.#tick);
  }

  sync(characters: ReadonlyMap<string, PresentCharacter>): void {
    for (const [id, shown] of this.#shown) {
      if (characters.has(id)) continue;
      shown.sprite.destroy();
      shown.name.destroy();
      shown.shadow.destroy();
      this.#shown.delete(id);
    }
    for (const [id, character] of characters) {
      const shown = this.#shown.get(id) ?? this.#create(id, character.name);
      shown.x = character.x;
      shown.y = character.y;
      shown.sprite.position.set(character.x, character.y);
      shown.sprite.zIndex = character.y * 1000 + character.x;
    }
  }

  #create(id: string, name: string): Shown {
    const animation = this.#assets.atlas.animations[IDLE];
    if (!animation) throw new Error(`Atlas lacks ${IDLE}`);
    const sprite = new AnimatedSprite(animation.frames.map((f) => this.#assets.texture(f)));
    const frame = this.#assets.atlas.frames[animation.frames[0] ?? ''];
    if (frame) sprite.anchor.set(frame.pivotX / frame.w, frame.pivotY / frame.h);
    sprite.animationSpeed = 1000 / 60 / animation.frameMs;
    if (!this.#reducedMotion) sprite.play();
    this.#things.addChild(sprite);
    // A dark copy one pixel lower keeps the name readable over sand, grass and water alike.
    const shadow = new Label(this.#assets, name, 'font.sprout.5x5', COLOURS.ink);
    const label = new Label(this.#assets, name, 'font.sprout.5x5', COLOURS.light);
    this.#stage.ui.addChildAt(shadow, 0);
    this.#stage.ui.addChildAt(label, 1);
    const shown: Shown = { sprite, name: label, shadow, x: 0, y: 0 };
    this.#shown.set(id, shown);
    return shown;
  }

  #placeNames(): void {
    const metrics = this.#stage.metrics;
    const view = this.#camera.view(metrics);
    for (const shown of this.#shown.values()) {
      const head = this.#stage.worldToScreen(shown.x, shown.y - NAME_ABOVE, view);
      const scale = metrics.uiScale;
      const x = Math.round(head.x - (shown.name.textWidth * scale) / 2);
      const y = Math.round(head.y - shown.name.textHeight * scale);
      shown.name.scale.set(scale);
      shown.shadow.scale.set(scale);
      shown.name.position.set(x, y);
      shown.shadow.position.set(x, y + scale);
    }
  }

  destroy(): void {
    this.#stage.app.ticker.remove(this.#tick);
    for (const shown of this.#shown.values()) {
      shown.sprite.destroy();
      shown.name.destroy();
      shown.shadow.destroy();
    }
    this.#shown.clear();
  }
}
