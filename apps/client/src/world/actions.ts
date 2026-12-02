// The player's actions on the island (lot 3.1). "Use" (E or Space, or a click) acts on the selected tile
// with the selected toolbar slot. The client asks the shared rules what will happen, shows it at once
// (prediction: a picked flower leaves the ground and flies to the player before the server has answered),
// and sends the request; the server's answer confirms or undoes. Requests not answered yet are sent again
// after a reconnection with their own ids: the server recognises them and never applies one twice.
// Crafting (lot 3.5) too: the bag shows the recipe made at once, and goes back to what the server last
// confirmed if it refuses (as for moves in the bag). The field (lot 3.4) works the same way: a predicted change (tilled, sown, watered, harvested) is shown on
// top of the server's field until the server's field shows it too, or until the server refuses it.
import { gameCatalog, type Content } from '@cozy/content';
import {
  can,
  canPlace,
  type Permission,
  permissionFor,
  type ChestContentsMessage,
  type ChestMoveRequest,
  chestOf,
  moveWithChest,
  collisionsOf,
  craft,
  type CraftRequest,
  objectAt,
  type PlacedThing,
  withinReachOf,
  cropProgress,
  cropStage,
  isRipe,
  emptySlots,
  type MoveItemsRequest,
  moveStack,
  type GameCatalog,
  HOTBAR_SLOTS,
  type IslandDocument,
  type Slot,
  type UseOutcome,
  type UseRequest,
  type ResultMessage,
  useOnTile,
} from '@cozy/shared';
import type { Container } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { GameStage } from '../stage.ts';
import type { IslandView } from './island-view.ts';
import type { Sounds } from '../audio/sound-board.ts';
import { cropAnchor, type ShownCrop, type ShownSoil, tileCentre } from './farm.ts';
import type { ShownObject } from './objects.ts';
import { CHIPS, DIRT, LEAVES, Particles, SPARKLE, WATER, WOOD } from './particles.ts';
import { Pickups } from './pickups.ts';
import type { Presence } from './presence.ts';
import type { ShownResource } from './resources.ts';

/** The client keeps to the server's cadence (bare hand), so as not to be refused for going too fast. */
const HAND_COOLDOWN_MS = 250;

interface Pending {
  readonly request: UseRequest;
  readonly predicted: UseOutcome;
  /** The resource hidden by the prediction, shown again if the server refuses. */
  readonly hidden?: string;
}

/** A change shown before the server shows it (of the field, or of the placed objects). */
interface FarmPrediction<T = ShownCrop> {
  readonly since: number;
  /** The field (or the objects) with this change made. */
  apply(soil: ShownSoil[], items: T[]): void;
  /** The server shows it already. */
  shown(soil: readonly ShownSoil[], items: readonly T[]): boolean;
}

/** A prediction the server has not shown after this long is dropped (lost, or refused unseen). */
const FARM_PREDICTION_MS = 4000;
const NEVER = Number.MAX_SAFE_INTEGER;

/** Refusals the player should notice (the others mean "nothing to do there"). */
export type Refusal =
  | 'inventory-full'
  | 'wrong-tool'
  | 'too-fast'
  | 'not-allowed'
  | 'missing-inputs'
  | 'out-of-reach'
  | 'occupied'
  | 'not-empty';
const REFUSALS: ReadonlySet<string> = new Set<Refusal>([
  'inventory-full',
  'wrong-tool',
  'too-fast',
  'not-allowed',
  'missing-inputs',
  'out-of-reach',
  'occupied',
  'not-empty',
]);

