// Animated ocean covering the visible world: the backdrop of the menus until the island is drawn (lot 2.2).
import type { AtlasAnimation } from '@cozy/asset-pipeline/atlas-format';
import { Container, Sprite, type Texture } from 'pixi.js';
import type { GameAssets } from './assets.ts';
import type { GameStage } from './stage.ts';

const TILE = 16;

export function mountOcean(assets: GameAssets, stage: GameStage): () => void {
  const animation: AtlasAnimation | undefined = assets.atlas.animations['terrain.water/flow'];
  if (!animation) throw new Error('Atlas lacks terrain.water/flow');
  const frames: Texture[] = animation.frames.map((f) => assets.texture(f));
  const layer = new Container();
  stage.world.addChild(layer);
  let elapsed = 0;
  let current = 0;

  const unsubscribe = stage.onResize(({ worldWidth, worldHeight }) => {
    layer.removeChildren().forEach((child) => child.destroy());
    for (let y = 0; y < worldHeight; y += TILE) {
      for (let x = 0; x < worldWidth; x += TILE) {
        const sprite = new Sprite(frames[current]);
        sprite.position.set(x, y);
        layer.addChild(sprite);
      }
    }
  });
  const tick = (ticker: { deltaMS: number }): void => {
    elapsed += ticker.deltaMS;
    const next = Math.floor(elapsed / animation.frameMs) % frames.length;
    if (next === current) return;
    current = next;
    const texture = frames[current];
    if (texture) for (const child of layer.children) (child as Sprite).texture = texture;
  };
  stage.app.ticker.add(tick);
  return () => {
    stage.app.ticker.remove(tick);
    unsubscribe();
    layer.destroy({ children: true });
  };
}
