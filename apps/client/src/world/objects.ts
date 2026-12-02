// Placed objects (lots 3.5 and 3.6): the workbench, and what players place: fences joined to their
// neighbours, paved paths, signs and chests. Objects that stand are depth-sorted with everything else;
// paths lie flat under them, drawn once per module (module-cache.ts). An object is shown by its definition
// and its tile, not its identifier: the one the player's action predicts and the one the server then
// confirms (under another identifier) are the same on screen. Changes that come from the server (other
// players) are reported, so that they can be seen and heard. A ghost shows where the held object would go.
// A house (lot 4.6) is composed of parts at several depths (house-view.ts): its floor lies with the paths.
import type { Content, ObjectLook } from '@cozy/content';
import { blobMaskAt, TILE } from '@cozy/shared';
import { AnimatedSprite, type Container, Sprite } from 'pixi.js';
import { HouseView } from './house-view.ts';
import type { GameAssets } from '../assets.ts';
import type { ViewRect } from './camera.ts';
import { ModuleCache, moduleOf } from './module-cache.ts';
import { anchorOf } from './resources.ts';
import { motionReduced } from '../settings.ts';
import type { DepthLayer } from './depth.ts';

export interface ShownObject {
  readonly id: string;
  readonly def: string;
  readonly x: number;
  readonly y: number;
  /** Someone has it open (a chest): its lid is up for everyone. */
  readonly open?: boolean;
}

type Point = { readonly x: number; readonly y: number };

/** What changed among the objects, from the server (another player placed or took one). */
export interface ObjectEvents {
  placed(def: string, at: Point): void;
  removed(def: string, at: Point): void;
  /** A house's door starts opening or closing (someone at it), at the door's foot. */
  door?(opening: boolean, at: Point): void;
}

interface Kind {
  readonly look: ObjectLook;
  readonly width: number;
  readonly depth: number;
}

interface Standing {
  readonly object: ShownObject;
  readonly sprite: Sprite;
  readonly at: Point;
  hop: number;
  open: boolean;
}

/** A chest's lid: the timing of its animation in the atlas (objects.chest/open). */
const CHEST_FRAME_MS = 60;
/** A placed object hops when it appears: two pixels up and back, whole pixels only. */
const HOP_MS = 200;
const GHOST_VALID = { alpha: 0.7, tint: 0xffffff } as const;
/** Not there: fainter, and reddened (the fainter look says it without the colour). */
const GHOST_INVALID = { alpha: 0.35, tint: 0xff9a8a } as const;
/** An object lifted in build mode, in its place while it is carried. */
const LIFTED_ALPHA = 0.4;

const keyOf = (o: { def: string; x: number; y: number }): string => `${o.def}@${o.x},${o.y}`;

