// Loads the atlas built by the asset pipeline and hands out textures by frame id (cached: no allocation
// when a sprite changes frame).
import type { AtlasDescription, AtlasFont } from '@cozy/asset-pipeline/atlas-format';
import { Assets, Rectangle, Texture, TextureStyle } from 'pixi.js';

export interface GameAssets {
  readonly atlas: AtlasDescription;
  texture(frame: string): Texture;
  font(id: string): AtlasFont;
  /** The atlas image's pixels, read once when first asked (recoloured looks, lot 5.8a). */
  pixels(): { readonly rgba: Uint8ClampedArray; readonly width: number; readonly height: number };
  /** The atlas image itself, to draw parts of it again. */
  readonly source: Texture['source'];
}

export async function loadAssets(onProgress: (ratio: number) => void): Promise<GameAssets> {
  TextureStyle.defaultOptions.scaleMode = 'nearest'; // ADR 0005: never smooth a pixel
  const response = await fetch('/atlas.json');
  if (!response.ok) throw new Error(`atlas.json: HTTP ${response.status} (run pnpm assets:build)`);
  const atlas = (await response.json()) as AtlasDescription;
  if (atlas.format !== 'cozy-atlas' || atlas.version !== 2) throw new Error('atlas.json: unsupported format');
  onProgress(0.3);
  const base = await Assets.load<Texture>({
    src: `/${atlas.image}`,
    onProgress: (p: number) => onProgress(0.3 + 0.7 * p),
  });
  onProgress(1);

  const textures = new Map<string, Texture>();
  let pixels: { rgba: Uint8ClampedArray; width: number; height: number } | undefined;
  return {
    atlas,
    source: base.source,
    pixels() {
      if (pixels) return pixels;
      const { width, height } = base.source;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('no 2D canvas to read the atlas');
      context.drawImage(base.source.resource as CanvasImageSource, 0, 0);
      pixels = { rgba: context.getImageData(0, 0, width, height).data, width, height };
      return pixels;
    },
    texture(frame) {
      let texture = textures.get(frame);
      if (!texture) {
        const f = atlas.frames[frame];
        if (!f) throw new Error(`Unknown frame ${frame}`);
        texture = new Texture({ source: base.source, frame: new Rectangle(f.x, f.y, f.w, f.h) });
        textures.set(frame, texture);
      }
      return texture;
    },
    font(id) {
      const font = atlas.fonts[id];
      if (!font) throw new Error(`Unknown font ${id}`);
      return font;
    },
  };
}
