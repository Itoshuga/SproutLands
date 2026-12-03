// The looks of characters in the game (lot 5.8a, prototype): the cat's frames recoloured for a look, made once
// per palette and kept, and the accessories as textures with where they sit on each frame. The art itself is
// pure (appearance-art.ts); this file only turns it into textures. A look costs one texture of the cat's
// frames, made when first seen; drawing it costs nothing more than the pack's own cat.
import { Rectangle, Texture } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import {
  accessoryAt,
  accessoryPixels,
  type Appearance,
  HATS,
  type HeadAnchor,
  headLike,
  recolour,
  swapsOf,
  viewOf,
} from './appearance-art.ts';

const PREFIX = 'character.player/';
type Facing = 'up' | 'down' | 'left' | 'right';

/** A texture made from RGBA pixels, sampled to the nearest pixel. */
function textureOf(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('no 2D canvas for a look');
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  return texture;
}

export class Looks {
  readonly #assets: GameAssets;
  /** The region of the atlas that holds every frame of the cat. */
  readonly #bounds: { x: number; y: number; w: number; h: number };
  readonly #sheets = new Map<string, Texture>();
  readonly #frames = new Map<string, Texture>();
  readonly #heads = new Map<string, HeadAnchor | null>();
  readonly #hats = new Map<string, { texture: Texture; x: number; sink: number; rows: number }>();

  constructor(assets: GameAssets) {
    this.#assets = assets;
    const frames = Object.entries(assets.atlas.frames).filter(([id]) => id.startsWith(PREFIX));
    const x = Math.min(...frames.map(([, f]) => f.x));
    const y = Math.min(...frames.map(([, f]) => f.y));
    this.#bounds = {
      x,
      y,
      w: Math.max(...frames.map(([, f]) => f.x + f.w)) - x,
      h: Math.max(...frames.map(([, f]) => f.y + f.h)) - y,
    };
  }

  /** A frame of the cat in a look (the pack's own texture for the default look). */
  frame(id: string, look: Appearance): Texture {
    const swaps = swapsOf(look);
    if (swaps.size === 0) return this.#assets.texture(id);
    const key = [...swaps].map(([a, b]) => `${a}:${b}`).join(',');
    const cached = this.#frames.get(`${key}|${id}`);
    if (cached) return cached;
    let sheet = this.#sheets.get(key);
    if (!sheet) {
      const { rgba, width } = this.#assets.pixels();
      const b = this.#bounds;
      const part = new Uint8ClampedArray(b.w * b.h * 4);
      for (let row = 0; row < b.h; row++)
        part.set(rgba.subarray(((b.y + row) * width + b.x) * 4, ((b.y + row) * width + b.x + b.w) * 4), row * b.w * 4);
      recolour(part, swaps);
      sheet = textureOf(part, b.w, b.h);
      this.#sheets.set(key, sheet);
    }
    const f = this.#assets.atlas.frames[id];
    if (!f) throw new Error(`Unknown frame ${id}`);
    const texture = new Texture({
      source: sheet.source,
      frame: new Rectangle(f.x - this.#bounds.x, f.y - this.#bounds.y, f.w, f.h),
    });
    this.#frames.set(`${key}|${id}`, texture);
    return texture;
  }

  /** Where the head is on a frame (read once, by the shape of the resting head of its direction). */
  head(id: string): HeadAnchor | undefined {
    if (this.#heads.has(id)) return this.#heads.get(id) ?? undefined;
    const facing = (id.slice(PREFIX.length).split('/')[0] ?? '').split('.')[1] ?? 'down';
    const frame = this.#assets.atlas.frames[id];
    const model = this.#assets.atlas.frames[`${PREFIX}idle.${facing}/0`];
    const { rgba, width } = this.#assets.pixels();
    const rect = (f: { x: number; y: number; w: number; h: number }) => ({ x: f.x, y: f.y, w: f.w, h: f.h });
    const head =
      frame && model ? headLike({ rgba, width, rect: rect(frame) }, { rgba, width, rect: rect(model) }) : undefined;
    this.#heads.set(id, head ?? null);
    return head;
  }

  /** A hat seen from a facing, and where it sits on a frame (top-left, in the frame's pixels). */
  hat(look: Appearance, facing: Facing, frameId: string): { texture: Texture; x: number; y: number } | undefined {
    if (look.hat === 'none') return undefined;
    const head = this.head(frameId);
    if (!head) return undefined;
    const view = viewOf(facing);
    const art = HATS[look.hat][view.side ? 'side' : 'front'];
    const key = `${look.hat}|${view.side}|${view.mirror}`;
    let hat = this.#hats.get(key);
    if (!hat) {
      const pixels = accessoryPixels(art, view.mirror);
      hat = {
        texture: textureOf(pixels.rgba, pixels.width, pixels.height),
        x: pixels.width,
        sink: art.sink,
        rows: art.rows.length,
      };
      this.#hats.set(key, hat);
    }
    const at = accessoryAt(head, art, hat.x);
    return { texture: hat.texture, x: at.x, y: at.y };
  }
}