export class ObjectLayer {
  /** Paths: under everything that stands. */
  readonly flat: Container;
  events: ObjectEvents | undefined;
  readonly #assets: GameAssets;
  readonly #content: Content;
  readonly #depth: DepthLayer;
  readonly #cache = new ModuleCache();
  /** Reduced visual effects, as the settings say now (lot 3.8). */
  get #reducedMotion(): boolean {
    return motionReduced();
  }
  readonly #standing = new Map<string, Standing>();
  /** Flat objects (paths) by tile key, and objects of every kind by key. */
  #flat = new Map<string, ShownObject>();
  /** Flat sprites (rugs, lot 4.5), by tile key: drawn with the paths, under everything that stands. */
  #laid = new Map<string, ShownObject>();
  #all = new Map<string, ShownObject>();
  #ids = new Map<string, string>();
  #ghost: Container | undefined;
  /** Houses by object key: their parts stand at several depths (lot 4.6). */
  readonly #houses = new Map<string, HouseView>();
  /** Build mode: roofs let what is inside be seen. */
  #building = false;
  #ghostKey = '';
  /** The object lifted in build mode (lot 4.4): still standing for everyone, faded here while carried. */
  #lifted: string | undefined;

  constructor(assets: GameAssets, content: Content, depth: DepthLayer) {
    this.#assets = assets;
    this.#content = content;
    this.#depth = depth;
    this.flat = this.#cache.container;
  }

  /** The objects as the server shows them, or as predicted (`quiet`: no events, the action plays its own). */
  sync(objects: readonly ShownObject[], quiet = false): void {
    const events = quiet ? undefined : this.events;
    const next = new Map(objects.map((o) => [keyOf(o), o]));
    this.#ids = new Map(objects.map((o) => [o.id, keyOf(o)]));
    const before = this.#all;
    this.#all = next;
    const added = [...next.values()].filter((o) => !before.has(keyOf(o)));
    const gone = [...before.values()].filter((o) => !next.has(keyOf(o)));
    this.#lids(next);
    if (added.length === 0 && gone.length === 0) return;
    // Paths: the modules around every path added or gone are drawn again.
    const dirtyModules = new Set<string>();
    const connected = new Set<string>(); // defs joined to neighbours whose tiles changed
    for (const object of [...added, ...gone]) {
      const kind = this.#kind(object.def);
      if (!kind) continue;
      if (kind.look.kind === 'blob') {
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) dirtyModules.add(moduleOf(object.x + dx, object.y + dy));
      }
      if (kind.look.kind === 'flat') dirtyModules.add(moduleOf(object.x, object.y));
      if (kind.look.kind === 'connected') connected.add(object.def);
      for (const key of this.#houseModules(object)) dirtyModules.add(key);
    }
    this.#flat = new Map(
      [...next.values()].filter((o) => this.#kind(o.def)?.look.kind === 'blob').map((o) => [`${o.x},${o.y}`, o]),
    );
    this.#laid = new Map(
      [...next.values()].filter((o) => this.#kind(o.def)?.look.kind === 'flat').map((o) => [`${o.x},${o.y}`, o]),
    );
    for (const object of gone) {
      const house = this.#houses.get(keyOf(object));
      if (house) {
        house.destroy();
        this.#houses.delete(keyOf(object));
      }
      const shown = this.#standing.get(keyOf(object));
      if (shown) {
        shown.sprite.destroy();
        this.#standing.delete(keyOf(object));
      }
      // Moved by someone (lot 4.4), not taken: no chips where it was, it hops where it is set down.
      if (!this.#ids.has(object.id)) events?.removed(object.def, this.#anchor(object));
    }
    for (const object of added) {
      const kind = this.#kind(object.def);
      if (!kind || kind.look.kind === 'blob' || kind.look.kind === 'flat') {
        events?.placed(object.def, this.#anchor(object));
        continue;
      }
      const house = this.#house(object);
      if (house) {
        this.#depth.add(house.back, house.backBase, 2 * TILE);
        this.#depth.add(house.front, house.frontBase, house.frontReach);
        this.#houses.set(keyOf(object), house);
        events?.placed(object.def, this.#anchor(object));
        continue;
      }
      const sprite = this.#sprite(object, kind);
      this.#depth.add(sprite, this.#baseY(object, kind));
      this.#standing.set(keyOf(object), { object, sprite, at: { x: sprite.x, y: sprite.y }, hop: 0, open: false });
      if (events) {
        events.placed(object.def, this.#anchor(object));
        this.hop(object.id);
      }
    }
    // Fences: every one of a changed kind takes the tile its neighbours call for (a handful per island).
    for (const shown of this.#standing.values()) {
      const kind = this.#kind(shown.object.def);
      if (kind?.look.kind === 'connected' && connected.has(shown.object.def)) {
        shown.sprite.texture = this.#assets.texture(this.#connectedFrame(shown.object, kind.look));
      }
    }
    for (const key of dirtyModules) this.#drawModule(key);
    this.#lids(next);
    if (this.#lifted) this.#fadeLifted();
  }

  /** Chests open or close as someone opens or closes them: the lid plays forward, or back. */
  #lids(objects: ReadonlyMap<string, ShownObject>): void {
    for (const [key, object] of objects) {
      const shown = this.#standing.get(key);
      const open = object.open ?? false;
      if (!shown || !(shown.sprite instanceof AnimatedSprite) || shown.open === open) continue;
      shown.open = open;
      const lid = shown.sprite;
      const last = lid.totalFrames - 1;
      if (this.#reducedMotion) {
        lid.gotoAndStop(open ? last : 0);
        continue;
      }
      lid.loop = false;
      lid.animationSpeed = (open ? 1 : -1) * (1000 / 60 / CHEST_FRAME_MS);
      lid.gotoAndPlay(open ? Math.max(0, lid.currentFrame) : Math.min(last, lid.currentFrame));
    }
  }

  /** Where an object stands (its anchor), for effects. */
  position(id: string): Point | undefined {
    const key = this.#ids.get(id);
    const object = key ? this.#all.get(key) : undefined;
    return object && this.#anchor(object);
  }

  /** Fades the object lifted in build mode (`undefined`: none); it stays in its place until it is set down. */
  lift(id: string | undefined): void {
    // What lies on the floor is drawn with its module: the modules of the one lifted and the one put back
    // (a house's floor too).
    const floorModules = [this.#lifted, id]
      .map((one) => (one ? this.#ids.get(one) : undefined))
      .map((key) => (key ? this.#all.get(key) : undefined))
      .filter((o): o is ShownObject => o !== undefined)
      .flatMap((o) => (this.#isFloor(o.def) ? [moduleOf(o.x, o.y)] : this.#houseModules(o)));
    this.#lifted = id;
    this.#fadeLifted();
    for (const key of new Set(floorModules)) this.#drawModule(key);
  }

  #isFloor(def: string): boolean {
    const look = this.#kind(def)?.look.kind;
    return look === 'blob' || look === 'flat';
  }

  #fadeLifted(): void {
    const lifted = this.#lifted && this.#ids.get(this.#lifted);
    for (const [key, shown] of this.#standing) shown.sprite.alpha = key === lifted ? LIFTED_ALPHA : 1;
    for (const [key, house] of this.#houses) house.alpha = key === lifted ? LIFTED_ALPHA : 1;
  }

  /** The view of a house object, or undefined for anything else. */
  #house(object: ShownObject): HouseView | undefined {
    const placeable = this.#content.objects.get(object.def);
    if (placeable?.look.kind !== 'house' || !placeable.house) return undefined;
    return new HouseView(this.#assets, {
      x: object.x,
      y: object.y,
      width: placeable.footprint.width,
      depth: placeable.footprint.height,
      door: placeable.house.door,
      look: placeable.look,
    });
  }

  /** The modules a house's floor and side walls lie in (none for anything else). */
  #houseModules(object: ShownObject): string[] {
    const placeable = this.#content.objects.get(object.def);
    if (placeable?.look.kind !== 'house') return [];
    const { width, height } = placeable.footprint;
    const keys = new Set<string>();
    for (let dy = 0; dy < height; dy++)
      for (let dx = -1; dx <= width; dx++) keys.add(moduleOf(object.x + dx, object.y - dy));
    return [...keys];
  }

  /**
   * Where the player and every character stand (feet, world pixels), each frame: the roofs fade away over
   * the player inside, doors open for whoever stands at them.
   */
  observe(viewer: Point | undefined, feet: readonly Point[]): void {
    const tile = (p: Point): Point => ({ x: Math.floor(p.x / TILE), y: Math.floor((p.y - 1) / TILE) });
    const at = viewer && tile(viewer);
    const tiles = feet.map(tile);
    for (const house of this.#houses.values()) {
      const opening = house.observe(at, tiles, this.#building);
      if (opening === undefined) continue;
      const { x, y, door } = house.shape;
      this.events?.door?.(opening, { x: (x + door) * TILE + TILE / 2, y: (y + 1) * TILE });
    }
  }

  /** Whether a character standing there (feet, world pixels) is hidden under a roof: its name is too. */
  covered(x: number, y: number): boolean {
    const tx = Math.floor(x / TILE);
    const ty = Math.floor((y - 1) / TILE);
    for (const house of this.#houses.values()) if (house.roofShown && house.covers(tx, ty)) return true;
    return false;
  }

  /** For the development probe: each house, where it stands, its roof and its door. */
  houseStates(): { x: number; y: number; roof: number; door: 'open' | 'shut' | 'moving' }[] {
    return [...this.#houses.values()].map((house) => ({ x: house.shape.x, y: house.shape.y, ...house.state }));
  }

  /** In build mode, roofs let the furniture inside be seen. */
  seeThroughRoofs(building: boolean): void {
    this.#building = building;
  }

  /** An object appears with a little hop. */
  hop(id: string): void {
    const key = this.#ids.get(id);
    const shown = key ? this.#standing.get(key) : undefined;
    if (shown && !this.#reducedMotion) shown.hop = HOP_MS;
  }

  /**
   * The ghost of the held object at a tile, solid enough when it can go there, faint and reddened when it
   * cannot; `def` undefined hides it.
   */
  preview(def: string | undefined, x = 0, y = 0, valid = true): void {
    const kind = def ? this.#kind(def) : undefined;
    if (!def || !kind) {
      if (this.#ghost) this.#ghost.visible = false;
      return;
    }
    const key = `${def}@${x},${y}:${valid}`;
    if (this.#ghost && key === this.#ghostKey) {
      this.#ghost.visible = true;
      return;
    }
    this.#ghostKey = key;
    this.#ghost?.destroy({ children: true });
    const object = { id: 'ghost', def, x, y };
    const house = this.#house(object);
    if (house) {
      // A house's ghost: the house whole, drawn as one picture so that it fades as one.
      const ghost = house.ghost();
      house.destroy();
      ghost.zIndex = (y + 1) * TILE * 1000 + 999;
      ghost.cacheAsTexture({ scaleMode: 'nearest', resolution: 1, antialias: false });
      const style = valid ? GHOST_VALID : GHOST_INVALID;
      ghost.alpha = style.alpha;
      ghost.tint = style.tint;
      this.#ghost = ghost;
      this.#depth.add(ghost, (y + 1) * TILE, (kind.depth + 3) * TILE);
      return;
    }
    this.#ghost =
      kind.look.kind === 'blob'
        ? this.#flatSprite(
            object,
            kind.look.tileset,
            (tx, ty) => (tx === x && ty === y) || this.#flat.has(`${tx},${ty}`),
          )
        : this.#sprite(object, kind, true);
    const style = valid ? GHOST_VALID : GHOST_INVALID;
    this.#ghost.alpha = style.alpha;
    this.#ghost.tint = style.tint;
    this.#depth.add(this.#ghost, this.#baseY(object, kind));
  }

  update(frameMs: number): void {
    for (const house of this.#houses.values()) house.update(frameMs, this.#reducedMotion);
    for (const shown of this.#standing.values()) {
      if (shown.hop <= 0) continue;
      shown.hop = Math.max(0, shown.hop - frameMs);
      const t = 1 - shown.hop / HOP_MS;
      shown.sprite.y = shown.at.y - Math.round(Math.sin(Math.PI * t) * 2);
    }
  }

  cull(prepared: ViewRect): void {
    this.#cache.cull(prepared);
  }

  #kind(def: string): Kind | undefined {
    const station = this.#content.stations.get(def);
    if (station)
      return {
        look: { kind: 'sprite', sprite: station.sprite },
        width: station.footprint.width,
        depth: station.footprint.height,
      };
    const object = this.#content.objects.get(def);
    return object && { look: object.look, width: object.footprint.width, depth: object.footprint.height };
  }

  /** The anchor of an object: the bottom centre of its footprint. */
  #anchor(object: ShownObject): Point {
    return anchorOf(object.x, object.y, this.#kind(object.def)?.width ?? 1);
  }

  /** The row an object is sorted by: its base (a joined tile's bottom edge, or its anchor). */
  #baseY(object: ShownObject, kind: Kind): number {
    return kind.look.kind === 'connected' ? (object.y + 1) * TILE - 1 : anchorOf(object.x, object.y, kind.width).y;
  }

  /** A standing object's sprite: anchored by its pivot, or a joined tile, depth-sorted by its base. */
  #sprite(object: ShownObject, kind: Kind, ghost = false): Sprite {
    const look = kind.look;
    if (look.kind === 'connected') {
      const sprite = new Sprite(this.#assets.texture(this.#connectedFrame(object, look, ghost)));
      sprite.position.set(object.x * TILE, object.y * TILE);
      sprite.zIndex = ((object.y + 1) * TILE - 1) * 1000 + object.x * TILE + TILE / 2;
      return sprite;
    }
    const frames =
      look.kind === 'chest'
        ? (this.#assets.atlas.animations[look.animation]?.frames ?? [])
        : look.kind === 'sprite' || look.kind === 'flat'
          ? [look.sprite]
          : [];
    const sprite =
      look.kind === 'chest' ? new AnimatedSprite(frames.map((f) => this.#assets.texture(f))) : new Sprite();
    if (look.kind !== 'chest' && frames[0]) sprite.texture = this.#assets.texture(frames[0]);
    const frame = frames[0] ? this.#assets.atlas.frames[frames[0]] : undefined;
    if (frame) sprite.anchor.set(frame.pivotX / frame.w, frame.pivotY / frame.h);
    const at = anchorOf(object.x, object.y, kind.width);
    sprite.position.set(at.x, at.y);
    sprite.zIndex = at.y * 1000 + at.x;
    return sprite;
  }

  /** The tile of a joined object (a fence) from which of its four neighbours are of its kind. */
  #connectedFrame(object: ShownObject, look: Extract<ObjectLook, { kind: 'connected' }>, ghost = false): string {
    const same = (x: number, y: number): boolean => {
      const other = this.#all.get(`${object.def}@${x},${y}`);
      return other !== undefined || (ghost && x === object.x && y === object.y);
    };
    const mask =
      (same(object.x, object.y - 1) ? 1 : 0) |
      (same(object.x + 1, object.y) ? 2 : 0) |
      (same(object.x, object.y + 1) ? 4 : 0) |
      (same(object.x - 1, object.y) ? 8 : 0);
    return `${look.tileset}#${look.frames[mask] ?? look.frames[0] ?? 0}`;
  }

  /** A flat tile (a path) chosen by its 8 neighbours from its tileset's blob table, placed in world pixels. */
  #flatSprite(object: ShownObject, tileset: string, isPath: (x: number, y: number) => boolean): Sprite {
    const blob = this.#assets.atlas.tilesets[tileset]?.blob ?? {};
    const frame = blob[String(blobMaskAt(isPath, object.x, object.y))]?.[0] ?? blob['0']?.[0] ?? '';
    const sprite = new Sprite(this.#assets.texture(frame));
    sprite.position.set(object.x * TILE, object.y * TILE);
    return sprite;
  }

  #drawModule(key: string): void {
    const isPath = (x: number, y: number): boolean => this.#flat.has(`${x},${y}`);
    const sprites: Sprite[] = [];
    const lifted = this.#lifted;
    // Houses' floors and side walls first: the paths and rugs inside lie over them.
    const liftedKey = lifted ? this.#ids.get(lifted) : undefined;
    for (const [houseKey, house] of this.#houses) {
      for (const sprite of house.floorSprites()) {
        if (moduleOf(Math.floor(sprite.x / TILE), Math.floor(sprite.y / TILE)) !== key) {
          sprite.destroy();
          continue;
        }
        if (houseKey === liftedKey) sprite.alpha = LIFTED_ALPHA;
        sprites.push(sprite);
      }
    }
    for (const object of this.#flat.values()) {
      if (moduleOf(object.x, object.y) !== key) continue;
      const look = this.#kind(object.def)?.look;
      if (look?.kind !== 'blob') continue;
      const sprite = this.#flatSprite(object, look.tileset, isPath);
      if (object.id === lifted) sprite.alpha = LIFTED_ALPHA;
      sprites.push(sprite);
    }
    // Rugs lie over the paths (one floor object per tile: they never meet; drawn after them all the same).
    for (const object of this.#laid.values()) {
      const kind = this.#kind(object.def);
      if (moduleOf(object.x, object.y) !== key || !kind) continue;
      const sprite = this.#sprite(object, kind);
      if (object.id === lifted) sprite.alpha = LIFTED_ALPHA;
      sprites.push(sprite);
    }
    this.#cache.redraw(key, sprites);
  }

  destroy(): void {
    for (const shown of this.#standing.values()) shown.sprite.destroy();
    this.#standing.clear();
    for (const house of this.#houses.values()) house.destroy();
    this.#houses.clear();
    this.#ghost?.destroy({ children: true });
    this.#cache.destroy();
  }
}
