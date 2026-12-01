// Draws an island in the world target: animated ocean, living water, terrain layers (blob-47 autotile
// over the whole island), then the tilled soil, then resources, sea decor, the dock and the moored boat, depth-sorted by their
// base. A projection of the island document only: it never changes the game state.
// Cost bounded by the view, not by the island (lot 2.6, measured on the largest planned island): the
// terrain of each module is drawn once into a cached texture and only the modules in view are drawn; things
// outside the view are skipped; the ocean tiles are reused as the camera moves, never recreated.
import type { AtlasAnimation } from '@cozy/asset-pipeline/atlas-format';
import type { Content } from '@cozy/content';
import {
  type BlobTable,
  FACING_STEP,
  type IslandDocument,
  IslandTerrain,
  isPresent,
  MODULE_SIZE,
  planTerrain,
  TERRAIN_LAYERS,
  type TerrainLayer,
  TILE,
} from '@cozy/shared';
import { AnimatedSprite, Container, Sprite, type Texture, type Ticker } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { GameStage } from '../stage.ts';
import { Camera, expandView, overlaps, type ViewRect } from './camera.ts';
import { FarmLayer } from './farm.ts';
import { ObjectLayer } from './objects.ts';
import { anchorOf, ResourceLayer } from './resources.ts';
import { WaterLife } from './water-life.ts';
import { motionReduced } from '../settings.ts';
import { terrainCacheStats } from './module-cache.ts';
import { DepthLayer } from './depth.ts';

const TILESETS: Readonly<Record<TerrainLayer, string>> = {
  ground: 'terrain.soil',
  grass: 'terrain.grass',
  darkGrass: 'terrain.grass-dark',
};

export interface IslandView {
  readonly camera: Camera;
  /** Depth-sorted layer of everything that stands on the island, by rows (characters join it). */
  readonly depth: DepthLayer;
  /** Above everything in the world: markers such as the selected tile. */
  readonly overlay: Container;
  /** The natural resources, as the server shows them. */
  readonly resources: ResourceLayer;
  /** Tilled soil and crops, as the server shows them. */
  readonly farm: FarmLayer;
  /** Placed objects (the workbench, fences, paths, signs, chests), as the server shows them. */
  readonly objects: ObjectLayer;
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
  const terrain = new IslandTerrain(island.modules);
  const camera = new Camera();
  const root = new Container();
  const ocean = new Container();
  const water = new WaterLife(terrain);
  let moored: AnimatedSprite | undefined;
  const ground = new Container();
  const depth = new DepthLayer();
  const things = depth.container;
  const overlay = new Container();
  const farm = new FarmLayer(assets, content, depth);
  const objects = new ObjectLayer(assets, content, depth);
  root.addChild(ocean, water.container, ground, farm.soil, objects.flat, things, overlay);
  // Render groups (lot 3.9). The camera moves `root` every frame: as a group of its own, that move is one
  // matrix, instead of the transforms of every tile and thing under it worked out again. The things are
  // groups by rows (depth.ts): a character that moves rebuilds its row, not the island.
  root.enableRenderGroup();
  stage.world.addChild(root);

  // Terrain, bottom layer first.
  const tables = Object.fromEntries(
    TERRAIN_LAYERS.map((layer) => {
      const blob = assets.atlas.tilesets[TILESETS[layer]]?.blob;
      if (!blob) throw new Error(`Atlas lacks the blob table of ${TILESETS[layer]}`);
      return [layer, blob];
    }),
  ) as Record<TerrainLayer, BlobTable>;
  // One chunk per module: its tiles are drawn once into a texture (static until the terrain changes).
  const chunks = new Map<string, Container>();
  for (const tile of planTerrain(terrain, tables)) {
    const key = `${Math.floor(tile.x / MODULE_SIZE)},${Math.floor(tile.y / MODULE_SIZE)}`;
    let chunk = chunks.get(key);
    if (!chunk) {
      chunk = new Container();
      chunks.set(key, chunk);
      ground.addChild(chunk);
    }
    const sprite = new Sprite(assets.texture(tile.frame));
    sprite.position.set(tile.x * TILE, tile.y * TILE);
    chunk.addChild(sprite);
  }
  const chunkSpan = MODULE_SIZE * TILE;
  const chunkList = [...chunks].map(([key, chunk]) => {
    const [mx = 0, my = 0] = key.split(',').map(Number);
    chunk.cacheAsTexture({ scaleMode: 'nearest', resolution: 1, antialias: false });
    terrainCacheStats.builds++;
    return { chunk, left: mx * chunkSpan, top: my * chunkSpan };
  });

