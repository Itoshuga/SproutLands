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
  moduleKey,
  parseModuleKey,
  planTerrain,
  type TerrainTile,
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
import { DropLayer } from './drops.ts';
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
  /** What lies on the ground (lot 4.9), as the server shows it. */
  readonly drops: DropLayer;
  /** The land as it stands now. */
  readonly terrain: IslandTerrain;
  /** The island took a new shape (an extension, phase 4): new land fades in, shores join, decor follows. */
  reshape(modules: IslandDocument['modules'], decor: IslandDocument['decor']): void;
  destroy(): void;
}

function animationFrames(assets: GameAssets, id: string): { frames: Texture[]; animation: AtlasAnimation } {
  const animation = assets.atlas.animations[id];
  if (!animation) throw new Error(`Atlas lacks the animation ${id}`);
  return { frames: animation.frames.map((f) => assets.texture(f)), animation };
}

/** A sprite anchored by its atlas pivot at a world pixel, sorted by that pixel's row. */
export function anchored(assets: GameAssets, frame: string, x: number, y: number): Sprite {
  const sprite = new Sprite(assets.texture(frame));
  const f = assets.atlas.frames[frame];
  if (f) sprite.anchor.set(f.pivotX / f.w, f.pivotY / f.h);
  sprite.position.set(x, y);
  sprite.zIndex = y * 1000 + x;
  return sprite;
}

/** The blob tables of the terrain layers, from the atlas (the island view and the extension preview). */
export function terrainTables(assets: GameAssets): Record<TerrainLayer, BlobTable> {
  return Object.fromEntries(
    TERRAIN_LAYERS.map((layer) => {
      const blob = assets.atlas.tilesets[TILESETS[layer]]?.blob;
      if (!blob) throw new Error(`Atlas lacks the blob table of ${TILESETS[layer]}`);
      return [layer, blob];
    }),
  ) as Record<TerrainLayer, BlobTable>;
}

/** How long new land takes to fade in. */
const APPEAR_MS = 500;