export class ActionController {
  readonly #content: Content;
  readonly #catalog: GameCatalog;
  readonly #world: IslandView;
  readonly #presence: Presence;
  readonly #send: (request: UseRequest) => void;
  readonly #pickups: Pickups;
  readonly #particles: Particles;
  readonly #sounds: Sounds;
  readonly #pending = new Map<string, Pending>();
  /** Craft requests not answered yet (sent again after a reconnection), and moves: both change the bag at once. */
  readonly #pendingCrafts = new Map<string, CraftRequest>();
  readonly #pendingMoves = new Set<string>();
  /** The chest open (lot 3.6): what the server last said it holds, what is shown, moves not answered yet. */
  #chest: { id: string; confirmed: readonly Slot[] | undefined; shown: readonly Slot[] | undefined } | undefined;
  readonly #pendingChestMoves = new Map<string, ChestMoveRequest>();
  /** The slots as the server last confirmed them, under the predictions. */
  #confirmed: readonly Slot[] = emptySlots();
  readonly #farmPredictions = new Map<string, FarmPrediction>();
  #serverSoil: readonly ShownSoil[] = [];
  /** Placed objects as the server shows them, and the player's changes not shown by it yet (lot 3.6). */
  #serverObjects: readonly ShownObject[] = [];
  readonly #objectPredictions = new Map<string, FarmPrediction<ShownObject>>();
  #preview = { key: '', valid: false, at: 0 };
  #previewIsland: IslandDocument | undefined;
  #serverCrops: readonly ShownCrop[] = [];
  readonly #listeners: (() => void)[] = [];
  #island: IslandDocument;
  #slots: readonly Slot[] = emptySlots();
  #selected = 0;
  #lastActionAt = -Infinity;
  /** What the player may do on this island (lot 3.7): nothing until the server says. */
  #permissions = 0;
  /** Called when the server refuses something the player should notice. */
  onRefusal: (refusal: Refusal) => void = () => undefined;
  /** Called when the player uses a placed object within reach (the workbench is opened). */
  onStation: (object: PlacedThing) => void = () => undefined;
  /** Called when the bag or the open chest change (the chest panel). */
  onChest: (bag: readonly Slot[], chest: readonly Slot[] | undefined) => void = () => undefined;
  /** Called when the open chest is gone or out of reach. */
  onChestGone: () => void = () => undefined;
  /** Called when a recipe is made (predicted). */
  onCrafted: (recipe: string) => void = () => undefined;
  /** Called when the slots or the selected slot change (the toolbar and the bag). */
  onSlots: (slots: readonly Slot[], selected: number) => void = () => undefined;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    world: IslandView,
    presence: Presence,
    island: IslandDocument,
    content: Content,
    overlay: Container,
    sounds: Sounds,
    send: (request: UseRequest) => void,
  ) {
    this.#sounds = sounds;
    this.#particles = new Particles(overlay);
    this.#content = content;
    this.#catalog = gameCatalog(content);
    this.#world = world;
    this.#presence = presence;
    this.#island = island;
    this.#send = send;
    this.#pickups = new Pickups(assets, overlay);
    this.#listeners.push(presence.keyboard.onPress('use', () => this.use()));
    const click = (event: PointerEvent): void => {
      if (event.button === 0 && !presence.paused) this.use();
    };
    stage.app.canvas.addEventListener('pointerdown', click);
    this.#listeners.push(() => stage.app.canvas.removeEventListener('pointerdown', click));
    if (import.meta.env.DEV) {
      const dev = window as {
        __cozyActions?: () => {
          slots: readonly Slot[];
          pending: number;
          selected: number;
          field: { soil: readonly ShownSoil[]; crops: readonly ShownCrop[] };
          crafts: number;
          objects: readonly ShownObject[];
          /** The island's modules ("mx,my"), as the client knows them. */
          modules: readonly string[];
        };
      };
      dev.__cozyActions = () => ({
        slots: this.#slots,
        pending: this.#pending.size,
        selected: this.#selected,
        field: { soil: this.#serverSoil, crops: this.#serverCrops }, // as the server shows it
        crafts: this.#pendingCrafts.size,
        modules: Object.keys(this.#island.modules).sort(),
        objects: this.#serverObjects, // as the server shows them
      });
      this.#listeners.push(() => delete dev.__cozyActions);
    }
    // Other players' hits and takings, as they arrive from the server.
    world.resources.events = {
      hit: (def, at) => this.#feelHit(def, at, 0.6),
      taken: (def, at) => this.#feelTaken(def, at, 0.6),
    };
    // The same for the field: other players' work, and crops growing.
    world.farm.events = {
      tilled: (at) => this.#feelTilled(at, 0.6),
      watered: (at) => this.#feelWatered(at, 0.6),
      planted: (_def, at) => this.#feelPlanted(at, 0.6),
      harvested: (_def, at) => this.#particles.burst(at, DIRT, 3),
      grew: (_def, at, ripe) => {
        if (ripe) this.#particles.burst({ x: at.x, y: at.y - 8 }, SPARKLE, 3, 0.6);
      },
    };
    // Until the server's field arrives: the field of the document, at the client's clock.
    const now = Date.now();
    this.#serverSoil = island.soil.map((s) => ({ x: s.x, y: s.y, watered: (s.wateredUntil ?? 0) > now }));
    this.#serverCrops = island.crops.flatMap((c) => {
      const rule = this.#catalog.crop(c.def);
      if (!rule) return [];
      const progress = cropProgress(
        c,
        island.soil.find((s) => s.x === c.x && s.y === c.y),
        rule,
        now,
      );
      return [{ id: c.id, def: c.def, x: c.x, y: c.y, stage: cropStage(rule, progress), ripe: isRipe(rule, progress) }];
    });
    this.#showFarm(true);
    // Placed objects: others' placing and taking felt as it arrives; the document's until the server's.
    world.objects.events = {
      placed: (def, at) => this.#feelPlaced(def, at, 0.6),
      removed: (def, at) => this.#feelRemoved(def, at, 0.6),
    };
    this.#serverObjects = island.objects.map(({ id, def, x, y }) => ({ id, def, x, y }));
    this.#showObjects(true);
    const tick = (ticker: { deltaMS: number }): void => {
      this.#pickups.update(ticker.deltaMS);
      this.#particles.update(ticker.deltaMS);
      this.#expireFarmPredictions();
      this.#updatePreview();
    };
    stage.app.ticker.add(tick);
    this.#listeners.push(() => stage.app.ticker.remove(tick));
  }

  get slots(): readonly Slot[] {
    return this.#slots;
  }

  get selected(): number {
    return this.#selected;
  }

  select(slot: number): void {
    if (!Number.isInteger(slot) || slot < 0 || slot >= HOTBAR_SLOTS) return;
    this.#selected = slot;
    this.onSlots(this.#slots, slot);
  }

  /** The next or previous toolbar slot (mouse wheel), wrapping around. */
  cycle(step: 1 | -1): void {
    this.select((this.#selected + step + HOTBAR_SLOTS) % HOTBAR_SLOTS);
  }

  /** Moves items in the bag: shown at once, confirmed or corrected by the server's inventory. */
  moveItems(from: number, to: number, qty: number, sendMove: (request: MoveItemsRequest) => void): void {
    const predicted = moveStack(this.#slots, from, to, qty, this.#catalog.stackSize);
    if (!predicted) return;
    this.#show(predicted);
    const id = crypto.randomUUID();
    this.#pendingMoves.add(id);
    sendMove({ id, from, to, qty });
  }

  /**
   * Makes a recipe at a placed station: shown at once in the bag when the rules say it can be made, refused
   * on the spot otherwise (the server would say the same), at the pace the server allows.
   */
  craft(station: string, recipe: string, send: (request: CraftRequest) => void, now = performance.now()): void {
    const body = this.#presence.localBody;
    if (!body || now - this.#lastActionAt < HAND_COOLDOWN_MS) return;
    const request: CraftRequest = { id: crypto.randomUUID(), station, recipe };
    const predicted = craft(
      { island: this.#island, character: { v: 2, slots: this.#slots, recent: [] }, body, catalog: this.#catalog },
      request,
    );
    if (predicted.outcome !== 'crafted' || !predicted.slots) {
      if (REFUSALS.has(predicted.outcome)) this.onRefusal(predicted.outcome as Refusal);
      return;
    }
    this.#lastActionAt = now;
    this.#show(predicted.slots);
    this.#pendingCrafts.set(request.id, request);
    this.#sounds.playOneOf(['sfx.punch.1', 'sfx.punch.3'], { vary: 120, volume: 0.35 });
    this.#sounds.play('sfx.bing.1', { bus: 'ui', vary: 80, volume: 0.5 });
    this.onCrafted(recipe);
    send(request);
  }

  /** A chest is opened: its contents come from the server. */
  openChest(id: string): void {
    this.#chest = { id, confirmed: undefined, shown: undefined };
  }

  closeChest(): void {
    this.#chest = undefined;
  }

  /** Closes the open chest and says which it was (the server is told it is closed). */
  closeChestId(): string | undefined {
    const id = this.#chest?.id;
    this.#chest = undefined;
    return id;
  }

  /** What the open chest holds, as the server says (null: gone or out of reach). */
  chestContents(message: ChestContentsMessage): void {
    const chest = this.#chest;
    if (!chest || message.chest !== chest.id) return;
    if (message.slots === null) {
      this.#chest = undefined;
      this.onChestGone();
      return;
    }
    chest.confirmed = message.slots;
    chest.shown = message.slots;
    this.onChest(this.#slots, chest.shown);
  }

  /** Moves items between the bag and the open chest: shown at once, confirmed or corrected by the server. */
  chestMove(from: number, to: number, qty: number, send: (request: ChestMoveRequest) => void): void {
    const chest = this.#chest;
    const body = this.#presence.localBody;
    if (!chest?.shown || !body) return;
    const request: ChestMoveRequest = { id: crypto.randomUUID(), chest: chest.id, from, to, qty };
    const shown = chest.shown;
    const island = {
      ...this.#island,
      objects: this.#island.objects.map((o) => (o.id === chest.id ? { ...o, slots: shown } : o)),
    };
    const predicted = moveWithChest(
      { island, character: { v: 2, slots: this.#slots, recent: [] }, body, catalog: this.#catalog },
      request,
    );
    if (predicted.outcome !== 'moved' || !predicted.slots || !predicted.island) {
      if (predicted.outcome === 'out-of-reach') this.onRefusal('out-of-reach');
      return;
    }
    chest.shown = chestOf(predicted.island, chest.id)?.slots ?? shown;
    this.#pendingChestMoves.set(request.id, request);
    this.#show(predicted.slots);
    send(request);
  }

  /** Chest moves the server has not answered yet (sent again after a reconnection). */
  unansweredChestMoves(): ChestMoveRequest[] {
    return [...this.#pendingChestMoves.values()];
  }

  /** Craft requests the server has not answered yet (sent again after a reconnection). */
  unansweredCrafts(): CraftRequest[] {
    return [...this.#pendingCrafts.values()];
  }

  /** Uses the selected slot on the selected tile. */
  use(now = performance.now()): void {
    const tile = this.#presence.selectedTile;
    const body = this.#presence.localBody;
    if (!tile || !body || this.#presence.paused) return;
    const held = this.#slots[this.#selected];
    const cooldown = (held && this.#catalog.tool(held.item)?.cooldownMs) || HAND_COOLDOWN_MS;
    const request: UseRequest = { id: crypto.randomUUID(), x: tile.x, y: tile.y, slot: this.#selected };
    const predicted = useOnTile(
      {
        island: this.#island,
        character: { v: 2, slots: this.#slots, recent: [] },
        body,
        catalog: this.#catalog,
        now: Date.now(),
        random: () => 0,
        newId: () => crypto.randomUUID(),
        occupied: (x, y) => this.#presence.isOccupied(x, y),
      },
      request,
    );
    // A placed object nothing is done to (no tool takes it): it is opened when within reach (workbench, chest).
    const object = objectAt(this.#island, this.#catalog, tile.x, tile.y);
    if (object && predicted.outcome === 'nothing') {
      if (withinReachOf(body, object, this.#catalog)) this.onStation(object);
      return;
    }
    // An action the player may not do here: said at once, no request (the server would refuse it).
    const needed = permissionFor(predicted.outcome);
    if (needed && !can(this.#permissions, needed)) {
      this.onRefusal('not-allowed');
      return;
    }
    if (now - this.#lastActionAt < cooldown) return;
    // Nothing there to act on: no request at all (the server would say the same).
    if (predicted.outcome === 'nothing' || predicted.outcome === 'out-of-reach' || predicted.outcome === 'invalid') {
      return;
    }
    this.#lastActionAt = now;
    if (predicted.action) this.#presence.act(predicted.action, tile, cooldown);
    let hidden: string | undefined;
    const target = predicted.target;
    const harvested = predicted.outcome === 'gathered' ? this.#island.crops.find((c) => c.id === target) : undefined;
    const farmChange = this.#predictFarm(request, predicted.outcome, predicted.island, harvested?.id);
    if (farmChange) {
      this.#farmPredictions.set(request.id, farmChange);
      this.#showFarm(true);
    }
    const objectChange = this.#predictObjects(predicted.outcome, predicted.island, object);
    if (objectChange) {
      this.#objectPredictions.set(request.id, objectChange);
      this.#showObjects(true);
    }
    if (predicted.outcome === 'placed' && predicted.target) {
      const def = predicted.island?.objects.find((o) => o.id === predicted.target)?.def;
      const at = this.#world.objects.position(predicted.target);
      if (def && at) this.#feelPlaced(def, at, 1);
      this.#world.objects.hop(predicted.target);
    }
    if (predicted.outcome === 'removed' && object) {
      const at = this.#world.objects.position(object.id) ?? cropAnchor(object.x, object.y);
      this.#feelRemoved(object.def, at, 1);
      this.#fly(predicted.gained ?? [], at, false);
    }
    if (predicted.outcome === 'tilled') this.#feelTilled(tileCentre(tile.x, tile.y), 1);
    if (predicted.outcome === 'watered') this.#feelWatered(tileCentre(tile.x, tile.y), 1);
    if (predicted.outcome === 'planted') {
      this.#world.farm.hop(tile.x, tile.y);
      this.#feelPlanted(cropAnchor(tile.x, tile.y), 1);
    }
    if (harvested) {
      const at = cropAnchor(harvested.x, harvested.y);
      this.#particles.burst(at, DIRT, 4);
      this.#fly(predicted.gained ?? [], at, true);
    }
    const at = target ? this.#world.resources.position(target) : undefined;
    const def = target ? this.#island.resources.find((r) => r.id === target)?.def : undefined;
    if (predicted.outcome === 'hit' && target && at && def) {
      this.#world.resources.struck(target);
      this.#feelHit(def, at, 1);
    }
    if (predicted.outcome === 'gathered' && target && at && def) {
      this.#world.resources.hide(target); // gone, or its stump until it grows back
      hidden = target;
      if (predicted.action !== 'pick') this.#feelTaken(def, at, 1);
      this.#fly(predicted.gained ?? [], at, predicted.action === 'pick');
    }
    this.#pending.set(request.id, { request, predicted: predicted.outcome, ...(hidden ? { hidden } : {}) });
    this.#send(request);
  }

  /** The server's answer to a request. */
  result(message: ResultMessage): void {
    const pending = this.#pending.get(message.id);
    this.#pending.delete(message.id);
    if (pending?.hidden && message.outcome !== 'gathered') this.#world.resources.unhide(pending.hidden);
    // A predicted change of the field the server did not make: the field shows the server's again.
    if (pending && message.outcome !== pending.predicted && this.#farmPredictions.delete(message.id)) {
      this.#showFarm(true);
    }
    if (pending && message.outcome !== pending.predicted && this.#objectPredictions.delete(message.id)) {
      this.#showObjects(true);
    }
    // A craft or a move the server did not make: the bag shows what it last confirmed (the server sends the
    // inventory only when it changes).
    const crafted = this.#pendingCrafts.delete(message.id);
    const moved = this.#pendingMoves.delete(message.id) || this.#pendingChestMoves.delete(message.id);
    const refused = (crafted && message.outcome !== 'crafted') || (moved && message.outcome !== 'moved');
    if (refused && !message.replayed) {
      if (this.#chest) this.#chest.shown = this.#chest.confirmed;
      this.#show(this.#confirmed);
    }
    if (REFUSALS.has(message.outcome)) this.onRefusal(message.outcome as Refusal);
  }

  /** Requests the server has not answered yet (sent again after a reconnection). */
  unanswered(): UseRequest[] {
    return [...this.#pending.values()].map((p) => p.request);
  }

  /** The island's new shape (an extension, phase 4): its land, shores, decor, and what stops a character. */
  setShape(modules: IslandDocument['modules'], decor: IslandDocument['decor']): void {
    this.#island = { ...this.#island, modules, decor };
    this.#world.reshape(modules, decor);
    this.#presence.setCollisionMap(collisionsOf(this.#island, this.#catalog));
  }

  /** The island as the client knows it now (the server's, with the client's predictions). */
  get island(): IslandDocument {
    return this.#island;
  }

  /** The resources as the server shows them now. */
  setResources(resources: readonly ShownResource[]): void {
    this.#island = {
      ...this.#island,
      resources: resources.map((r) => ({
        id: r.id,
        def: r.def,
        x: r.x,
        y: r.y,
        ...(r.present ? {} : { regrowAt: Number.MAX_SAFE_INTEGER }),
      })),
    };
    this.#world.resources.sync(resources);
    this.#presence.setCollisionMap(collisionsOf(this.#island, this.#catalog));
  }

  /** The field as the server shows it now: what it shows of the predictions needs them no more. */
  setFarm(soil: readonly ShownSoil[], crops: readonly ShownCrop[]): void {
    this.#serverSoil = soil;
    this.#serverCrops = crops;
    for (const [id, prediction] of this.#farmPredictions) {
      if (prediction.shown(soil, crops)) this.#farmPredictions.delete(id);
    }
    this.#showFarm(false);
  }

  /** The placed objects as the server shows them now: what it shows of the predictions needs them no more. */
  setObjects(objects: readonly ShownObject[]): void {
    this.#serverObjects = objects;
    for (const [id, prediction] of this.#objectPredictions) {
      if (prediction.shown([], objects)) this.#objectPredictions.delete(id);
    }
    this.#showObjects(false);
  }

  /** The server's objects with the predictions not shown by it yet: drawn, walked into, predicted from. */
  #showObjects(quiet: boolean): void {
    const objects = [...this.#serverObjects];
    for (const prediction of this.#objectPredictions.values()) prediction.apply([], objects);
    this.#world.objects.sync(objects, quiet);
    this.#island = { ...this.#island, objects: objects.map(({ id, def, x, y }) => ({ id, def, x, y })) };
    this.#presence.setCollisionMap(collisionsOf(this.#island, this.#catalog));
  }

  /** The change an action is predicted to make to the objects, and how to recognise it in the server's. */
  #predictObjects(
    outcome: UseOutcome,
    island: IslandDocument | undefined,
    object: PlacedThing | undefined,
  ): FarmPrediction<ShownObject> | undefined {
    const since = performance.now();
    const same = (a: { def: string; x: number; y: number }, b: { def: string; x: number; y: number }): boolean =>
      a.def === b.def && a.x === b.x && a.y === b.y;
    const placed =
      outcome === 'placed' ? island?.objects.find((o) => !this.#island.objects.some((p) => p.id === o.id)) : undefined;
    if (placed) {
      const shown: ShownObject = { id: placed.id, def: placed.def, x: placed.x, y: placed.y };
      return {
        since,
        apply: (_soil, objects) => {
          if (!objects.some((o) => same(o, shown))) objects.push(shown);
        },
        shown: (_soil, objects) => objects.some((o) => same(o, shown)),
      };
    }
    if (outcome === 'removed' && object) {
      return {
        since,
        apply: (_soil, objects) => {
          for (let i = objects.length - 1; i >= 0; i--) if (same(objects[i] ?? object, object)) objects.splice(i, 1);
        },
        shown: (_soil, objects) => !objects.some((o) => same(o, object)),
      };
    }
    return undefined;
  }

  /** The ghost of the held object on the selected tile, solid when it can go there (lot 3.6). */
  #updatePreview(): void {
    const tile = this.#presence.selectedTile;
    const held = this.#slots[this.#selected];
    const def = held ? this.#catalog.placeable(held.item) : undefined;
    if (!def || !tile || this.#presence.paused || !can(this.#permissions, 'build')) {
      this.#world.objects.preview(undefined);
      return;
    }
    // Whether it fits is asked again when the tile, the object or the island change, and a few times a second
    // for the characters walking around.
    const now = performance.now();
    const key = `${def}@${tile.x},${tile.y}`;
    if (key !== this.#preview.key || now - this.#preview.at > 100 || this.#previewIsland !== this.#island) {
      const valid = canPlace(this.#island, this.#catalog, def, tile.x, tile.y, (x, y) =>
        this.#presence.isOccupied(x, y),
      );
      this.#preview = { key, valid, at: now };
      this.#previewIsland = this.#island;
    }
    this.#world.objects.preview(def, tile.x, tile.y, this.#preview.valid);
  }

  /** Set down: a puff of earth and a soft knock. */
  #feelPlaced(_def: string, at: { x: number; y: number }, volume: number): void {
    this.#particles.burst({ x: at.x, y: at.y - 1 }, DIRT, 4, 0.8);
    this.#sounds.playOneOf(['sfx.punch.1', 'sfx.punch.2'], { vary: 200, volume: volume * 0.35 });
  }

  /** Taken back: chips of what it was made of, and a knock. */
  #feelRemoved(def: string, at: { x: number; y: number }, volume: number): void {
    const stone = this.#content.objects.get(def)?.removedWith.includes('mine') ?? false;
    this.#particles.burst({ x: at.x, y: at.y - 4 }, stone ? CHIPS : WOOD, 6, 1.2);
    this.#sounds.playOneOf(['sfx.punch.5', 'sfx.punch.6'], { vary: 80, volume: volume * 0.6 });
  }

  /** The server's field, with the predictions not shown by it yet; the rules predict from it too. */
  #showFarm(quiet: boolean): void {
    const soil = [...this.#serverSoil];
    const crops = [...this.#serverCrops];
    for (const prediction of this.#farmPredictions.values()) prediction.apply(soil, crops);
    this.#world.farm.sync(soil, crops, quiet);
    // What the client knows of growth is the stage: unripe crops are taken as not growing, ripe ones as
    // grown, wet soil as wet for good (only the server counts time).
    this.#island = {
      ...this.#island,
      soil: soil.map((s) => ({ x: s.x, y: s.y, ...(s.watered ? { wateredUntil: NEVER } : {}) })),
      crops: crops.map((c) => ({
        id: c.id,
        def: c.def,
        x: c.x,
        y: c.y,
        progressMs: c.ripe ? NEVER : 0,
        progressAt: NEVER,
      })),
    };
  }

  /** The change an action is predicted to make to the field, and how to recognise it in the server's. */
  #predictFarm(
    request: UseRequest,
    outcome: UseOutcome,
    island: IslandDocument | undefined,
    harvested: string | undefined,
  ): FarmPrediction | undefined {
    const { x, y } = request;
    const since = performance.now();
    const here = (p: { x: number; y: number }): boolean => p.x === x && p.y === y;
    if (outcome === 'tilled') {
      return {
        since,
        apply: (soil) => {
          if (!soil.some(here)) soil.push({ x, y, watered: false });
        },
        shown: (soil) => soil.some(here),
      };
    }
    if (outcome === 'watered') {
      return {
        since,
        apply: (soil) => soil.forEach((s, i) => here(s) && (soil[i] = { ...s, watered: true })),
        shown: (soil) => soil.some((s) => here(s) && s.watered),
      };
    }
    const sown = outcome === 'planted' ? island?.crops.find(here) : undefined;
    if (sown) {
      const crop: ShownCrop = { id: sown.id, def: sown.def, x, y, stage: 0, ripe: false };
      return {
        since,
        apply: (_soil, crops) => {
          if (!crops.some(here)) crops.push(crop);
        },
        shown: (_soil, crops) => crops.some(here),
      };
    }
    if (harvested) {
      return {
        since,
        apply: (_soil, crops) => {
          const i = crops.findIndex((c) => c.id === harvested);
          if (i >= 0) crops.splice(i, 1);
        },
        shown: (_soil, crops) => !crops.some((c) => c.id === harvested),
      };
    }
    return undefined;
  }

  #expireFarmPredictions(): void {
    const now = performance.now();
    let expired = false;
    for (const [id, prediction] of this.#farmPredictions) {
      if (now - prediction.since < FARM_PREDICTION_MS) continue;
      this.#farmPredictions.delete(id);
      expired = true;
    }
    if (expired) this.#showFarm(true);
    let objectsExpired = false;
    for (const [id, prediction] of this.#objectPredictions) {
      if (now - prediction.since < FARM_PREDICTION_MS) continue;
      this.#objectPredictions.delete(id);
      objectsExpired = true;
    }
    if (objectsExpired) this.#showObjects(true);
  }

  /** Each item gained flies to the player, a little apart; the sound comes when the first arrives. */
  #fly(gained: readonly { item: string; qty: number }[], at: { x: number; y: number }, byHand: boolean): void {
    let first = true;
    for (const [i, drop] of gained.entries()) {
      const icon = this.#content.items.get(drop.item)?.icon;
      if (!icon) continue;
      const from = { x: at.x + (i % 2 === 0 ? -3 : 3) * Math.min(i, 1), y: at.y - (byHand ? 0 : 6) };
      const arrived = first
        ? () => this.#sounds.playOneOf(['sfx.blup.1', 'sfx.blup.2'], { vary: 80 })
        : () => undefined;
      first = false;
      this.#pickups.fly(icon, from, () => this.#presence.playerChest(), arrived);
    }
  }

  /** The hoe turns the earth: clods fly, a soft thud. */
  #feelTilled(at: { x: number; y: number }, volume: number): void {
    this.#particles.burst({ x: at.x, y: at.y + 2 }, DIRT, 6, 0.9);
    this.#sounds.playOneOf(['sfx.punch.1', 'sfx.punch.2'], { vary: 150, volume: volume * 0.45 });
  }

  /** Water falls on the soil: droplets, a wet sound. */
  #feelWatered(at: { x: number; y: number }, volume: number): void {
    this.#particles.burst({ x: at.x, y: at.y + 1 }, WATER, 7, 1.2);
    this.#sounds.playOneOf(['sfx.squick-squick.1', 'sfx.squick-squick.2'], { vary: 80, volume: volume * 0.5 });
  }

  /** A seed goes in: a pinch of earth, a soft plop. */
  #feelPlanted(at: { x: number; y: number }, volume: number): void {
    this.#particles.burst({ x: at.x, y: at.y - 2 }, DIRT, 3, 0.6);
    this.#sounds.play('sfx.blup.2', { vary: 120, volume: volume * 0.4 });
  }

  /** The player's permissions here, as the server says (lot 3.7). */
  setPermissions(permissions: number): void {
    this.#permissions = permissions;
  }

  /** Whether the player may do this here. */
  allowed(permission: Permission): boolean {
    return can(this.#permissions, permission);
  }

  /** The player's slots as the server holds them. */
  setSlots(slots: readonly Slot[]): void {
    this.#confirmed = slots;
    this.#show(slots);
  }

  /** The slots shown: the server's, or a prediction on top of them. */
  #show(slots: readonly Slot[]): void {
    this.#slots = slots;
    this.onSlots(slots, this.#selected);
    if (this.#chest) this.onChest(slots, this.#chest.shown);
  }

  /** A hit lands: leaves or chips fly, a knock is heard (softer when it is someone else's). */
  #feelHit(def: string, at: { x: number; y: number }, volume: number): void {
    const tool = this.#catalog.harvest(def)?.tool;
    if (tool === 'axe') this.#particles.burst({ x: at.x, y: at.y - 14 }, LEAVES, 4);
    if (tool === 'pickaxe') this.#particles.burst({ x: at.x, y: at.y - 4 }, CHIPS, 4, 0.8);
    if (tool !== 'hand') {
      this.#sounds.playOneOf(['sfx.punch.1', 'sfx.punch.2', 'sfx.punch.3', 'sfx.punch.4'], { vary: 120, volume });
    }
  }

  /** It falls or breaks: a burst, and a deeper knock. Picking by hand is quiet (the item's sound says it). */
  #feelTaken(def: string, at: { x: number; y: number }, volume: number): void {
    const tool = this.#catalog.harvest(def)?.tool;
    if (tool === 'axe') {
      this.#particles.burst({ x: at.x, y: at.y - 16 }, LEAVES, 12, 1.6);
      this.#particles.burst({ x: at.x, y: at.y - 2 }, WOOD, 5);
    }
    if (tool === 'pickaxe') this.#particles.burst({ x: at.x, y: at.y - 4 }, CHIPS, 10, 1.4);
    if (tool !== 'hand') this.#sounds.playOneOf(['sfx.punch.5', 'sfx.punch.6'], { vary: 60, volume: volume * 1.2 });
  }

  destroy(): void {
    for (const stop of this.#listeners) stop();
    this.#pickups.destroy();
    this.#particles.destroy();
    this.#world.resources.events = undefined;
    this.#world.farm.events = undefined;
    this.#world.objects.events = undefined;
    this.#world.objects.preview(undefined);
  }
}
