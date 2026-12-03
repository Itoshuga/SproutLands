// The player's actions on the island (lot 3.1). "Use" (E or Space, or a click) acts on the selected tile
// with the selected toolbar slot. The client asks the shared rules what will happen, shows it at once
// (prediction: a picked flower leaves the ground and flies to the player before the server has answered),
// and sends the request; the server's answer confirms or undoes. Requests not answered yet are sent again
// after a reconnection with their own ids: the server recognises them and never applies one twice.
// Crafting (lot 3.5) too: the bag shows the recipe made at once, and goes back to what the server last
// confirmed if it refuses (as for moves in the bag). The field (lot 3.4) works the same way: a predicted change (tilled, sown, watered, harvested) is shown on
// top of the server's field until the server's field shows it too, or until the server refuses it.
// What a tool knocks out falls to the ground (lot 4.9): the felled oak falls at once (predicted), what it
// gives lands as the server lays it, and flies to whoever the server says picked it up.
import { gameCatalog, type Content } from '@cozy/content';
import {
  build,
  type BuildOutcome,
  type BuildRequest,
  can,
  canPlace,
  SUBPIXELS,
  TILE,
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
  isPresent,
  type PickedMessage,
  PICKUP_RADIUS,
  roomFor,
  type Slot,
  type UseOutcome,
  type UseRequest,
  type ResultMessage,
  useOnTile,
  type RecipeUnlock,
  sell,
  type SellRequest,
  buy,
  type BuyRequest,
} from '@cozy/shared';
import type { Container } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { GameStage } from '../stage.ts';
import type { IslandView } from './island-view.ts';
import type { Sounds } from '../audio/sound-board.ts';
import type { ShownDrop } from './drops.ts';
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
/** A house's door is heard this far from the player, in tiles, fading with the distance. */
const DOOR_HEARD_TILES = 8;
/** Things picked up one after the other ring higher and higher, up to six steps, until a pause this long. */
const PICKUP_CHAIN_MS = 1_200;
/** "Bag full" is said again, while things wait at the player's feet, at most this often. */
const BAG_FULL_EVERY_MS = 8_000;

/** Refusals the player should notice (the others mean "nothing to do there"). */
export type Refusal =
  | 'inventory-full'
  | 'wrong-tool'
  | 'too-fast'
  | 'not-allowed'
  | 'missing-inputs'
  | 'out-of-reach'
  | 'occupied'
  | 'not-empty'
  | 'gone'
  | 'not-removable'
  | 'missing-item'
  | 'limit'
  | 'locked'
  | 'unsellable'
  | 'too-rich'
  | 'too-poor'
  | 'not-sold';
const REFUSALS: ReadonlySet<string> = new Set<Refusal>([
  'unsellable',
  'too-rich',
  'too-poor',
  'not-sold',
  'inventory-full',
  'wrong-tool',
  'too-fast',
  'not-allowed',
  'missing-inputs',
  'out-of-reach',
  'occupied',
  'not-empty',
  'gone',
  'not-removable',
  'missing-item',
  'limit',
  'locked',
]);

/** An object lifted in build mode (lot 4.4), carried to be set down elsewhere: still in its place for the server. */
export interface Carried {
  readonly id: string;
  readonly def: string;
  /** Where it stands for the server (and for everyone else). */
  readonly from: { readonly x: number; readonly y: number };
  /** Which way it will face once set down (turned while carried, lot 4.5): `def` when not turned. */
  readonly facing: string;
}

/** What a build request changes, when the server agrees. */
const BUILT: ReadonlySet<BuildOutcome> = new Set(['placed', 'moved', 'removed']);

/**
 * The resources of the island document from what the server shows: with their hits (the last hit is then
 * predicted as felling, the tree falls at once), and gone ones without a date of return (the server keeps it);
 * a tree without its fruit likewise (lot 4.10): a hit is not predicted to shake any off.
 */
const islandResources = (resources: readonly ShownResource[]): IslandDocument['resources'] =>
  resources.map((r) => ({
    id: r.id,
    def: r.def,
    x: r.x,
    y: r.y,
    ...(r.hits > 0 ? { hits: r.hits } : {}),
    ...(r.present ? {} : { regrowAt: Number.MAX_SAFE_INTEGER }),
    ...(r.fruit === false ? { fruitAt: Number.MAX_SAFE_INTEGER } : {}),
  }));

