import {
  AnimatedSprite,
  Application,
  Assets,
  Container,
  Rectangle,
  Sprite,
  Texture,
  TextureStyle,
  UPDATE_PRIORITY,
  VERSION,
} from 'pixi.js';
import type { AtlasDescription } from '@cozy/asset-pipeline/atlas-format';
import { measureFrames, SimClock, webglRenderer, work } from './harness.ts';
import { mountCanvasInventory } from './ui-canvas.ts';
import { type MountedUi, mountDomInventory } from './ui-dom.ts';
import { createInventory, loadPixelFont } from './ui-model.ts';
import { cameraCentre, createEntities, readParams, stepEntities, terrainPlan, TREES } from './plan.ts';

const { zoom, entities: entityCount, lowRes, ui: uiParam } = readParams();
// Low-resolution mode: the canvas holds one pixel per source pixel and the browser enlarges it by `zoom`
// with nearest-neighbour sampling. Same image (the camera already snaps to source pixels, ADR 0005), but
// the GPU fills zoom² times fewer pixels.
const scale = lowRes ? 1 : zoom;
const clock = new SimClock();

async function main(): Promise<void> {
  TextureStyle.defaultOptions.scaleMode = 'nearest';
  if (lowRes && uiParam === 'canvas') throw new Error('lowres=1 does not support the canvas UI in this spike');
  const app = new Application();
  await app.init({
    ...(lowRes
      ? { width: Math.ceil(window.innerWidth / zoom), height: Math.ceil(window.innerHeight / zoom) }
      : { resizeTo: window }),
    antialias: false,
    roundPixels: true,
    background: '#000000',
    preference: 'webgl',
  });
  if (lowRes) {
    app.canvas.style.width = `${app.screen.width * zoom}px`;
    app.canvas.style.height = `${app.screen.height * zoom}px`;
    app.canvas.style.imageRendering = 'pixelated';
  }
  document.body.appendChild(app.canvas);

  const atlas = (await (await fetch('/atlas.json')).json()) as AtlasDescription;
  const base = await Assets.load<Texture>(`/${atlas.image}`);
  const textures = new Map<string, Texture>();
  const texture = (id: string): Texture => {
    let t = textures.get(id);
    if (!t) {
      const f = atlas.frames[id];
      if (!f) throw new Error(`Unknown frame ${id}`);
      t = new Texture({ source: base.source, frame: new Rectangle(f.x, f.y, f.w, f.h) });
      textures.set(id, t);
    }
    return t;
  };
  const anchorOf = (id: string): [number, number] => {
    const f = atlas.frames[id];
    return f ? [f.pivotX / f.w, f.pivotY / f.h] : [0, 0];
  };
  // Built once per animation and reused: switching animations must not allocate (no GC spikes).
  const animations = new Map<string, { frames: Texture[]; speed: number }>();
  const animation = (key: string): { frames: Texture[]; speed: number } => {
    let cached = animations.get(key);
    if (!cached) {
      const anim = atlas.animations[key];
      if (!anim) throw new Error(`Unknown animation ${key}`);
      // AnimatedSprite advances `speed` frames per 60 Hz tick, scaled by the ticker's delta.
      cached = { frames: anim.frames.map(texture), speed: 1000 / 60 / anim.frameMs };
      animations.set(key, cached);
    }
    return cached;
  };

  const world = new Container();
  world.scale.set(scale);
  app.stage.addChild(world);

  const { water, land } = terrainPlan(atlas);
  const waterAnim = animation('terrain.water/flow');
  const waterLayer = new Container();
  for (const cell of water) {
    const sprite = new AnimatedSprite(waterAnim.frames);
    sprite.animationSpeed = waterAnim.speed;
    sprite.position.set(cell.x, cell.y);
    sprite.play();
    waterLayer.addChild(sprite);
  }
  const landLayer = new Container();
  for (const tile of land) {
    const sprite = new Sprite(texture(tile.frame));
    sprite.position.set(tile.x, tile.y);
    landLayer.addChild(sprite);
  }
  const actors = new Container();
  actors.sortableChildren = true;
  for (const tree of TREES) {
    const sprite = new Sprite(texture('nature.tree/static/0'));
    sprite.anchor.set(...anchorOf('nature.tree/static/0'));
    sprite.position.set(tree.x, tree.y);
    sprite.zIndex = tree.y;
    actors.addChild(sprite);
  }
  world.addChild(waterLayer, landLayer, actors);

  const { ui: uiMode, uiScale } = readParams();
  let ui: MountedUi | undefined;
  if (uiMode !== 'none') {
    await loadPixelFont('SproutPixel');
    const model = createInventory(atlas);
    ui =
      uiMode === 'dom'
        ? await mountDomInventory(atlas, model, uiScale, 'SproutPixel')
        : mountCanvasInventory(app, texture, model, uiScale, 'SproutPixel');
  }

  const entities = createEntities(entityCount);
  const [ax, ay] = anchorOf('character.player/walk.down/0');
  const current: string[] = [];
  const sprites = entities.map(() => {
    const sprite = new AnimatedSprite([texture('character.player/walk.down/0')]);
    sprite.anchor.set(ax, ay);
    actors.addChild(sprite);
    return sprite;
  });

  window.spike = {
    engine: `pixi.js ${VERSION}`,
    zoom,
    entities: entityCount,
    renderer: webglRenderer(),
    setFrozen: (frozen) => clock.setFrozen(frozen),
    measure: measureFrames,
    ...(ui ? { ui } : {}),
  };

  // The application renders at LOW priority: bracket everything from INTERACTION to UTILITY.
  app.ticker.add(work.start, undefined, UPDATE_PRIORITY.INTERACTION);
  app.ticker.add(work.end, undefined, UPDATE_PRIORITY.UTILITY);
  app.ticker.add((ticker) => {
    const dt = clock.advance(ticker.deltaMS);
    stepEntities(entities, dt);
    entities.forEach((e, i) => {
      const sprite = sprites[i];
      if (!sprite) return;
      sprite.position.set(Math.round(e.x), Math.round(e.y)); // ADR 0005: snap to source pixels
      sprite.zIndex = Math.round(e.y);
      if (current[i] !== e.animation) {
        const anim = animation(e.animation);
        sprite.textures = anim.frames;
        sprite.animationSpeed = anim.speed;
        sprite.play();
        current[i] = e.animation;
      }
    });
    const centre = cameraCentre(clock.timeMs);
    // Top-left of the view in source pixels, rounded so every source pixel covers exactly zoom x zoom screen pixels.
    const left = Math.round(centre.x - app.screen.width / scale / 2);
    const top = Math.round(centre.y - app.screen.height / scale / 2);
    world.position.set(-left * scale, -top * scale);
  });
}

main().catch((error: unknown) => {
  document.body.textContent = `Spike failed: ${error instanceof Error ? error.message : String(error)}`;
});