export function mountIsland(
  assets: GameAssets,
  content: Content,
  stage: GameStage,
  island: IslandDocument,
): IslandView {
  let terrain = new IslandTerrain(island.modules);
  /** The modules drawn now, to tell what an extension changed. */
  let shownModules = island.modules;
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
  const tables = terrainTables(assets);
  // One chunk per module: its tiles are drawn once into a texture (static until the terrain changes). Each
  // chunk keeps the signature of its tiles: when the island changes shape (an extension, phase 4), only
  // the modules whose tiles changed are drawn again (the new one, and the shores that now join it).
  const chunkSpan = MODULE_SIZE * TILE;
  const chunks = new Map<string, { chunk: Container; left: number; top: number; signature: string }>();
  const fading: Container[] = [];
  /** Chunks drawn again since the last frame (shown once, wherever they are, so that their cache builds). */
  const fresh = new Set<Container>();
  /** Draws the modules again (all of them, or those listed), when their tiles changed. */
  const drawTerrain = (appear: boolean, only?: ReadonlySet<string>): void => {
    const tilesOf = new Map<string, TerrainTile[]>();
    for (const tile of planTerrain(terrain, tables, only)) {
      const key = `${Math.floor(tile.x / MODULE_SIZE)},${Math.floor(tile.y / MODULE_SIZE)}`;
      const list = tilesOf.get(key) ?? [];
      list.push(tile);
      tilesOf.set(key, list);
    }
    for (const [key, tiles] of tilesOf) {
      const signature = tiles.map((t) => `${t.x},${t.y},${t.frame}`).join(';');
      const known = chunks.get(key);
      if (known?.signature === signature) continue;
      const [mx = 0, my = 0] = key.split(',').map(Number);
      const chunk = known?.chunk ?? new Container();
      chunk.removeChildren().forEach((child) => child.destroy());
      for (const tile of tiles) {
        const sprite = new Sprite(assets.texture(tile.frame));
        sprite.position.set(tile.x * TILE, tile.y * TILE);
        chunk.addChild(sprite);
      }
      if (known) {
        chunk.updateCacheTexture();
        terrainCacheStats.refreshes++;
      } else {
        ground.addChild(chunk);
        chunk.cacheAsTexture({ scaleMode: 'nearest', resolution: 1, antialias: false });
        terrainCacheStats.builds++;
        // A module that has just appeared fades in (an extension), unless effects are reduced.
        if (appear && !motionReduced()) {
          chunk.alpha = 0;
          fading.push(chunk);
        }
      }
      chunks.set(key, { chunk, left: mx * chunkSpan, top: my * chunkSpan, signature });
      fresh.add(chunk);
    }
  };
  drawTerrain(false);

  // Resources (as the server shows them, from the document until then) and decor, anchored at the
  // bottom-centre of their footprint.
  const resources = new ResourceLayer(assets, content, depth);
  resources.sync(
    island.resources.map((r) => ({ id: r.id, def: r.def, x: r.x, y: r.y, hits: r.hits ?? 0, present: isPresent(r) })),
  );
  const decorShown = new Map<string, Sprite>();
  const showDecor = (list: IslandDocument['decor']): void => {
    const keep = new Set(list.map((d) => d.id));
    for (const [id, sprite] of decorShown) {
      if (keep.has(id)) continue;
      sprite.destroy();
      decorShown.delete(id);
    }
    for (const thing of list) {
      const decor = content.decor.get(thing.def);
      if (!decor || decorShown.has(thing.id)) continue;
      const at = anchorOf(thing.x, thing.y, 1);
      const sprite = anchored(assets, decor.sprite, at.x, at.y);
      depth.add(sprite, at.y);
      decorShown.set(thing.id, sprite);
    }
  };
  showDecor(island.decor);

  // Placed objects, as the document has them until the server shows them (lots 3.5 and 3.6).
  objects.sync(island.objects, true);
  // What lies on the ground, as the document has it until the server shows it: found there, lying still.
  const drops = new DropLayer(assets, content, depth);
  drops.sync(
    island.drops.map((d) => ({ id: d.id, item: d.item, qty: d.qty, x: d.x, y: d.y, ox: d.x, oy: d.y, delay: 0 })),
    true,
  );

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
    for (const { chunk, left, top } of chunks.values()) {
      // A chunk drawn again since the last frame is shown once wherever it is: its cache is built then.
      chunk.visible = arrival || fresh.has(chunk) || overlaps(prepared, left, top, chunkSpan, chunkSpan);
    }
    fresh.clear();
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
  // Work left by a change of shape (reshape), a step per frame.
  const joining = new Set<string>();
  const foamToRedo = new Set<string>();
  const JOINING_PER_FRAME = 4;
  const reshapeStep = (): void => {
    if (joining.size > 0) {
      const batch = new Set([...joining].slice(0, JOINING_PER_FRAME));
      for (const key of batch) joining.delete(key);
      drawTerrain(true, batch);
    } else if (foamToRedo.size > 0) {
      water.reshape(terrain, foamToRedo);
      foamToRedo.clear();
    }
  };

  const tick = (ticker: Ticker): void => {
    reshapeStep();
    const view = camera.apply(root, stage.metrics);
    coverOcean(view);
    cull(view);
    water.setView(view);
    water.update(ticker);
    resources.update(ticker.deltaMS);
    farm.update(ticker.deltaMS);
    objects.update(ticker.deltaMS);
    drops.update(ticker.deltaMS);
    arrival = false; // the render of this first frame builds every chunk's cache
    // New land fades in over half a second.
    for (let i = fading.length - 1; i >= 0; i--) {
      const chunk = fading[i];
      if (!chunk) continue;
      chunk.alpha = Math.min(1, chunk.alpha + ticker.deltaMS / APPEAR_MS);
      if (chunk.alpha >= 1) fading.splice(i, 1);
    }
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
    drops,
    get terrain() {
      return terrain;
    },
    reshape(modules, decor) {
      // The island changed shape (an extension): its terrain, the shores and their foam, the sea decor. Only
      // the modules that changed and their neighbours are planned again (a tile's frame looks at the eight
      // around it): the island around stays as it was drawn.
      const changed = Object.keys(modules).filter((key) => {
        const before = shownModules[key]?.terrain;
        const after = modules[key]?.terrain;
        return !before || !after || TERRAIN_LAYERS.some((layer) => before[layer] !== after[layer]);
      });
      const around = new Set<string>();
      for (const key of changed) {
        const at = parseModuleKey(key);
        if (!at) continue;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) around.add(moduleKey(at.mx + dx, at.my + dy));
      }
      const added = new Set(Object.keys(modules).filter((key) => !shownModules[key]));
      shownModules = modules;
      terrain = new IslandTerrain(modules, terrain);
      // At once: the new land (it fades in) and the decor. Then, over the next frames, the neighbours that
      // now join it (a few modules a frame), and last the foam of their shores: no frame does it all.
      drawTerrain(true, added);
      for (const key of around) if (!added.has(key) && modules[key]) joining.add(key);
      for (const key of around) foamToRedo.add(key);
      for (const [key, known] of chunks) {
        if (modules[key]) continue; // a module gone (a restore): its drawing goes too
        known.chunk.destroy({ children: true });
        chunks.delete(key);
      }
      showDecor(decor);
    },
    destroy() {
      resources.destroy();
      farm.destroy();
      objects.destroy();
      drops.destroy();
      stage.app.ticker.remove(tick);
      unsubscribe();
      root.destroy({ children: true });
    },
  };
}