export class ActionController {
  readonly #content: Content;
  readonly #catalog: GameCatalog;
  readonly #pendingSales = new Map<string, SellRequest>();
  readonly #pendingBuys = new Map<string, BuyRequest>();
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
  #preview: { key: string; def?: string | undefined; valid: boolean; at: number } = { key: '', valid: false, at: 0 };
  #previewIsland: IslandDocument | undefined;
  #serverCrops: readonly ShownCrop[] = [];
  readonly #listeners: (() => void)[] = [];
  #island: IslandDocument;
  #slots: readonly Slot[] = emptySlots();
  #selected = 0;
  #lastActionAt = -Infinity;
  /** What the player may do on this island (lot 3.7): nothing until the server says. */
  #permissions = 0;
  /** The resources as the server last showed them, under the hits predicted since. */
  #serverResources: readonly ShownResource[] = [];
  /** Things the player picked up in a row (each rings a little higher), and until when the row goes on. */
  #chain = 0;
  #chainUntil = 0;
  /** Things wait at the player's feet that a full bag cannot take, and when it may be said again. */
  #bagFull = false;
  #bagFullSaidAt = -Infinity;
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
  /** Build mode (lot 4.4): the item placed from the bag, and the object carried. */
  #build:
    | {
        item: string | undefined;
        /** Which way the chosen item is placed (lot 4.5): its first way when undefined. */
        facing: string | undefined;
        carrying: Carried | undefined;
      }
    | undefined;
  readonly #pendingBuilds = new Map<
    string,
    {
      request: BuildRequest;
      predicted: BuildOutcome;
      /** A container taken back: its contents are unknown here, so it is shown leaving when the server agrees. */
      awaited?: { def: string; at: { x: number; y: number } };
    }
  >();
  /** Sends a build request (set by the visit, with the session). */
  sendBuild: (request: BuildRequest) => void = () => undefined;
  /** Called when the object carried changes (lifted, set down, put back, gone). */
  onCarry: (carried: Carried | undefined) => void = () => undefined;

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
    // Until the server's resources arrive: the document's.
    this.#serverResources = island.resources.map((r) => ({
      id: r.id,
      def: r.def,
      x: r.x,
      y: r.y,
      hits: r.hits ?? 0,
      present: isPresent(r),
    }));
    this.#send = send;
    this.#pickups = new Pickups(assets, overlay);
    this.#listeners.push(presence.keyboard.onPress('use', () => this.use()));
    const click = (event: PointerEvent): void => {
      if (event.button === 0 && !presence.paused) this.use();
      else if (event.button === 2 && !presence.paused) this.take(); // build mode: back into the bag
    };
    // The browser's menu never opens over the game (a right click takes back in build mode).
    const noMenu = (event: Event): void => event.preventDefault();
    stage.app.canvas.addEventListener('pointerdown', click);
    stage.app.canvas.addEventListener('contextmenu', noMenu);
    this.#listeners.push(() => {
      stage.app.canvas.removeEventListener('pointerdown', click);
      stage.app.canvas.removeEventListener('contextmenu', noMenu);
    });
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
          /** Build requests not answered yet (lot 4.4). */
          builds: number;
          /** The ghost last checked: what, where ("def@x,y" or "id@x,y"), and whether it fits there. */
          preview: { key: string; valid: boolean } | undefined;
          /** Build mode (lot 4.4): on, and the object carried. */
          building: boolean;
          carrying: string | undefined;
          /** How many things lie on the ground (lot 4.9), as shown. */
          ground: number;
        };
      };
      dev.__cozyActions = () => ({
        slots: this.#slots,
        pending: this.#pending.size,
        selected: this.#selected,
        field: { soil: this.#serverSoil, crops: this.#serverCrops }, // as the server shows it
        crafts: this.#pendingCrafts.size,
        builds: this.#pendingBuilds.size,
        preview: this.#preview.key ? { key: this.#preview.key, valid: this.#preview.valid } : undefined,
        modules: Object.keys(this.#island.modules).sort(),
        building: this.#build !== undefined,
        carrying: this.#build?.carrying?.id,
        ground: this.#world.drops.count,
        objects: this.#serverObjects, // as the server shows them
      });
      this.#listeners.push(() => delete dev.__cozyActions);
    }
    // Other players' hits and takings, as they arrive from the server.
    world.resources.events = {
      hit: (def, at) => this.#feelHit(def, at, 0.6),
      taken: (def, at, falls, own) => this.#feelTaken(def, at, own ? 1 : 0.6, falls),
      landed: (_def, at) => this.#feelCrownLands(at),
    };
    world.drops.events = { landed: (at, nth) => this.#feelDropLands(at, nth) };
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
      door: (opening, at) => this.#feelDoor(opening, at),
    };
    this.#serverObjects = island.objects.map(({ id, def, x, y }) => ({ id, def, x, y }));
    this.#showObjects(true);
    const tick = (ticker: { deltaMS: number }): void => {
      this.#pickups.update(ticker.deltaMS);
      this.#particles.update(ticker.deltaMS);
      this.#expireFarmPredictions();
      this.#updatePreview();
      this.#watchBagFull();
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
  /** Whether the character unlocked a recipe's condition, from their progression (lot 5.4; set by the screen). */
  unlocked: (unlock: RecipeUnlock) => boolean = () => false;

  craft(station: string, recipe: string, send: (request: CraftRequest) => void, now = performance.now()): void {
    const body = this.#presence.localBody;
    if (!body || now - this.#lastActionAt < HAND_COOLDOWN_MS) return;
    const request: CraftRequest = { id: crypto.randomUUID(), station, recipe };
    const predicted = craft(
      {
        island: this.#island,
        character: { v: 3, slots: this.#slots, recent: [], progress: { xp: {}, found: [] } },
        body,
        catalog: this.#catalog,
        unlocked: this.unlocked,
      },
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

  /**
   * Sells at the merchant's crate (lot 6.3): asked of the server after the same check, never predicted (the
   * bag and the Solins change when it answers). Refused at once when the check fails.
   */
  sell(crate: string, item: string, qty: number, send: (request: SellRequest) => void): boolean {
    const body = this.#presence.localBody;
    if (!body) return false;
    const request: SellRequest = { id: crypto.randomUUID(), crate, item, qty };
    const checked = sell(
      {
        island: this.#island,
        character: { v: 3, slots: this.#slots, recent: [], progress: { xp: {}, found: [] } },
        body,
        catalog: this.#catalog,
        price: (id) => this.#content.sellPrice.get(id),
      },
      request,
    );
    if (checked.outcome !== 'sold') {
      if (REFUSALS.has(checked.outcome)) this.onRefusal(checked.outcome as Refusal);
      return false;
    }
    this.#pendingSales.set(request.id, request);
    send(request);
    return true;
  }

  /** Buys at the merchant's counter (lot 6.4): checked the same way, never predicted. */
  buy(crate: string, item: string, qty: number, solins: number, send: (request: BuyRequest) => void): boolean {
    const body = this.#presence.localBody;
    if (!body) return false;
    const request: BuyRequest = { id: crypto.randomUUID(), crate, item, qty };
    const checked = buy(
      {
        island: this.#island,
        character: { v: 3, slots: this.#slots, recent: [], progress: { xp: {}, found: [] }, solins },
        body,
        catalog: this.#catalog,
        cost: (id) => this.#content.buyPrice.get(id),
      },
      request,
    );
    if (checked.outcome !== 'bought') {
      if (REFUSALS.has(checked.outcome)) this.onRefusal(checked.outcome as Refusal);
      return false;
    }
    this.#pendingBuys.set(request.id, request);
    send(request);
    return true;
  }

  /** Purchases not answered yet (sent again after a reconnection). */
  unansweredBuys(): BuyRequest[] {
    return [...this.#pendingBuys.values()];
  }

  /** A purchase answered: bought (with what it cost), or not. */
  onBought: (request: BuyRequest, spent: number | undefined) => void = () => undefined;

  /** Sale requests the server has not answered yet (sent again after a reconnection). */
  unansweredSales(): SellRequest[] {
    return [...this.#pendingSales.values()];
  }

  /** A sale answered: sold (with what it brought), or not. */
  onSold: (request: SellRequest, earned: number | undefined) => void = () => undefined;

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
      {
        island,
        character: { v: 3, slots: this.#slots, recent: [], progress: { xp: {}, found: [] } },
        body,
        catalog: this.#catalog,
      },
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

  /** Uses the selected slot on the selected tile (in build mode: sets down, lifts or places). */
  use(now = performance.now()): void {
    if (this.#build) {
      this.#buildUse(now);
      return;
    }
    const tile = this.#presence.selectedTile;
    const body = this.#presence.localBody;
    if (!tile || !body || this.#presence.paused) return;
    const held = this.#slots[this.#selected];
    const cooldown = (held && this.#catalog.tool(held.item)?.cooldownMs) || HAND_COOLDOWN_MS;
    const request: UseRequest = { id: crypto.randomUUID(), x: tile.x, y: tile.y, slot: this.#selected };
    const predicted = useOnTile(
      {
        island: this.#island,
        character: { v: 3, slots: this.#slots, recent: [], progress: { xp: {}, found: [] } },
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
    // The next hit counts this one before the server's echo of it arrives.
    if ((predicted.outcome === 'hit' || predicted.outcome === 'gathered') && predicted.island) {
      this.#island = { ...this.#island, resources: predicted.island.resources };
    }
    if (predicted.outcome === 'gathered' && target && at && def) {
      // Gone, or its stump until it grows back; a felled tree falls first, away from the player.
      const falls = this.#world.resources.hide(target, now, predicted.fell);
      hidden = target;
      if (predicted.action !== 'pick') this.#feelTaken(def, at, 1, falls);
      this.#fly(predicted.gained ?? [], at, predicted.action === 'pick');
    }
    this.#pending.set(request.id, { request, predicted: predicted.outcome, ...(hidden ? { hidden } : {}) });
    this.#send(request);
  }

  /** The server's answer to a request. */
  result(message: ResultMessage): void {
    const purchase = this.#pendingBuys.get(message.id);
    if (purchase) {
      this.#pendingBuys.delete(message.id);
      const cost = this.#content.buyPrice.get(purchase.item) ?? 0;
      this.onBought(purchase, message.outcome === 'bought' ? cost * purchase.qty : undefined);
    }
    const sale = this.#pendingSales.get(message.id);
    if (sale) {
      this.#pendingSales.delete(message.id);
      const price = this.#content.sellPrice.get(sale.item) ?? 0;
      this.onSold(sale, message.outcome === 'sold' ? price * sale.qty : undefined);
    }
    const pending = this.#pending.get(message.id);
    this.#pending.delete(message.id);
    if (pending?.hidden && message.outcome !== 'gathered') this.#world.resources.unhide(pending.hidden);
    // A hit predicted and not made as predicted: the hits are the server's again.
    const struck = pending?.predicted === 'hit' || pending?.predicted === 'gathered';
    if (struck && message.outcome !== pending.predicted) {
      this.#island = { ...this.#island, resources: islandResources(this.#serverResources) };
    }
    // A predicted change of the field the server did not make: the field shows the server's again.
    if (pending && message.outcome !== pending.predicted && this.#farmPredictions.delete(message.id)) {
      this.#showFarm(true);
    }
    if (pending && message.outcome !== pending.predicted && this.#objectPredictions.delete(message.id)) {
      this.#showObjects(true);
    }
    // A build request the server did not apply as predicted: the objects and the bag as it shows them.
    const built = this.#pendingBuilds.get(message.id);
    this.#pendingBuilds.delete(message.id);
    if (built && message.outcome !== built.predicted) {
      if (this.#objectPredictions.delete(message.id)) this.#showObjects(true);
      this.#show(this.#confirmed);
    }
    if (built?.awaited && message.outcome === 'removed' && !message.replayed) {
      this.#feelRemoved(built.awaited.def, built.awaited.at, 1);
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

  /** Build requests not answered yet (sent again after a reconnection, recognised by their ids). */
  unansweredBuilds(): BuildRequest[] {
    return [...this.#pendingBuilds.values()].map((p) => p.request);
  }

  /** Enters or leaves build mode (lot 4.4); leaving puts back what was carried. */
  setBuildMode(on: boolean): void {
    if (!on) this.cancelCarry(true);
    this.#world.objects.seeThroughRoofs(on);
    this.#build = on ? { item: this.#build?.item, facing: this.#build?.facing, carrying: undefined } : undefined;
    this.#preview = { key: '', valid: false, at: 0 };
  }

  /** What is carried changes: faded in its place while carried, and said to the panel. */
  #setCarried(carried: Carried | undefined): void {
    if (!this.#build) return;
    this.#build = { ...this.#build, carrying: carried };
    this.#world.objects.lift(carried?.id);
    this.onCarry(carried);
  }

  get building(): boolean {
    return this.#build !== undefined;
  }

  /** The item build mode places from the bag. */
  setBuildItem(item: string | undefined): void {
    if (this.#build && item !== this.#build.item) this.#build = { ...this.#build, item, facing: undefined };
  }

  /** Whether what R would turn now can be turned: the object carried, or else the item chosen. */
  get turnable(): boolean {
    const carried = this.#build?.carrying;
    const item = carried ? this.#catalog.object(carried.def)?.item : this.#build?.item;
    return item !== undefined && this.#catalog.placeables(item).length > 1;
  }

  /** The next way an object faces among those its item places (itself when it does not turn). */
  #nextTurn(def: string): string {
    const item = this.#catalog.object(def)?.item;
    const ways = item ? this.#catalog.placeables(item) : [];
    return ways[(ways.indexOf(def) + 1) % ways.length] ?? def;
  }

  /** The way the chosen item would be placed now, if one is chosen. */
  #chosenDef(): string | undefined {
    const item = this.#build?.item;
    return item ? (this.#build?.facing ?? this.#catalog.placeable(item)) : undefined;
  }

  /**
   * Whether "use" on this object places the chosen item over it rather than lifting it (lot 4.5): the object
   * lies on the floor (a rug, a path) and what is chosen stands (a table goes on the rug). With nothing
   * chosen, or something for the floor, the rug is lifted; what stands is always lifted.
   */
  #placesOver(object: { def: string }): boolean {
    const chosen = this.#chosenDef();
    return (
      chosen !== undefined &&
      this.#catalog.placement(object.def)?.layer === 'floor' &&
      this.#catalog.placement(chosen)?.layer !== 'floor'
    );
  }

  /**
   * In build mode (lot 4.5): turns what is carried; else the object on the selected tile, where it stands (a
   * move to the same place, asked of the server); else the way the chosen item will be placed.
   */
  turn(now = performance.now()): void {
    const build = this.#build;
    if (!build || this.#presence.paused) return;
    const carried = build.carrying;
    if (carried) {
      const facing = this.#nextTurn(carried.facing);
      if (facing === carried.facing) return;
      this.#setCarried({ ...carried, facing });
      this.#sounds.play('sfx.squick.1', { volume: 0.4, vary: 200 });
      return;
    }
    const tile = this.#presence.selectedTile;
    const object = tile ? objectAt(this.#island, this.#catalog, tile.x, tile.y) : undefined;
    // An object that turns, under the pointer, turns where it stands. Over a rug with a chair chosen, or an
    // object that does not turn, R turns the chosen item instead.
    if (object && !this.#placesOver(object) && this.#nextTurn(object.def) !== object.def) {
      const confirmed = this.#serverObjects.some((o) => o.id === object.id && o.x === object.x && o.y === object.y);
      if (!confirmed) return;
      const at = { x: object.x, y: object.y };
      const def = this.#nextTurn(object.def);
      this.#buildRequest({ id: crypto.randomUUID(), kind: 'move', object: object.id, from: at, ...at, def }, now);
      return;
    }
    const item = build.item;
    const ways = item ? this.#catalog.placeables(item) : [];
    if (ways.length < 2) return;
    const current = build.facing ?? ways[0] ?? '';
    this.#build = { ...build, facing: ways[(ways.indexOf(current) + 1) % ways.length] };
    this.#sounds.play('sfx.squick.1', { volume: 0.4, vary: 200 });
  }

  get carrying(): Carried | undefined {
    return this.#build?.carrying;
  }

  /** What is carried goes back to its place, untouched (nothing was sent). */
  cancelCarry(quiet = false): void {
    const carried = this.#build?.carrying;
    if (!carried) return;
    this.#setCarried(undefined);
    if (!quiet) {
      this.#world.objects.hop(carried.id);
      this.#sounds.play('sfx.squick.2', { volume: 0.5, vary: -150 });
    }
  }

  /** In build mode: takes back into the bag what is carried, or the object on the selected tile. */
  take(now = performance.now()): void {
    if (!this.#build || this.#presence.paused) return;
    const carried = this.#build.carrying;
    const tile = this.#presence.selectedTile;
    const object = carried ?? (tile ? objectAt(this.#island, this.#catalog, tile.x, tile.y) : undefined);
    if (!object || !this.#serverObjects.some((o) => o.id === object.id)) return; // none, or not confirmed yet
    this.#buildRequest({ id: crypto.randomUUID(), kind: 'take', object: object.id }, now);
  }

  /** Build mode's use: set down what is carried, else lift the object there, else place the chosen item. */
  #buildUse(now: number): void {
    const build = this.#build;
    const tile = this.#presence.selectedTile;
    if (!build || !tile || this.#presence.paused) return;
    const carried = build.carrying;
    if (carried) {
      // Set down where it was, as it was: put back, nothing to ask.
      const turned = carried.facing !== carried.def;
      if (tile.x === carried.from.x && tile.y === carried.from.y && !turned) return this.cancelCarry();
      const request: BuildRequest = {
        id: crypto.randomUUID(),
        kind: 'move',
        object: carried.id,
        from: carried.from,
        ...tile,
        ...(turned ? { def: carried.facing } : {}),
      };
      return this.#buildRequest(request, now);
    }
    const object = objectAt(this.#island, this.#catalog, tile.x, tile.y);
    if (object && !this.#placesOver(object)) {
      if (!can(this.#permissions, 'build')) return this.onRefusal('not-allowed');
      // Lifted only where the server has it: an object just placed or moved, not confirmed yet, waits.
      if (!this.#serverObjects.some((o) => o.id === object.id && o.x === object.x && o.y === object.y)) return;
      // Lifted: it stays in its place for everyone (faded here) until it is set down, in one request then.
      const at = this.#world.objects.position(object.id);
      this.#setCarried({ id: object.id, def: object.def, from: { x: object.x, y: object.y }, facing: object.def });
      if (at) this.#particles.burst({ x: at.x, y: at.y - 1 }, DIRT, 3, 0.6);
      this.#sounds.play('sfx.squick.1', { volume: 0.5, vary: 120 });
      return;
    }
    const facing = build.facing === undefined ? {} : { def: build.facing };
    if (build.item)
      this.#buildRequest({ id: crypto.randomUUID(), kind: 'place', item: build.item, ...tile, ...facing }, now);
  }

  #predictBuild(request: BuildRequest): ReturnType<typeof build> | undefined {
    const body = this.#presence.localBody;
    if (!body) return undefined;
    return build(
      {
        island: this.#island,
        character: { v: 3, slots: this.#slots, recent: [], progress: { xp: {}, found: [] } },
        body,
        catalog: this.#catalog,
        newId: () => crypto.randomUUID(),
        occupied: (x, y) => this.#presence.isOccupied(x, y),
      },
      request,
    );
  }

  /** A build request: shown at once (objects, bag), sent, confirmed or undone by the server's answer. */
  #buildRequest(request: BuildRequest, now: number): void {
    if (!can(this.#permissions, 'build')) return this.onRefusal('not-allowed');
    if (now - this.#lastActionAt < HAND_COOLDOWN_MS) return;
    const predicted = this.#predictBuild(request);
    if (!predicted) return;
    // Refused by the rules: said at once, nothing sent (the server would say the same).
    if (!BUILT.has(predicted.outcome)) {
      if (REFUSALS.has(predicted.outcome)) this.onRefusal(predicted.outcome as Refusal);
      return;
    }
    this.#lastActionAt = now;
    const carried = this.#build?.carrying;
    if (carried) this.#setCarried(undefined);
    // A chest taken back: the client does not know whether it is empty (only the server does), so it stays
    // until the server answers rather than vanishing and coming back when it is full.
    const container = request.kind === 'take' ? this.#serverObjects.find((o) => o.id === request.object) : undefined;
    if (container && this.#catalog.placement(container.def)?.storage !== undefined) {
      const at = this.#world.objects.position(container.id) ?? cropAnchor(container.x, container.y);
      this.#pendingBuilds.set(request.id, { request, predicted: 'removed', awaited: { def: container.def, at } });
      this.sendBuild(request);
      return;
    }
    // Where a taken object stood, before the prediction takes it off the screen.
    const taken = request.kind === 'take' ? this.#serverObjects.find((o) => o.id === request.object) : undefined;
    const takenAt = taken && (this.#world.objects.position(taken.id) ?? cropAnchor(taken.x, taken.y));
    const change = this.#predictBuilt(request, predicted.outcome, predicted.island);
    if (change) {
      this.#objectPredictions.set(request.id, change);
      this.#showObjects(true);
    }
    if (predicted.slots) this.#show(predicted.slots);
    const target = predicted.target;
    if ((predicted.outcome === 'placed' || predicted.outcome === 'moved') && target) {
      const def = predicted.island?.objects.find((o) => o.id === target)?.def ?? carried?.def;
      const at = this.#world.objects.position(target);
      if (def && at) this.#feelPlaced(def, at, 1);
      this.#world.objects.hop(target);
    }
    if (predicted.outcome === 'removed' && taken && takenAt) {
      this.#feelRemoved(taken.def, takenAt, 1);
      this.#fly(predicted.gained ?? [], takenAt, false);
    }
    this.#pendingBuilds.set(request.id, { request, predicted: predicted.outcome });
    this.sendBuild(request);
  }

  /** The change a build request is predicted to make to the objects, and how to recognise it in the server's. */
  #predictBuilt(
    request: BuildRequest,
    outcome: BuildOutcome,
    island: IslandDocument | undefined,
  ): FarmPrediction<ShownObject> | undefined {
    if (outcome === 'placed') return this.#predictObjects('placed', island, undefined);
    if (request.kind === 'take') {
      const thing = this.#serverObjects.find((o) => o.id === request.object);
      return thing ? this.#predictObjects('removed', island, thing) : undefined;
    }
    if (request.kind !== 'move') return undefined;
    const thing = this.#serverObjects.find((o) => o.id === request.object);
    if (!thing) return undefined;
    const moved: ShownObject = { id: thing.id, def: request.def ?? thing.def, x: request.x, y: request.y };
    return {
      since: performance.now(),
      apply: (_soil, objects) => {
        for (let i = objects.length - 1; i >= 0; i--) if (objects[i]?.id === thing.id) objects.splice(i, 1);
        objects.push(moved);
      },
      shown: (_soil, objects) =>
        objects.some((o) => o.id === thing.id && o.def === moved.def && o.x === moved.x && o.y === moved.y),
    };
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

  /** What lies on the ground as the server shows it now; `arrival`: lying there already. */
  setDrops(drops: readonly ShownDrop[], arrival: boolean): void {
    this.#world.drops.sync(drops, arrival);
  }

  /**
   * Things picked up from the ground (the server decides who): each flies from where it lies to whoever took
   * it. The player's own ring as they arrive, a little higher each in a row; others' are heard softly.
   */
  picked(message: PickedMessage, now = performance.now()): void {
    for (const pick of message.picks) {
      const taken = this.#world.drops.take(pick.drop, pick.left);
      if (!taken) continue;
      const own = pick.by === this.#presence.seat;
      if (own && now > this.#chainUntil) this.#chain = 0;
      const step = own ? Math.min(this.#chain++, 6) : 0;
      if (own) this.#chainUntil = now + PICKUP_CHAIN_MS;
      const last = taken.at;
      const to = (): { x: number; y: number } => this.#presence.chestOf(pick.by) ?? last;
      this.#pickups.fly(taken.icon, taken.at, to, () =>
        this.#sounds.playOneOf(['sfx.blup.1', 'sfx.blup.2'], {
          vary: 40,
          pitch: step * 100,
          volume: own ? 0.8 : 0.25,
        }),
      );
    }
  }

  /** Things wait at the player's feet that the bag has no room for: said once, then now and then. */
  #watchBagFull(now = performance.now()): void {
    const body = this.#presence.localBody;
    if (!body || !this.allowed('harvest')) return;
    const near = this.#world.drops.near(body.x / SUBPIXELS, body.y / SUBPIXELS, PICKUP_RADIUS);
    const full =
      near.length > 0 && near.every((item) => roomFor(this.#slots, item, this.#catalog.stackSize(item) ?? 1) === 0);
    if (full && (!this.#bagFull || now - this.#bagFullSaidAt >= BAG_FULL_EVERY_MS)) {
      this.#bagFullSaidAt = now;
      this.onRefusal('inventory-full');
    }
    this.#bagFull = full;
  }

  /** The resources as the server shows them now. */
  setResources(resources: readonly ShownResource[]): void {
    this.#serverResources = resources;
    this.#island = { ...this.#island, resources: islandResources(resources) };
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
    // What the player carries was moved or taken by someone else meanwhile: it is no longer theirs to set down.
    const carried = this.#build?.carrying;
    if (carried && !objects.some((o) => o.id === carried.id && o.x === carried.from.x && o.y === carried.from.y)) {
      this.#setCarried(undefined);
      this.onRefusal('gone');
    }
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
    if (this.#build) {
      this.#updateBuildPreview();
      return;
    }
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

  /**
   * Build mode's ghost (lot 4.4): what is carried, or the chosen item, on the selected tile, solid when the
   * server would accept it there (the same rules, the build reach). Over an object, with nothing carried, no
   * ghost: the selector frames what would be lifted.
   */
  #updateBuildPreview(): void {
    const tile = this.#presence.selectedTile;
    const carried = this.#build?.carrying;
    const item = this.#build?.item;
    const facing = this.#build?.facing;
    const def = carried?.facing ?? (item ? (facing ?? this.#catalog.placeable(item)) : undefined);
    const over = !carried && tile ? objectAt(this.#island, this.#catalog, tile.x, tile.y) : undefined;
    const lifts = over !== undefined && !this.#placesOver(over);
    if (!def || !tile || lifts || this.#presence.paused || !can(this.#permissions, 'build')) {
      this.#world.objects.preview(undefined);
      return;
    }
    const now = performance.now();
    const key = `${carried?.id ?? def}@${tile.x},${tile.y}`;
    if (
      key !== this.#preview.key ||
      def !== this.#preview.def ||
      now - this.#preview.at > 100 ||
      this.#previewIsland !== this.#island
    ) {
      const request: BuildRequest = carried
        ? { id: 'preview-request', kind: 'move', object: carried.id, from: carried.from, ...tile, def }
        : { id: 'preview-request', kind: 'place', item: item ?? '', ...tile, def };
      const outcome = this.#predictBuild(request)?.outcome;
      this.#preview = { key, def, valid: outcome === 'placed' || outcome === 'moved', at: now };
      this.#previewIsland = this.#island;
    }
    this.#world.objects.preview(def, tile.x, tile.y, this.#preview.valid);
  }

  /** Set down: a puff of earth and a soft knock. */
  #feelPlaced(def: string, at: { x: number; y: number }, volume: number): void {
    // Dust all along its base: a house raises some across its whole front (lot 4.6).
    const width = this.#content.objects.get(def)?.footprint.width ?? 1;
    for (let i = 0; i < width; i++) {
      const x = at.x + Math.round((i - (width - 1) / 2) * TILE);
      this.#particles.burst({ x, y: at.y - 1 }, DIRT, width > 1 ? 3 : 4, 0.8);
    }
    const heavy = width > 3;
    this.#sounds.playOneOf(['sfx.punch.1', 'sfx.punch.2'], {
      vary: heavy ? 80 : 200,
      pitch: heavy ? -400 : 0,
      volume: volume * (heavy ? 0.55 : 0.35),
    });
  }

  /** A house's door opens or closes for someone at it: a soft knock of wood, heard near the player. */
  #feelDoor(opening: boolean, at: { x: number; y: number }): void {
    const body = this.#presence.localBody;
    if (!body) return;
    const distance = Math.hypot(body.x / SUBPIXELS - at.x, body.y / SUBPIXELS - at.y) / TILE;
    if (distance > DOOR_HEARD_TILES) return;
    const volume = 0.3 * (1 - distance / (DOOR_HEARD_TILES + 1));
    this.#sounds.playOneOf(['step.wood.1', 'step.wood.2', 'step.wood.3'], {
      vary: 60,
      pitch: opening ? -250 : -450, // it swings open, then shuts a little lower
      volume,
    });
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

  /** The player's Solins as the server holds them (phase 6). */
  solins = 0;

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

  /**
   * It falls or breaks: a burst, and a deeper knock. Picking by hand is quiet (the item's sound says it). A
   * tree that falls keeps its leaves for when its crown meets the ground.
   */
  #feelTaken(def: string, at: { x: number; y: number }, volume: number, falls = false): void {
    const tool = this.#catalog.harvest(def)?.tool;
    if (tool === 'axe') {
      if (!falls) this.#particles.burst({ x: at.x, y: at.y - 16 }, LEAVES, 12, 1.6);
      this.#particles.burst({ x: at.x, y: at.y - 2 }, WOOD, 5);
    }
    if (tool === 'pickaxe') this.#particles.burst({ x: at.x, y: at.y - 4 }, CHIPS, 10, 1.4);
    if (tool !== 'hand') this.#sounds.playOneOf(['sfx.punch.5', 'sfx.punch.6'], { vary: 60, volume: volume * 1.2 });
  }

  /** A felled tree's crown meets the ground: leaves fly from it, a heavy, soft thud. */
  #feelCrownLands(at: { x: number; y: number }): void {
    this.#particles.burst({ x: at.x, y: at.y - 2 }, LEAVES, 14, 1.8);
    this.#sounds.playOneOf(['sfx.punch.5', 'sfx.punch.6'], { pitch: -500, vary: 60, volume: 0.9 });
  }

  /** A thing knocked out touches the ground: a pinch of dust, a light tap, each a little higher. */
  #feelDropLands(at: { x: number; y: number }, nth: number): void {
    this.#particles.burst({ x: at.x, y: at.y - 1 }, DIRT, 2, 0.5);
    this.#sounds.play('sfx.punch.1', { pitch: 700 + Math.min(nth, 5) * 120, vary: 40, volume: 0.15 });
  }

  destroy(): void {
    for (const stop of this.#listeners) stop();
    this.#pickups.destroy();
    this.#particles.destroy();
    this.#world.resources.events = undefined;
    this.#world.drops.events = undefined;
    this.#world.farm.events = undefined;
    this.#world.objects.events = undefined;
    this.#world.objects.preview(undefined);
  }
}
