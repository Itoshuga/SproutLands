// Draws an island in the world target: animated ocean, living water, terrain layers (blob-47 autotile
// over the whole island), then resources, sea decor, the dock and the moored boat, depth-sorted by their
// base. A projection of the island document only: it never changes the game state.
import type { AtlasAnimation } from '@cozy/asset-pipeline/atlas-format';
import type { Content } from '@cozy/content';
import {
  type BlobTable,
  FACING_STEP,
  type IslandDocument,
  IslandTerrain,
  planTerrain,
  TERRAIN_LAYERS,
  type TerrainLayer,
  TILE,
} from '@cozy/shared';
import { AnimatedSprite, Container, Sprite, type Texture, type Ticker } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { GameStage } from '../stage.ts';
import { Camera, type ViewRect } from './camera.ts';
import { WaterLife } from './water-life.ts';

const TILESETS: Readonly<Record<TerrainLayer, string>> = {
  ground: 'terrain.soil',
  grass: 'terrain.grass',
  darkGrass: 'terrain.grass-dark',
};
/** Things stand slightly above the bottom of their tile, where the eye reads "on the ground". */
const BASE_INSET = 3;

export interface IslandView {
  readonly camera: Camera;
  /** Depth-sorted layer of everything that stands on the island (characters join it). */
  readonly things: Container;
  /** Above everything in the world: markers such as the selected tile. */
  readonly overlay: Container;
  destroy(): void;
}

function animationFrames(assets: GameAssets, id: string): { frames: Texture[]; animation: AtlasAnimation } {
  const animation = assets.atlas.animations[id];
  if (!animation) throw new Error(`Atlas lacks the animation ${id}`);
  return { frames: animation.frames.map((f) => assets.texture(f)), animation };
}

/** A sprite anchored by its atlas pivot at a world pixel, sorted by that pixel's row. */
function anchored(assets: GameAssets, frame: string, x: number, y: number): Sprite {
  const sprite = new Sprite(assets.texture(frame));
  const f = assets.atlas.frames[frame];
  if (f) sprite.anchor.set(f.pivotX / f.w, f.pivotY / f.h);
  sprite.position.set(x, y);
  sprite.zIndex = y * 1000 + x;
  return sprite;
}

export function mountIsland(
  assets: GameAssets,
  content: Content,
  stage: GameStage,
  island: IslandDocument,
): IslandView {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const terrain = new IslandTerrain(island.modules);
  const camera = new Camera();
  const root = new Container();
  const ocean = new Container();
  const water = new WaterLife(terrain, reducedMotion);
  const ground = new Container();
  const things = new Container();
  things.sortableChildren = true;
  const overlay = new Container();
  root.addChild(ocean, water.container, ground, things, overlay);
  stage.world.addChild(root);

  // Terrain, bottom layer first.
  const tables = Object.fromEntries(
    TERRAIN_LAYERS.map((layer) => {
      const blob = assets.atlas.tilesets[TILESETS[layer]]?.blob;
      if (!blob) throw new Error(`Atlas lacks the blob table of ${TILESETS[layer]}`);
      return [layer, blob];
    }),
  ) as Record<TerrainLayer, BlobTable>;
  for (const tile of planTerrain(terrain, tables)) {
    const sprite = new Sprite(assets.texture(tile.frame));
    sprite.position.set(tile.x * TILE, tile.y * TILE);
    ground.addChild(sprite);
  }

  // Resources and decor, anchored at the bottom-centre of their footprint.
  const place = (x: number, y: number, sprite: string, width: number): void => {
    things.addChild(anchored(assets, sprite, x * TILE + (width * TILE) / 2, (y + 1) * TILE - BASE_INSET));
  };
  for (const thing of island.resources) {
    const resource = content.resources.get(thing.def);
    if (resource) place(thing.x, thing.y, resource.sprite, resource.footprint.width);
  }
  for (const thing of island.decor) {
    const decor = content.decor.get(thing.def);
    if (decor) place(thing.x, thing.y, decor.sprite, 1);
  }

  // Dock: the pier starts on the first water tile beyond the dock tile; the boat waits beside its end.
  const [fx] = FACING_STEP[island.dock.facing];
  if (fx !== 0) {
    const pierLeft = fx > 0 ? (island.dock.x + 1) * TILE : (island.dock.x - 2) * TILE;
    const pier = new Sprite(assets.texture('sea.dock/pier'));
    pier.position.set(pierLeft, island.dock.y * TILE);
    ground.addChild(pier); // flat: characters walk on it, so it lies under them
    const { frames, animation } = animationFrames(assets, 'sea.boat/moored');
    const boat = new AnimatedSprite(frames);
    boat.anchor.set(0.5, 0.5);
    // The rope leaves the boat's left end: moor it below the pier, rope towards the post.
    boat.position.set(pierLeft + 2 * TILE + 6, (island.dock.y + 1) * TILE + 6);
    boat.zIndex = boat.y * 1000;
    boat.animationSpeed = 1000 / 60 / animation.frameMs;
    if (!reducedMotion) boat.play();
    things.addChild(boat);
  }

  // Ocean tiles cover the view on the world grid, so the water moves with the island.
  const oceanAnimation = animationFrames(assets, 'terrain.water/flow');
  let oceanFrame = 0;
  let elapsed = 0;
  let covered = '';
  const coverOcean = (view: ViewRect): void => {
    const left = Math.floor(view.left / TILE) * TILE;
    const top = Math.floor(view.top / TILE) * TILE;
    const key = `${left},${top},${view.width},${view.height}`;
    if (key === covered) return;
    covered = key;
    ocean.removeChildren().forEach((child) => child.destroy());
    for (let y = top; y < view.top + view.height; y += TILE) {
      for (let x = left; x < view.left + view.width; x += TILE) {
        const sprite = new Sprite(oceanAnimation.frames[oceanFrame]);
        sprite.position.set(x, y);
        ocean.addChild(sprite);
      }
    }
  };

  // The camera rests on the centre of the land.
  const land = [...terrain.landTiles()];
  camera.x = Math.round(((Math.min(...land.map((t) => t.x)) + Math.max(...land.map((t) => t.x)) + 1) * TILE) / 2);
  camera.y = Math.round(((Math.min(...land.map((t) => t.y)) + Math.max(...land.map((t) => t.y)) + 1) * TILE) / 2);

  const unsubscribe = stage.onResize((metrics) => {
    const view = camera.apply(root, metrics);
    coverOcean(view);
    water.setView(view);
  });
  const tick = (ticker: Ticker): void => {
    const view = camera.apply(root, stage.metrics);
    coverOcean(view);
    water.setView(view);
    water.update(ticker);
    elapsed += ticker.deltaMS;
    const next = Math.floor(elapsed / oceanAnimation.animation.frameMs) % oceanAnimation.frames.length;
    if (next !== oceanFrame && !reducedMotion) {
      oceanFrame = next;
      const texture = oceanAnimation.frames[next];
      if (texture) for (const child of ocean.children) (child as Sprite).texture = texture;
    }
  };
  stage.app.ticker.add(tick);
  return {
    camera,
    things,
    overlay,
    destroy() {
      stage.app.ticker.remove(tick);
      unsubscribe();
      root.destroy({ children: true });
    },
  };
}
