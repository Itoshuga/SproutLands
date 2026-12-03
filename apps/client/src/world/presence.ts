// Everyone on the island, frame by frame (lot 2.5): the player's own character predicted from the keyboard
// and reconciled with the server, the others interpolated in the recent past, the camera locked on the
// player at whole pixels (the world scrolls without blur or shimmer), and the selected tile. It runs
// before the island view applies the camera, and the world is rendered after both (stage priorities).
import { type Content, gameCatalog, LOCALES } from '@cozy/content';
import {
  type Body,
  type CharacterAction,
  type CollisionMap,
  collides,
  collisionsOf,
  type Direction,
  facingTile,
  feetTile,
  type IslandDocument,
  MOVEMENT,
  SUBPIXELS,
  type MoveMessage,
  TILE,
  REACH,
} from '@cozy/shared';
import { type Ticker, UPDATE_PRIORITY } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { effectiveBindings, Keyboard } from '../input/keyboard.ts';
import { motionReduced, useSettings } from '../settings.ts';
import { ControlsHint } from '../ui/controls-hint.ts';
import type { PresentCharacter } from '../net/island-session.ts';
import type { GameStage } from '../stage.ts';
import type { Appearance } from './appearance-art.ts';
import type { ViewRect } from './camera.ts';
import { CharacterLayer } from './characters.ts';
import type { IslandView } from './island-view.ts';
import { LocalPlayer } from './local-player.ts';
import { RemotePlayer } from './remote-player.ts';
import { TileSelector } from './tile-selector.ts';
import { terrainCacheStats } from './module-cache.ts';

/** The camera looks at the middle of the character, not at its feet (source pixels). */
const CAMERA_ABOVE_FEET = 8;
/** How fast the camera glides to a point it is told to look at (time constant, ms). */
const LOOK_GLIDE_MS = 120;
const STILL = { dx: 0, dy: 0, run: false } as const;
/** How long another player's action is shown (their tool's pace is not known here). */
const REMOTE_ACTION_MS = 420;

/** What the development probe shows (end-to-end checks, debugging). */
export interface PresenceProbe {
  readonly predicted: Body | undefined;
  readonly server: Body | undefined;
  readonly pending: number;
  readonly zoom: number;
  /** Device pixel where the world's top-left source pixel lands on screen. */
  readonly origin: { x: number; y: number };
  /** The camera's view, in world source pixels. */
  readonly view: { left: number; top: number };
  /** The houses (lot 4.6): their anchor, their roof's alpha, their door. */
  readonly houses: readonly { x: number; y: number; roof: number; door: 'open' | 'shut' | 'moving' }[];
}

export class Presence {
  readonly #stage: GameStage;
  readonly #world: IslandView;
  #lookAt: { x: number; y: number } | undefined;
  /** How far the pointer selects a tile, in tiles from the feet on each axis (farther in build mode, lot 4.4). */
  pointerReach = REACH;
  readonly #send: (message: MoveMessage) => void;
  #map: CollisionMap;
  readonly keyboard = new Keyboard(effectiveBindings(useSettings()?.current.bindings ?? {}));
  /** Keys chosen in the settings apply at once (lot 3.8). */
  readonly #stopSettings =
    useSettings()?.subscribe((settings) => this.keyboard.setBindings(effectiveBindings(settings.bindings))) ??
    (() => undefined);
  readonly #characters: CharacterLayer;
  readonly #selector: TileSelector;
  readonly #hint: ControlsHint;
  readonly #remotes = new Map<string, RemotePlayer>();
  /** Actions counted for each character: a change means a new action to show. */
  readonly #acts = new Map<string, number>();
  #local: LocalPlayer | undefined;
  #mine = '';
  #resync = false;
  #pointer: { x: number; y: number } | undefined;
  /** While a panel covers the island (reconnection), the keyboard does not move the character. */
  paused = false;

