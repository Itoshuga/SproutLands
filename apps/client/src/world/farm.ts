// The field (lot 3.4): tilled soil and crops, as the server shows them (or as the player's own action is
// predicted to leave them). Soil is assembled tile by tile from its four neighbours with the pack's older
// tilled sheet (the "wide" one: a grid-aligned block, strips, a single plot, inner corners) with a few
// clods, and is drawn darker while it is wet. Crops stand on their tile at their stage, depth-sorted with everything else, and
// hop when they grow. Changes that come from the server (other players, growth) are reported, so that they
// can be seen and heard; the player's own predicted changes are shown quietly (their feedback is played
// when the action is made).
import type { Content } from '@cozy/content';
import { MODULE_SIZE, moduleKey, parseModuleKey, TILE } from '@cozy/shared';
import { Container, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { overlaps, type ViewRect } from './camera.ts';
import { soilClods, soilFrame } from './soil-tiles.ts';

export interface ShownSoil {
  readonly x: number;
  readonly y: number;
  readonly watered: boolean;
}

export interface ShownCrop {
  readonly id: string;
  readonly def: string;
  readonly x: number;
  readonly y: number;
  readonly stage: number;
  readonly ripe: boolean;
}

type Point = { readonly x: number; readonly y: number };

/** What changed in the field, from the server (another player's action, or time). */
export interface FarmEvents {
  tilled(at: Point): void;
  watered(at: Point): void;
  planted(def: string, at: Point): void;
  harvested(def: string, at: Point): void;
  grew(def: string, at: Point, ripe: boolean): void;
}

/**
 * Tints of the soil (a tint multiplies colours, nothing is smoothed). The pack's tilled soil has the very
 * colour of the new tiles' sand: dry, it is a little warmer and darker, so that a field never reads as a
 * beach; wet, it is a deep brown.
 */
const DRY = 0xe2c9ae;
const WET = 0xb09a84;
/** A crop's hop when it grows or is sown: two pixels up and back, whole pixels only. */
const HOP_MS = 240;
const HOP_PX = 2;

/** Where a crop stands, in world source pixels: bottom-centre of its tile, a pixel up (in its furrow). */
export const cropAnchor = (x: number, y: number): Point => ({ x: x * TILE + TILE / 2, y: (y + 1) * TILE - 1 });
/** The centre of a tile, in world source pixels. */
export const tileCentre = (x: number, y: number): Point => ({ x: x * TILE + TILE / 2, y: y * TILE + TILE / 2 });

interface ShownPlant {
  readonly sprite: Sprite;
  readonly at: Point;
  def: string;
  stage: number;
  ripe: boolean;
  frame: string;
  hop: number;
}

export class FarmLayer {
  /** Under everything that stands: the soil, one cached container per module. */
  readonly soil = new Container();
  events: FarmEvents | undefined;
  readonly #assets: GameAssets;
  readonly #content: Content;
  readonly #things: Container;
  readonly #reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Crops by tile ("x,y"): a crop predicted by the client and the same crop from the server are one. */
  readonly #plants = new Map<string, ShownPlant>();
  /** Soil by tile ("x,y"), wet or not. */
  #wet = new Map<string, boolean>();
  /** The soil of each module ("mx,my"), in a container cached as a texture. */
  readonly #modules = new Map<string, { container: Container; left: number; top: number }>();
  /** Modules drawn again since the last cull. */
  readonly #fresh = new Set<Container>();

  constructor(assets: GameAssets, content: Content, things: Container) {
    this.#assets = assets;
    this.#content = content;
    this.#things = things;
  }

  /** The field as the server shows it, or as predicted (`quiet`: no events, the action plays its own). */
  sync(soil: readonly ShownSoil[], crops: readonly ShownCrop[], quiet = false): void {
    const events = quiet ? undefined : this.events;
    this.#syncSoil(soil, events);
    this.#syncCrops(crops, events);
  }

  /** The crop of a tile hops (sown, grown). */
  hop(x: number, y: number): void {
    const plant = this.#plants.get(`${x},${y}`);
    if (plant && !this.#reducedMotion) plant.hop = HOP_MS;
  }

  update(frameMs: number): void {
    for (const plant of this.#plants.values()) {
      if (plant.hop <= 0) continue;
      plant.hop = Math.max(0, plant.hop - frameMs);
      const t = 1 - plant.hop / HOP_MS;
      plant.sprite.y = plant.at.y - Math.round(Math.sin(Math.PI * t) * HOP_PX);
    }
  }

  /**
   * The soil lies flat under everything, like the terrain: each module's soil is drawn once into a cached
   * texture (one sprite per module instead of two per tile: a large field costs nothing per frame), and a
   * module is drawn again only when its soil changes, or a neighbour's edge does (a tile tilled or gone
   * changes the edges around it).
   */
  #syncSoil(soil: readonly ShownSoil[], events: FarmEvents | undefined): void {
    const next = new Map(soil.map((s) => [`${s.x},${s.y}`, s.watered]));
    const dirty = new Set<string>(); // modules
    const touch = (x: number, y: number): void => {
      dirty.add(moduleKey(Math.floor(x / MODULE_SIZE), Math.floor(y / MODULE_SIZE)));
    };
    const around = (x: number, y: number): void => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) touch(x + dx, y + dy);
    };
    for (const s of soil) {
      const before = this.#wet.get(`${s.x},${s.y}`);
      if (before === undefined) {
        around(s.x, s.y);
        events?.tilled(tileCentre(s.x, s.y));
      } else if (before !== s.watered) {
        touch(s.x, s.y);
        if (s.watered) events?.watered(tileCentre(s.x, s.y));
      }
    }
    for (const key of this.#wet.keys()) {
      if (next.has(key)) continue;
      const comma = key.indexOf(',');
      around(Number(key.slice(0, comma)), Number(key.slice(comma + 1)));
    }
    this.#wet = next;
    if (dirty.size === 0) return;
    const tiles = new Map<string, ShownSoil[]>();
    for (const s of soil) {
      const key = moduleKey(Math.floor(s.x / MODULE_SIZE), Math.floor(s.y / MODULE_SIZE));
      if (!dirty.has(key)) continue;
      const list = tiles.get(key) ?? [];
      list.push(s);
      tiles.set(key, list);
    }
    const isTilled = (x: number, y: number): boolean => next.has(`${x},${y}`);
    for (const key of dirty) this.#drawModule(key, tiles.get(key) ?? [], isTilled);
  }

  /** The soil of one module, drawn into its cached texture. */
  #drawModule(key: string, tiles: readonly ShownSoil[], isTilled: (x: number, y: number) => boolean): void {
    let module = this.#modules.get(key);
    if (tiles.length === 0) {
      module?.container.destroy({ children: true });
      this.#modules.delete(key);
      return;
    }
    const at = parseModuleKey(key);
    if (!at) return;
    const left = at.mx * MODULE_SIZE * TILE;
    const top = at.my * MODULE_SIZE * TILE;
    if (module) module.container.removeChildren().forEach((child) => child.destroy());
    else {
      module = { container: new Container(), left, top };
      module.container.position.set(left, top);
      this.soil.addChild(module.container);
      this.#modules.set(key, module);
    }
    for (const tile of tiles) {
      const frame = soilFrame(isTilled, tile.x, tile.y);
      const clods = soilClods(frame, tile.x, tile.y);
      for (const layer of clods ? [frame, clods] : [frame]) {
        const sprite = new Sprite(this.#assets.texture(layer));
        sprite.position.set(tile.x * TILE - left, tile.y * TILE - top);
        sprite.tint = tile.watered ? WET : DRY;
        module.container.addChild(sprite);
      }
    }
    if (module.container.isCachedAsTexture) module.container.updateCacheTexture();
    else module.container.cacheAsTexture({ scaleMode: 'nearest', resolution: 1, antialias: false });
    this.#fresh.add(module.container);
  }

  /**
   * Only the modules whose soil lies in the prepared viewport are in the scene; one drawn again is shown for
   * a frame wherever it is, so that its cached texture is ready before it comes into view.
   */
  cull(prepared: ViewRect): void {
    const span = MODULE_SIZE * TILE;
    for (const { container, left, top } of this.#modules.values()) {
      container.visible = this.#fresh.has(container) || overlaps(prepared, left, top, span, span);
    }
    this.#fresh.clear();
  }

  #syncCrops(crops: readonly ShownCrop[], events: FarmEvents | undefined): void {
    const seen = new Set<string>();
    for (const crop of crops) {
      const tile = `${crop.x},${crop.y}`;
      const frame = this.#content.crops.get(crop.def)?.stages[crop.stage]?.sprite;
      if (!frame) continue;
      seen.add(tile);
      const at = cropAnchor(crop.x, crop.y);
      let plant = this.#plants.get(tile);
      if (!plant) {
        const sprite = new Sprite(this.#assets.texture(frame));
        const atlasFrame = this.#assets.atlas.frames[frame];
        if (atlasFrame) sprite.anchor.set(atlasFrame.pivotX / atlasFrame.w, atlasFrame.pivotY / atlasFrame.h);
        sprite.position.set(at.x, at.y);
        sprite.zIndex = at.y * 1000 + at.x;
        this.#things.addChild(sprite);
        plant = { sprite, at, def: crop.def, stage: crop.stage, ripe: crop.ripe, frame, hop: 0 };
        this.#plants.set(tile, plant);
        if (events) {
          events.planted(crop.def, at);
          this.hop(crop.x, crop.y);
        }
      } else if (plant.stage !== crop.stage || plant.def !== crop.def || plant.ripe !== crop.ripe) {
        const grew = plant.def === crop.def && crop.stage > plant.stage;
        Object.assign(plant, { def: crop.def, stage: crop.stage, ripe: crop.ripe });
        if (grew) {
          this.hop(crop.x, crop.y);
          events?.grew(crop.def, at, crop.ripe);
        }
      }
      if (plant.frame !== frame) {
        plant.sprite.texture = this.#assets.texture(frame);
        plant.frame = frame;
      }
    }
    for (const [tile, plant] of this.#plants) {
      if (seen.has(tile)) continue;
      events?.harvested(plant.def, plant.at);
      plant.sprite.destroy();
      this.#plants.delete(tile);
    }
  }

  destroy(): void {
    for (const plant of this.#plants.values()) plant.sprite.destroy();
    this.#plants.clear();
    this.#modules.clear();
    this.#fresh.clear();
    this.soil.destroy({ children: true });
  }
}
