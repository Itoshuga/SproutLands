// The natural resources as the server shows them (lot 3.1): one sprite each, anchored at the bottom-centre
// of its footprint, depth-sorted with the characters. A resource that is gone (picked, waiting to grow
// back) leaves the scene; one the player is predicted to have just picked is hidden at once, and comes
// back if the server says otherwise.
import type { Content } from '@cozy/content';
import { TILE } from '@cozy/shared';
import { type Container, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';

/** Things stand slightly above the bottom of their tile, where the eye reads "on the ground". */
export const BASE_INSET = 3;

export interface ShownResource {
  readonly id: string;
  readonly def: string;
  readonly x: number;
  readonly y: number;
  readonly present: boolean;
}

/** Where a thing of `width` tiles at tile (x, y) stands, in world source pixels. */
export const anchorOf = (x: number, y: number, width: number): { x: number; y: number } => ({
  x: x * TILE + (width * TILE) / 2,
  y: (y + 1) * TILE - BASE_INSET,
});

export class ResourceLayer {
  readonly #assets: GameAssets;
  readonly #content: Content;
  readonly #things: Container;
  readonly #sprites = new Map<string, { sprite: Sprite; present: boolean }>();
  readonly #hidden = new Set<string>();

  constructor(assets: GameAssets, content: Content, things: Container) {
    this.#assets = assets;
    this.#content = content;
    this.#things = things;
  }

  /** The resources as the server shows them now. */
  sync(resources: readonly ShownResource[]): void {
    const seen = new Set<string>();
    for (const resource of resources) {
      seen.add(resource.id);
      let shown = this.#sprites.get(resource.id);
      if (!shown) {
        const definition = this.#content.resources.get(resource.def);
        if (!definition) continue;
        const sprite = new Sprite(this.#assets.texture(definition.sprite));
        const frame = this.#assets.atlas.frames[definition.sprite];
        if (frame) sprite.anchor.set(frame.pivotX / frame.w, frame.pivotY / frame.h);
        const at = anchorOf(resource.x, resource.y, definition.footprint.width);
        sprite.position.set(at.x, at.y);
        sprite.zIndex = at.y * 1000 + at.x;
        shown = { sprite, present: false };
        this.#sprites.set(resource.id, shown);
      }
      shown.present = resource.present;
      // A present resource is no longer predicted gone once the server has spoken about it again.
      if (!resource.present) this.#hidden.delete(resource.id);
      this.#place(resource.id);
    }
    for (const [id, shown] of this.#sprites) {
      if (seen.has(id)) continue;
      shown.sprite.destroy();
      this.#sprites.delete(id);
      this.#hidden.delete(id);
    }
  }

  /** Predicted gone (the player just picked it): hidden until the server confirms or contradicts. */
  hide(id: string): void {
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
    const sprite = this.#sprites.get(id)?.sprite;
    return sprite ? { x: sprite.x, y: sprite.y } : undefined;
  }

  #place(id: string): void {
    const shown = this.#sprites.get(id);
    if (!shown) return;
    const visible = shown.present && !this.#hidden.has(id);
    if (visible && shown.sprite.parent !== this.#things) this.#things.addChild(shown.sprite);
    if (!visible && shown.sprite.parent) shown.sprite.parent.removeChild(shown.sprite);
  }

  destroy(): void {
    for (const { sprite } of this.#sprites.values()) sprite.destroy();
    this.#sprites.clear();
  }
}