  readonly #tick = (ticker: Ticker): void => this.#frame(ticker.deltaMS);
  readonly #pointerMove = (event: PointerEvent): void => {
    const dpr = this.#stage.metrics.dpr;
    this.#pointer = { x: event.clientX * dpr, y: event.clientY * dpr };
  };
  readonly #pointerLeave = (): void => {
    this.#pointer = undefined;
  };

  constructor(
    assets: GameAssets,
    stage: GameStage,
    world: IslandView,
    island: IslandDocument,
    content: Content,
    send: (message: MoveMessage) => void,
  ) {
    this.#stage = stage;
    this.#world = world;
    this.#send = send;
    this.#map = collisionsOf(island, gameCatalog(content));
    this.#characters = new CharacterLayer(assets, stage, world.depth);
    this.#selector = new TileSelector(assets);
    world.overlay.addChild(this.#selector.container);
    this.#hint = new ControlsHint(assets, stage);
    stage.app.ticker.add(this.#tick, undefined, UPDATE_PRIORITY.HIGH);
    stage.app.canvas.addEventListener('pointermove', this.#pointerMove);
    stage.app.canvas.addEventListener('pointerleave', this.#pointerLeave);
    if (import.meta.env.DEV) {
      const dev = window as {
        __cozyPresence?: () => PresenceProbe;
        __cozyContinuity?: (ms: number) => Promise<unknown>;
      };
      dev.__cozyPresence = () => this.#probe();
      // The prototype of looks (lot 5.8a): tried on one's own character, nothing saved yet.
      (window as { __cozyLook?: (look: Appearance) => void }).__cozyLook = (look) =>
        this.#characters.setLook(this.#mine, look);
      dev.__cozyContinuity = (ms) =>
        import('../dev/continuity-probe.ts').then((probe) =>
          probe.measureContinuity(
            stage.app,
            stage.worldTarget,
            () => this.#continuityFrame(),
            ms,
            () => terrainCacheStats,
          ),
        );
    }
  }

  /** The characters on the island, from a state patch; `mine` is the player's own session. */
  sync(characters: ReadonlyMap<string, PresentCharacter>, mine: string): void {
    const now = performance.now();
    for (const id of [...this.#characters.ids()]) {
      if (characters.has(id)) continue;
      this.#characters.remove(id);
      this.#remotes.delete(id);
    }
    for (const [id, character] of characters) {
      // Its name, and the title it wears (lot 5.6), written above it.
      const title = character.title ? LOCALES['fr']?.[`${character.title}.title`] : undefined;
      this.#characters.add(id, title ? `${character.name} (${title})` : character.name);
      const acts = this.#acts.get(id);
      this.#acts.set(id, character.acts);
      // Another player's action (one's own was shown at once, predicted).
      if (id !== mine && acts !== undefined && character.acts !== acts && character.act) {
        this.#characters.act(id, character.act, character.facing, REMOTE_ACTION_MS);
      }
      const body: Body = { x: character.x, y: character.y, facing: character.facing };
      if (id !== mine) {
        const remote = this.#remotes.get(id) ?? new RemotePlayer();
        this.#remotes.set(id, remote);
        remote.push(now, { x: character.x, y: character.y, facing: character.facing, motion: character.motion });
      } else if (!this.#local || this.#mine !== mine) {
        this.#local = new LocalPlayer(this.#map, body, this.#send); // arrival, or a new room after a reconnection
        this.#mine = mine;
      } else if (this.#resync) {
        this.#local.reset(body); // inputs sent while the connection was down never arrived
      } else {
        this.#local.reconcile(body, character.seq);
      }
    }
    this.#resync = false;
  }

  /** The tile the player would act on now (pointer within reach, else the faced tile), if any. */
  get selectedTile(): { x: number; y: number } | undefined {
    return this.#selector.selected;
  }

  /** The player's predicted position, or undefined before the first state. */
  get localBody(): Body | undefined {
    return this.#local?.body;
  }

  /** Whether a character's feet are on a tile now (the player's or another's): a blocking object never goes there. */
  isOccupied(x: number, y: number): boolean {
    const tile: CollisionMap = { isBlocked: (tx, ty) => tx === x && ty === y };
    const now = performance.now();
    // Feet in sixteenths of a pixel, as movement counts them: a remote pose is sampled in pixels.
    const remotes = [...this.#remotes.values()].map((remote) => remote.sample(now));
    const feet = remotes.map((pose) => (pose ? { x: pose.x * SUBPIXELS, y: pose.y * SUBPIXELS } : undefined));
    return [this.#local?.body, ...feet].some((body) => body !== undefined && collides(tile, body.x, body.y));
  }

  /** Where picked things fly to: the middle of the player's character, in world source pixels. */
  playerChest(): { x: number; y: number } {
    const at = this.#local?.renderPosition() ?? { x: 0, y: 0 };
    return { x: Math.round(at.x), y: Math.round(at.y) - 10 };
  }

  /** The player's own seat (session) in the room. */
  get seat(): string {
    return this.#mine;
  }

  /** Where things fly to when a character picks them up (lot 4.9): the player's, or another's (by seat). */
  chestOf(seat: string): { x: number; y: number } | undefined {
    if (seat === this.#mine) return this.playerChest();
    const pose = this.#remotes.get(seat)?.sample(performance.now());
    return pose ? { x: Math.round(pose.x), y: Math.round(pose.y) - 10 } : undefined;
  }

  /** The player acts on a tile: the tool's animation, turned towards the tile, over the tool's pace. */
  act(action: CharacterAction, tile: { x: number; y: number }, durationMs: number): void {
    const body = this.#local?.body;
    if (!body) return;
    const feet = feetTile(body);
    const dx = tile.x - feet.x;
    const dy = tile.y - feet.y;
    const facing: Direction =
      dx === 0 && dy === 0
        ? body.facing
        : Math.abs(dx) >= Math.abs(dy)
          ? dx > 0
            ? 'right'
            : 'left'
          : dy > 0
            ? 'down'
            : 'up';
    this.#characters.act(this.#mine, action, facing, durationMs);
  }

  /** A short line above the player's character (what they notice: a full bag, the wrong tool). */
  say(text: string): void {
    this.#characters.say(this.#mine, text);
  }

  /** What stops a character changed (a resource picked or grown back). */
  setCollisionMap(map: CollisionMap): void {
    this.#map = map;
    this.#local?.setMap(map);
  }

  /** Points the camera at a world point (in source pixels) instead of the player, or back to the player. */
  lookAt(point: { x: number; y: number } | undefined): void {
    this.#lookAt = point;
  }

  /** The connection is back: the next state replaces the prediction. */
  resynchronize(): void {
    this.#resync = true;
  }

  #frame(frameMs: number): void {
    const now = performance.now();
    const local = this.#local;
    if (local) {
      local.update(frameMs, this.paused ? STILL : this.keyboard.moveInput());
      const at = local.renderPosition();
      this.#characters.place(this.#mine, at.x, at.y, local.body.facing, local.motion);
      const look = this.#lookAt;
      if (look) {
        // Looking somewhere else (planning an extension): the camera glides there, then rests.
        const camera = this.#world.camera;
        const k = motionReduced() ? 1 : 1 - Math.exp(-frameMs / LOOK_GLIDE_MS);
        camera.x = Math.round(camera.x + (look.x - camera.x) * k);
        camera.y = Math.round(camera.y + (look.y - camera.y) * k);
      } else {
        this.#world.camera.x = Math.round(at.x);
        this.#world.camera.y = Math.round(at.y) - CAMERA_ABOVE_FEET;
      }
      this.#hint.update(frameMs, local.motion !== 'idle');
    }
    const feet: { x: number; y: number }[] = [];
    for (const [id, remote] of this.#remotes) {
      const pose = remote.sample(now);
      if (!pose) continue;
      this.#characters.place(id, pose.x, pose.y, pose.facing, pose.motion);
      feet.push(pose);
    }
    // Houses (lot 4.6): their roofs fade over the player inside, their doors open for whoever stands at them.
    const viewer = local?.renderPosition();
    if (viewer) feet.push(viewer);
    this.#world.objects.observe(viewer, feet);
    const view = this.#world.camera.view(this.#stage.metrics);
    this.#characters.update(frameMs);
    this.#characters.placeNames(view, (x, y) => this.#world.objects.covered(x, y));
    this.onFrame?.(view);
    this.#selector.select(local && !this.paused ? this.#target(local.body, view) : undefined);
    this.#selector.update(frameMs);
  }

  /** Called each frame with the camera view drawn (the light of the hour, lot 5.7). */
  onFrame?: (view: ViewRect) => void;

  /** The tile under the pointer when it is within reach, otherwise the tile the character faces. */
  #target(body: Body, view: { left: number; top: number }): { x: number; y: number } | undefined {
    let tile = facingTile(body);
    if (this.#pointer) {
      const at = this.#stage.screenToWorld(this.#pointer.x, this.#pointer.y, view);
      const pointed = { x: Math.floor(at.x / TILE), y: Math.floor(at.y / TILE) };
      const feet = feetTile(body);
      const near = Math.max(Math.abs(pointed.x - feet.x), Math.abs(pointed.y - feet.y)) <= this.pointerReach;
      if (near) tile = pointed;
    }
    return this.#world.terrain.isLand(tile.x, tile.y) ? tile : undefined; // the land as it stands now
  }

  /** The view of the frame, and the player with the selected tile around it (development checks). */
  #continuityFrame(): {
    view: { left: number; top: number };
    exclude: { left: number; top: number; right: number; bottom: number };
  } {
    const view = this.#world.camera.view(this.#stage.metrics);
    const at = this.#local?.renderPosition() ?? { x: 0, y: 0 };
    const x = Math.round(at.x);
    const y = Math.round(at.y);
    // The character's 48 px cell (pivot 24, 32) and the selected tile, at most one tile beyond the feet. The
    // selected tile follows the simulated body, which may lead the drawn one by a step at run speed.
    const lead = Math.ceil((MOVEMENT.runSpeed * MOVEMENT.stepMs) / 1000);
    return { view, exclude: { left: x - 40 - lead, top: y - 48 - lead, right: x + 40 + lead, bottom: y + 40 + lead } };
  }

  #probe(): PresenceProbe {
    const view = this.#world.camera.view(this.#stage.metrics);
    return {
      predicted: this.#local?.body,
      server: this.#local?.server,
      pending: this.#local?.pendingCount ?? 0,
      zoom: this.#stage.metrics.zoom,
      origin: this.#stage.worldToScreen(view.left, view.top, view),
      view: { left: view.left, top: view.top },
      houses: this.#world.objects.houseStates(),
    };
  }

  destroy(): void {
    this.#stopSettings();
    this.#stage.app.ticker.remove(this.#tick);
    this.#stage.app.canvas.removeEventListener('pointermove', this.#pointerMove);
    this.#stage.app.canvas.removeEventListener('pointerleave', this.#pointerLeave);
    this.keyboard.destroy();
    this.#characters.destroy();
    this.#selector.destroy();
    this.#hint.destroy();
    if (import.meta.env.DEV) {
      delete (window as { __cozyPresence?: unknown }).__cozyPresence;
      delete (window as { __cozyContinuity?: unknown }).__cozyContinuity;
    }
  }
}