  // Resources (as the server shows them, from the document until then) and decor, anchored at the
  // bottom-centre of their footprint.
  const resources = new ResourceLayer(assets, content, depth);
  resources.sync(
    island.resources.map((r) => ({ id: r.id, def: r.def, x: r.x, y: r.y, hits: r.hits ?? 0, present: isPresent(r) })),
  );
  for (const thing of island.decor) {
    const decor = content.decor.get(thing.def);
    if (!decor) continue;
    const at = anchorOf(thing.x, thing.y, 1);
    depth.add(anchored(assets, decor.sprite, at.x, at.y), at.y);
  }

  // Placed objects, as the document has them until the server shows them (lots 3.5 and 3.6).
  objects.sync(island.objects, true);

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
    if (!motionReduced()) boat.play();
    moored = boat;
    depth.add(boat, boat.y);
  }

  // Ocean tiles cover the view on the world grid, so the water moves with the island.
  const oceanAnimation = animationFrames(assets, 'terrain.water/flow');
  let oceanFrame = 0;
  let elapsed = 0;
  let covered = '';
  const coverOcean = (view: ViewRect): void => {
    // The drawn viewport: one tile beyond the view on every side, aligned on the grid.
    const left = Math.floor(view.left / TILE) * TILE - TILE;
    const top = Math.floor(view.top / TILE) * TILE - TILE;
    const key = `${left},${top},${view.width},${view.height}`;
    if (key === covered) return;
    covered = key;
    // How many tiles from the size of the view alone, never from its offset within a tile: the cover stays
    // whole wherever the camera stands until the next tile (one partial tile and one margin on each side).
    const columns = Math.ceil(view.width / TILE) + 3;
    const rows = Math.ceil(view.height / TILE) + 3;
    // The tiles are reused: only their number changes, on a resize.
    while (ocean.children.length < columns * rows) ocean.addChild(new Sprite(oceanAnimation.frames[oceanFrame]));
    while (ocean.children.length > columns * rows) ocean.removeChildAt(ocean.children.length - 1).destroy();
    ocean.children.forEach((child, i) =>
      child.position.set(left + (i % columns) * TILE, top + Math.floor(i / columns) * TILE),
    );
  };

  /**
   * Cached textures (terrain chunks, soil and paths) lie in the scene over the prepared viewport (one screen
   * around the view): every chunk's texture is built in the first frame, on arrival (an island has at most
   * 49 modules), none is ever built while walking, which would cost a frame. Things (resources, crops,
   * objects, characters) are sprites of the atlas, with nothing to prepare: their rows that can touch the
   * drawn viewport are drawn (depth.ts, lot 3.9).
   */
  let arrival = true;
  const cull = (view: ViewRect): void => {
    const prepared = expandView(view, view.width, view.height);
    for (const { chunk, left, top } of chunkList) {
      chunk.visible = arrival || overlaps(prepared, left, top, chunkSpan, chunkSpan);
    }
    depth.cull(view);
    farm.cull(prepared);
    objects.cull(prepared);
  };

  // The camera rests on the centre of the land.
  const land = [...terrain.landTiles()];
  camera.x = Math.round(((Math.min(...land.map((t) => t.x)) + Math.max(...land.map((t) => t.x)) + 1) * TILE) / 2);
  camera.y = Math.round(((Math.min(...land.map((t) => t.y)) + Math.max(...land.map((t) => t.y)) + 1) * TILE) / 2);

  const unsubscribe = stage.onResize((metrics) => {
    const view = camera.apply(root, metrics);
    coverOcean(view);
    cull(view);
    water.setView(view);
  });
  const tick = (ticker: Ticker): void => {
    const view = camera.apply(root, stage.metrics);
    coverOcean(view);
    cull(view);
    water.setView(view);
    water.update(ticker);
    resources.update(ticker.deltaMS);
    farm.update(ticker.deltaMS);
    objects.update(ticker.deltaMS);
    arrival = false; // the render of this first frame builds every chunk's cache
    elapsed += ticker.deltaMS;
    const next = Math.floor(elapsed / oceanAnimation.animation.frameMs) % oceanAnimation.frames.length;
    // Reduced effects (a setting that may change while playing): still water, a still boat.
    if (moored && moored.playing === motionReduced()) {
      if (moored.playing) moored.stop();
      else moored.play();
    }
    if (next !== oceanFrame && !motionReduced()) {
      oceanFrame = next;
      const texture = oceanAnimation.frames[next];
      if (texture) for (const child of ocean.children) (child as Sprite).texture = texture;
    }
  };
  stage.app.ticker.add(tick);
  return {
    camera,
    depth,
    overlay,
    resources,
    farm,
    objects,
    destroy() {
      resources.destroy();
      farm.destroy();
      objects.destroy();
      stage.app.ticker.remove(tick);
      unsubscribe();
      root.destroy({ children: true });
    },
  };
}
