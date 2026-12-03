// Colyseus transport around the island room core (ADR 0009). Lifecycle (target architecture §6.2):
// cold → loading (lease, load, validation) → active → draining (grace period after the last player) →
// saving → cold. An empty island costs nothing once unloaded: no room, no timer, no lease.
import { consumeConnectionTicket, type Db, findMembership, findPlayer } from '@cozy/persistence';
import {
  can,
  type IslandRole,
  ROLE_MESSAGE,
  type RoleMessage,
  CHARACTER_ACTIONS,
  CHEST_CLOSE_MESSAGE,
  CHEST_CONTENTS_MESSAGE,
  CHEST_MOVE_MESSAGE,
  CHEST_OPEN_MESSAGE,
  type ChestContentsMessage,
  CLAIM_MESSAGE,
  CLOCK_MESSAGE,
  type ClockMessage,
  TITLE_MESSAGE,
  parseTitleRequest,
  LOOK_MESSAGE,
  parseLookRequest,
  encodeLook,
  CRAFT_MESSAGE,
  parseClaimRequest,
  BUILD_MESSAGE,
  EXTEND_MESSAGE,
  ISLAND_SHAPE_MESSAGE,
  type IslandShapeMessage,
  parseBuildRequest,
  parseExtendRequest,
  cropProgress,
  cropStage,
  isRipe,
  DIRECTIONS,
  GAME_CODES,
  INVENTORY_MESSAGE,
  type InventoryMessage,
  type GroundDrop,
  PICKED_MESSAGE,
  type PickedMessage,
  ISLAND_MESSAGE,
  isPresent,
  MOTIONS,
  MOVE_ITEMS_MESSAGE,
  MOVE_MESSAGE,
  parseChestId,
  parseChestMove,
  parseCraftRequest,
  parseSellRequest,
  SELL_MESSAGE,
  BUY_MESSAGE,
  parseMoveItems,
  parseMoveMessage,
  parseUseRequest,
  type ResourceThing,
  type SoilTile,
  withinReachOf,
  USE_MESSAGE,
  RESULT_MESSAGE,
  type ResultMessage,
  bearsFruit,
  type DropSpring,
} from '@cozy/shared';
import type { Content } from '@cozy/content';
import type { IslandRoomMetrics } from '@cozy/telemetry';
import { type Client, type Deferred, Room, ServerError } from '@colyseus/core';
import { type MapSchema, schema, t } from '@colyseus/schema';
import { IslandCore, IslandUnavailableError, MAX_PLAYERS, type PresentPlayer } from './island-core.ts';

export interface RoomTimings {
  /** Save period of tier B changes (ADR 0004). */
  readonly checkpointMs: number;
  readonly leaseTtlMs: number;
  /** How long an empty room waits before it saves and unloads (a returning player finds it warm). */
  readonly graceMs: number;
  /** How long a dropped player keeps their place (network blip, tab reloaded). */
  readonly reconnectSeconds: number;
  /** How often a played island gets a periodic restore point (a day unless set, H-22). */
  readonly restorePointMs?: number;
}

export const DEFAULT_TIMINGS: RoomTimings = {
  checkpointMs: 5_000,
  leaseTtlMs: 15_000,
  graceMs: 60_000,
  reconnectSeconds: 30,
};

/** Who may take a seat on an island: the account a valid ticket was issued to, or null to refuse. */
export type Admission = (db: Db, accountId: string, islandId: string) => Promise<SeatAuth | null>;

/** Its members enter an island (lot 3.7): the owner, members and visitors, each with their permissions. */
export const membersOnly: Admission = async (db, accountId, islandId) => {
  const [player, membership] = await Promise.all([findPlayer(db, accountId), findMembership(db, islandId, accountId)]);
  if (!player || !membership) return null;
  return {
    islandId,
    accountId,
    characterId: player.characterId,
    characterName: player.characterName,
    role: membership.role,
    permissions: membership.permissions,
  };
};

export interface IslandRoomDependencies {
  readonly db: Db;
  readonly content: Content;
  readonly holderId: string;
  readonly metrics: IslandRoomMetrics;
  readonly timings: RoomTimings;
  readonly log: (message: string) => void;
  /** Admission rule; the island's members by default. */
  readonly admit?: Admission;
  /**
   * The server's clock (Date.now by default): growth and regrowth are counted on it. Tests move it forward
   * to wake an island hours later.
   */
  readonly clock?: () => number;
}

/** The rooms of this process by island, for the access changes they must apply at once. */
export type RoomRegistry = Map<string, { refreshAccess(): Promise<void> }>;

/** What the static onAuth returns: bound to the seat reservation, so nobody can take another's seat. */
export interface SeatAuth {
  readonly islandId: string;
  readonly accountId: string;
  readonly characterId: string;
  readonly characterName: string;
  /** What this player may do here (lot 3.7); updated in place when their membership changes. */
  role: IslandRole;
  permissions: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TICKET = /^[A-Za-z0-9_-]{43}$/;

/**
 * What every client sees of a present character. Positions in sixteenths of a source pixel (exact replays
 * of the prediction), facing and motion as indexes of DIRECTIONS and MOTIONS, seq the last input received.
 */
const PlayerState = schema(
  {
    name: t.string(),
    x: t.number(),
    y: t.number(),
    facing: t.uint8(),
    motion: t.uint8(),
    seq: t.number(),
    /** Index + 1 in CHARACTER_ACTIONS of the last action (0: none), and the count of actions so far. */
    act: t.uint8(),
    acts: t.uint16(),
    /** The achievement whose title the character wears (lot 5.6); empty for none. */
    title: t.string(),
    /** The look worn (lot 5.8b), "fur.collar.hat"; empty for the first look. */
    look: t.string(),
  },
  'PlayerState',
);
type PlayerView = InstanceType<typeof PlayerState>;

function mirror(view: PlayerView, player: PresentPlayer): void {
  view.x = player.x;
  view.y = player.y;
  view.facing = DIRECTIONS.indexOf(player.facing);
  view.motion = MOTIONS.indexOf(player.motion);
  view.seq = player.seq;
  view.act = player.act ? CHARACTER_ACTIONS.indexOf(player.act) + 1 : 0;
  view.acts = player.acts % 65536;
  view.title = player.title ?? '';
  view.look = encodeLook(player.look);
}
/**
 * What every client sees of a natural resource: where, how damaged, and whether it stands right now; once
 * felled, the side it fell to (−1 left, 1 right, 0 none: lot 4.9), so that everyone sees it fall; and
 * whether a fruit tree bears its fruit (lot 4.10), so that everyone sees it shaken off and growing back.
 */
const ResourceState = schema(
  {
    def: t.string(),
    x: t.int16(),
    y: t.int16(),
    hits: t.uint8(),
    present: t.boolean(),
    fall: t.int8(),
    fruit: t.boolean(),
  },
  'ResourceState',
);
type ResourceView = InstanceType<typeof ResourceState>;

function mirrorResource(view: ResourceView, thing: ResourceThing, fruit: boolean, fell?: -1 | 1): void {
  view.def = thing.def;
  view.x = thing.x;
  view.y = thing.y;
  view.hits = thing.hits ?? 0;
  view.present = isPresent(thing);
  const fall = view.present ? 0 : (fell ?? view.fall ?? 0);
  if (view.fall !== fall) view.fall = fall;
  if (view.fruit !== fruit) view.fruit = fruit;
}

/**
 * Something lying on the ground (lot 4.9), keyed by its id: what and how many, where (world source
 * pixels), and, for the eye only, where it sprang from and how long after it appeared (a tree's crown
 * meets the ground first). A client that finds it there on arriving shows it lying still.
 */
const DropState = schema(
  { item: t.string(), qty: t.uint16(), x: t.int16(), y: t.int16(), ox: t.int16(), oy: t.int16(), delay: t.uint16() },
  'DropState',
);
type DropView = InstanceType<typeof DropState>;
type DropViews = MapSchema<DropView>;

function dropView(drop: GroundDrop, spring?: DropSpring): DropView {
  const view = new DropState();
  Object.assign(view, {
    item: drop.item,
    qty: drop.qty,
    x: drop.x,
    y: drop.y,
    ox: spring?.x ?? drop.x,
    oy: spring?.y ?? drop.y,
    delay: spring?.afterMs ?? 0,
  });
  return view;
}

/**
 * The field, keyed by tile ("x,y"): a large island has thousands of tiles of it, so each entry is as small
 * as can be (no identifier, no coordinates besides its key). A tilled tile is only whether it is wet now (a
 * plain boolean, no object); a crop (one per tile) is its stage now and whether it is ripe, growth being
 * counted on the server.
 */
const CropState = schema({ def: t.string(), stage: t.uint8(), ripe: t.boolean() }, 'CropState');
/**
 * A placed object (keyed by its id): what it is and where (lot 3.6), and whether someone has it open (a
 * chest, its lid up for everyone). What a chest holds is sent only to those who open it.
 */
const ObjectState = schema({ def: t.string(), x: t.int16(), y: t.int16(), open: t.boolean() }, 'ObjectState');

const IslandState = schema(
  {
    players: t.map(PlayerState),
    resources: t.map(ResourceState),
    soil: t.map('boolean'),
    crops: t.map(CropState),
    farmVersion: t.uint32(),
    objects: t.map(ObjectState),
    drops: t.map(DropState),
    /** Counts the changes to `drops` (lot 4.9), as `farmVersion` does the field's: clients look only then. */
    dropsVersion: t.uint32(),
  },
  'IslandState',
);
type Players = MapSchema<InstanceType<typeof PlayerState>>;
type Resources = MapSchema<ResourceView>;
type SoilViews = MapSchema<boolean>;
type CropViews = MapSchema<InstanceType<typeof CropState>>;
type ObjectViews = MapSchema<InstanceType<typeof ObjectState>>;

/** How often resources are checked for regrowth (server time). */
const REGROW_CHECK_MS = 1_000;
/** How often what lies on the ground is offered to whoever stands near (lot 4.9). */
const COLLECT_CHECK_MS = 100;

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;

/** The room class, closed over the server's dependencies (never taken from client options). */
/** The close codes the server sends a player away with (never a network drop). */
const SERVER_CODES: ReadonlySet<number> = new Set(Object.values(GAME_CODES));

export function islandRoomClass(deps: IslandRoomDependencies, registry: RoomRegistry = new Map()) {
  return class IslandRoom extends Room {
    override maxClients = MAX_PLAYERS;
    override autoDispose = false; // the grace period decides when an empty room unloads
    override patchRate = 50; // state patches at 20 Hz, one per movement step

    #core: IslandCore | undefined;
    #timers: NodeJS.Timeout[] = [];
    #drain: NodeJS.Timeout | undefined;
    /** Closes every chest a departing client had open (set once the island is loaded). */
    #closeChests: (client: Client) => void = () => undefined;
    /**
     * The seat (Colyseus session) holding each character present. Only that seat's departure takes the
     * character away: a seat refused on arrival, or one replaced by the same character's new connection,
     * leaves it be (a late departure used to take the character from its new seat, leaving a ghost).
     */
    readonly #seats = new Map<string, string>();
    /** Dropped seats in their reconnection window, and how to end the wait. */
    readonly #waiting = new Map<string, Deferred<Client>>();
    /** Seats the server sent away (access withdrawn): no place is kept for their return. */
    readonly #sentAway = new Set<string>();

    /**
     * Runs during matchmaking, BEFORE any room is found or created: without a valid ticket for this island,
     * nothing is loaded. Who may enter is the admission rule's decision (the owner only, by default).
     */
    static override async onAuth(_token: string, options: unknown): Promise<SeatAuth> {
      const islandId = field(options, 'islandId');
      const ticket = field(options, 'ticket');
      if (typeof islandId !== 'string' || !UUID.test(islandId) || typeof ticket !== 'string' || !TICKET.test(ticket)) {
        throw new ServerError(GAME_CODES.ticketRefused, 'ticket refused');
      }
      const consumed = await consumeConnectionTicket(deps.db, ticket, islandId);
      const seat = consumed ? await (deps.admit ?? membersOnly)(deps.db, consumed.accountId, islandId) : null;
      if (!seat) throw new ServerError(GAME_CODES.ticketRefused, 'ticket refused');
      return seat;
    }

    override async onCreate(options: unknown): Promise<void> {
      const islandId = field(options, 'islandId');
      if (typeof islandId !== 'string' || !UUID.test(islandId))
        throw new ServerError(GAME_CODES.islandUnavailable, 'invalid island');
      const started = performance.now();
      try {
        this.#core = await IslandCore.open(deps.db, islandId, {
          holderId: deps.holderId,
          leaseTtlMs: deps.timings.leaseTtlMs,
          content: deps.content,
          ...(deps.timings.restorePointMs ? { restorePointMs: deps.timings.restorePointMs } : {}),
          ...(deps.clock ? { clock: deps.clock } : {}),
        });
      } catch (error) {
        if (!(error instanceof IslandUnavailableError)) deps.log(`island ${islandId} failed to open: ${String(error)}`);
        throw new ServerError(GAME_CODES.islandUnavailable, 'island unavailable');
      }
      deps.metrics.wakeSeconds.observe((performance.now() - started) / 1000);
      deps.metrics.roomsActive.inc();
      this.setState(new IslandState());
      registry.set(islandId, this);
      (this.state as { farmVersion: number }).farmVersion = 0; // a schema number starts undefined
      (this.state as { dropsVersion: number }).dropsVersion = 0;
      const core = this.#core;
      const clock = deps.clock ?? Date.now;
      const resources = (this.state as { resources: Resources }).resources;
      const syncResource = (id: string, fell?: -1 | 1): void => {
        const thing = core.document.resources.find((r) => r.id === id);
        if (!thing) {
          resources.delete(id); // gone for good
          return;
        }
        const view = resources.get(id) ?? new ResourceState();
        mirrorResource(view, thing, bearsFruit(thing, core.catalog.harvest(thing.def), clock()), fell);
        if (!resources.has(id)) resources.set(id, view);
      };
      const dropViews = (this.state as { drops: DropViews }).drops;
      for (const drop of core.document.drops) dropViews.set(drop.id, dropView(drop));
      const dropsChanged = (): void => {
        const state = this.state as { dropsVersion: number };
        state.dropsVersion = (state.dropsVersion + 1) % 0x1_0000_0000;
      };
      /** What lay on the ground and was picked up: everyone sees it fly to whoever took it. */
      const collect = (): void => {
        const pickups = core.collect();
        if (pickups.length === 0) return;
        const picks: PickedMessage['picks'][number][] = [];
        const takers = new Set<string>();
        for (const pickup of pickups) {
          const view = dropViews.get(pickup.drop);
          if (pickup.left > 0 && view) view.qty = pickup.left;
          else dropViews.delete(pickup.drop);
          dropsChanged();
          const seat = this.#seats.get(pickup.by);
          if (seat) picks.push({ drop: pickup.drop, by: seat, item: pickup.item, qty: pickup.qty, left: pickup.left });
          takers.add(pickup.by);
        }
        // The message goes before the next patch: a client sees the flight start, then the thing gone.
        if (picks.length > 0) this.broadcast(PICKED_MESSAGE, { picks } satisfies PickedMessage);
        for (const characterId of takers) {
          const seat = this.#seats.get(characterId);
          const client = this.clients.find((c) => c.sessionId === seat);
          if (client) this.#sendInventory(client, core, characterId);
        }
      };
      const { soil: soilViews, crops: cropViews } = this.state as { soil: SoilViews; crops: CropViews };
      /** Soil and crops as they stand at server time `now`: wet or dry, stage, ripe (counted, not simulated). */
      const farmState = this.state as { farmVersion: number };
      /**
       * Soil and crops as they stand at server time `now`: wet or dry, stage, ripe (counted, not simulated).
       * Only what changed is written (and so sent); `farmVersion` counts the changes, so that clients look
       * at the field only when it moved.
       */
      const syncFarm = (now = (deps.clock ?? Date.now)()): void => {
        const document = core.document;
        let changed = false;
        const soilAt = new Map<string, SoilTile>();
        for (const tile of document.soil) {
          const key = `${tile.x},${tile.y}`;
          soilAt.set(key, tile);
          const watered = (tile.wateredUntil ?? 0) > now;
          if (soilViews.get(key) !== watered) {
            soilViews.set(key, watered);
            changed = true;
          }
        }
        for (const key of [...soilViews.keys()]) {
          if (soilAt.has(key)) continue;
          soilViews.delete(key);
          changed = true;
        }
        const cropTiles = new Set<string>();
        for (const crop of document.crops) {
          const key = `${crop.x},${crop.y}`;
          const rule = core.catalog.crop(crop.def);
          if (!rule) continue;
          cropTiles.add(key);
          const progress = cropProgress(crop, soilAt.get(key), rule, now);
          const stage = cropStage(rule, progress);
          const ripe = isRipe(rule, progress);
          const view = cropViews.get(key);
          if (!view) {
            const created = new CropState();
            Object.assign(created, { def: crop.def, stage, ripe });
            cropViews.set(key, created);
            changed = true;
          } else if (view.def !== crop.def || view.stage !== stage || view.ripe !== ripe) {
            // Another crop on the same tile (harvested and sown again within a second) is the same entry.
            if (view.def !== crop.def) view.def = crop.def;
            if (view.stage !== stage) view.stage = stage;
            if (view.ripe !== ripe) view.ripe = ripe;
            changed = true;
          }
        }
        for (const key of [...cropViews.keys()]) {
          if (cropTiles.has(key)) continue;
          cropViews.delete(key);
          changed = true;
        }
        if (changed) farmState.farmVersion = (farmState.farmVersion + 1) % 0x1_0000_0000;
      };
      const objectViews = (this.state as { objects: ObjectViews }).objects;
      /** The placed objects as they are: added, moved or gone. */
      const syncObjects = (): void => {
        const ids = new Set<string>();
        for (const thing of core.document.objects) {
          ids.add(thing.id);
          const view = objectViews.get(thing.id);
          if (view && view.def === thing.def && view.x === thing.x && view.y === thing.y) continue;
          // A chest moved (build mode, lot 4.4) closes for whoever had it open: it went with what it holds.
          if (view) closeFor(thing.id);
          const next = view ?? new ObjectState();
          Object.assign(next, { def: thing.def, x: thing.x, y: thing.y, open: viewers.has(thing.id) });
          if (!view) objectViews.set(thing.id, next);
        }
        for (const id of [...objectViews.keys()]) if (!ids.has(id)) objectViews.delete(id);
        // A chest taken back: whoever had it open sees it close.
        for (const chest of [...viewers.keys()]) if (!ids.has(chest)) closeFor(chest);
      };
      /** Whoever has a chest open sees it close (it went, or moved away). */
      const closeFor = (chest: string): void => {
        const gone: ChestContentsMessage = { chest, slots: null };
        for (const client of viewers.get(chest) ?? []) client.send(CHEST_CONTENTS_MESSAGE, gone);
        viewers.delete(chest);
      };
      /** Who has each chest open: they are sent its contents on every change. */
      const viewers = new Map<string, Set<Client>>();
      const sendContents = (chest: string): void => {
        const message: ChestContentsMessage = { chest, slots: core.chestSlots(chest) };
        for (const client of viewers.get(chest) ?? []) client.send(CHEST_CONTENTS_MESSAGE, message);
      };
      const setOpen = (chest: string): void => {
        const view = objectViews.get(chest);
        const open = (viewers.get(chest)?.size ?? 0) > 0;
        if (view && view.open !== open) view.open = open;
      };
      this.#closeChests = (client: Client): void => {
        for (const [chest, clients] of viewers) {
          if (!clients.delete(client)) continue;
          if (clients.size === 0) viewers.delete(chest);
          setOpen(chest);
        }
      };
      core.regrow(); // what grew back while the island was unloaded
      for (const thing of core.document.resources) syncResource(thing.id);
      syncFarm();
      syncObjects();
      this.onMessage(USE_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const request = parseUseRequest(raw);
        if (!auth || !request) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        const report = core.act(auth.characterId, request);
        if (report.outcome === 'too-fast') deps.metrics.rejectedMessages.inc();
        if (report.changed) syncResource(report.changed, report.fell);
        for (const drop of report.dropped ?? []) dropViews.set(drop.id, dropView(drop, report.springs?.[drop.id]));
        if (report.dropped?.length) dropsChanged();
        if (report.outcome !== 'nothing' && report.outcome !== 'too-fast') syncFarm();
        if (report.outcome === 'placed' || report.outcome === 'removed') syncObjects();
        const actor = core.players.get(auth.characterId);
        const actorView = (this.state as { players: Players }).players.get(client.sessionId);
        if (actor && actorView) mirror(actorView, actor); // everyone sees the character act
        const result: ResultMessage = {
          id: request.id,
          outcome: report.outcome,
          replayed: report.replayed,
          ...(report.bonus ? { bonus: report.bonus } : {}),
        };
        client.send(RESULT_MESSAGE, result);
        if (report.inventoryChanged || report.progressed || report.found || report.ready)
          this.#sendInventory(client, core, auth.characterId);
      });
      // The merchant's crate (lot 6.3): items of one's bag for Solins; saved at once, like an extension.
      this.onMessage(SELL_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const request = parseSellRequest(raw);
        if (!auth || !request) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        const report = core.sell(auth.characterId, request);
        if (report.outcome === 'too-fast') deps.metrics.rejectedMessages.inc();
        client.send(RESULT_MESSAGE, {
          id: request.id,
          outcome: report.outcome,
          replayed: report.replayed,
        } satisfies ResultMessage);
        if (report.inventoryChanged) {
          this.#sendInventory(client, core, auth.characterId);
          void this.#save();
        }
      });
      // The merchant's counter (lot 6.4): bought with Solins, into the bag; saved at once.
      this.onMessage(BUY_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const request = parseSellRequest(raw);
        if (!auth || !request) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        const report = core.buy(auth.characterId, request);
        if (report.outcome === 'too-fast') deps.metrics.rejectedMessages.inc();
        client.send(RESULT_MESSAGE, {
          id: request.id,
          outcome: report.outcome,
          replayed: report.replayed,
        } satisfies ResultMessage);
        if (report.inventoryChanged) {
          this.#sendInventory(client, core, auth.characterId);
          void this.#save();
        }
      });
      this.onMessage(CRAFT_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const request = parseCraftRequest(raw);
        if (!auth || !request) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        const report = core.craft(auth.characterId, request);
        if (report.outcome === 'too-fast') deps.metrics.rejectedMessages.inc();
        const result: ResultMessage = {
          id: request.id,
          outcome: report.outcome,
          replayed: report.replayed,
          ...(report.bonus ? { bonus: report.bonus } : {}),
        };
        client.send(RESULT_MESSAGE, result);
        if (report.inventoryChanged || report.progressed || report.found || report.ready)
          this.#sendInventory(client, core, auth.characterId);
      });
      // Titles (lot 5.6): worn when reached, seen by everyone with the state.
      this.onMessage(TITLE_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const request = parseTitleRequest(raw);
        if (!auth || !request) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        if (!core.setTitle(auth.characterId, request)) return;
        const player = core.players.get(auth.characterId);
        const view = (this.state as { players: Players }).players.get(client.sessionId);
        if (player && view) mirror(view, player);
        this.#sendInventory(client, core, auth.characterId);
      });
      // The wardrobe (lot 5.8b): a look among the cosmetics earned, seen by everyone.
      this.onMessage(LOOK_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const look = parseLookRequest(raw);
        if (!auth || !look) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        if (!core.setLook(auth.characterId, look)) return;
        const player = core.players.get(auth.characterId);
        const view = (this.state as { players: Players }).players.get(client.sessionId);
        if (player && view) mirror(view, player);
        this.#sendInventory(client, core, auth.characterId);
      });
      // The letters (lot 5.5): a reward received, into the bag of who asked.
      this.onMessage(CLAIM_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const request = parseClaimRequest(raw);
        if (!auth || !request) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        const report = core.claim(auth.characterId, request);
        if (report.outcome === 'too-fast') deps.metrics.rejectedMessages.inc();
        const result: ResultMessage = { id: request.id, outcome: report.outcome, replayed: report.replayed };
        client.send(RESULT_MESSAGE, result);
        if (report.inventoryChanged) this.#sendInventory(client, core, auth.characterId);
      });
      // Build mode (lot 4.4): placed, moved or taken back objects are shown to everyone with the state.
      this.onMessage(BUILD_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const request = parseBuildRequest(raw);
        if (!auth || !request) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        const report = core.build(auth.characterId, request);
        if (report.outcome === 'too-fast') deps.metrics.rejectedMessages.inc();
        if (!report.replayed && ['placed', 'moved', 'removed'].includes(report.outcome)) syncObjects();
        const result: ResultMessage = {
          id: request.id,
          outcome: report.outcome,
          replayed: report.replayed,
          ...(report.bonus ? { bonus: report.bonus } : {}),
        };
        client.send(RESULT_MESSAGE, result);
        if (report.inventoryChanged || report.progressed || report.found || report.ready)
          this.#sendInventory(client, core, auth.characterId);
      });
      // Extensions (phase 4): applied at once, shown to everyone, saved at once (level A), then answered.
      this.onMessage(EXTEND_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const request = parseExtendRequest(raw);
        if (!auth || !request) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        const report = core.extend(auth.characterId, request);
        if (report.outcome === 'too-fast') deps.metrics.rejectedMessages.inc();
        const answer = (): void => {
          const result: ResultMessage = {
            id: request.id,
            outcome: report.outcome,
            replayed: report.replayed,
            ...(report.bonus ? { bonus: report.bonus } : {}),
          };
          client.send(RESULT_MESSAGE, result);
          if (report.inventoryChanged || report.progressed || report.found || report.ready)
            this.#sendInventory(client, core, auth.characterId);
        };
        if (report.outcome !== 'extended' || report.replayed) return answer();
        const shape: IslandShapeMessage = { modules: core.document.modules, decor: core.document.decor };
        this.broadcast(ISLAND_SHAPE_MESSAGE, shape);
        for (const thing of core.document.resources) if (!resources.has(thing.id)) syncResource(thing.id);
        void this.#save().finally(answer);
      });
      this.onMessage(CHEST_OPEN_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const chest = parseChestId(raw);
        const player = auth && core.players.get(auth.characterId);
        const thing = chest ? core.document.objects.find((o) => o.id === chest) : undefined;
        if (!chest || !player || !thing || core.chestSlots(chest) === null) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        // The chests are the island's: only those allowed to use them see inside.
        if (!auth || !can(auth.permissions, 'chests') || !withinReachOf(player, thing, core.catalog)) {
          client.send(CHEST_CONTENTS_MESSAGE, { chest, slots: null } satisfies ChestContentsMessage);
          return;
        }
        const clients = viewers.get(chest) ?? new Set<Client>();
        clients.add(client);
        viewers.set(chest, clients);
        setOpen(chest);
        client.send(CHEST_CONTENTS_MESSAGE, { chest, slots: core.chestSlots(chest) } satisfies ChestContentsMessage);
      });
      this.onMessage(CHEST_CLOSE_MESSAGE, (client: Client, raw: unknown) => {
        const chest = parseChestId(raw);
        const clients = chest ? viewers.get(chest) : undefined;
        if (!chest || !clients) return;
        clients.delete(client);
        if (clients.size === 0) viewers.delete(chest);
        setOpen(chest);
      });
      this.onMessage(CHEST_MOVE_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const request = parseChestMove(raw);
        if (!auth || !request) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        const report = core.chestMove(auth.characterId, request);
        if (report.outcome === 'too-fast') deps.metrics.rejectedMessages.inc();
        const result: ResultMessage = {
          id: request.id,
          outcome: report.outcome,
          replayed: report.replayed,
          ...(report.bonus ? { bonus: report.bonus } : {}),
        };
        client.send(RESULT_MESSAGE, result);
        if (report.inventoryChanged || report.progressed || report.found || report.ready)
          this.#sendInventory(client, core, auth.characterId);
        // Everyone who has it open sees what it holds now (the mover too, even when refused: the truth).
        if (report.changed || report.outcome !== 'moved') sendContents(request.chest);
      });
      this.onMessage(MOVE_ITEMS_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const request = parseMoveItems(raw);
        if (!auth || !request) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        const report = core.moveItems(auth.characterId, request);
        if (report.outcome === 'too-fast') deps.metrics.rejectedMessages.inc();
        const result: ResultMessage = {
          id: request.id,
          outcome: report.outcome,
          replayed: report.replayed,
          ...(report.bonus ? { bonus: report.bonus } : {}),
        };
        client.send(RESULT_MESSAGE, result);
        // Always: a refused move leaves the client's prediction to be corrected.
        this.#sendInventory(client, core, auth.characterId);
      });
      this.onMessage(MOVE_MESSAGE, (client: Client, raw: unknown) => {
        const auth = client.auth as SeatAuth | undefined;
        const view = (this.state as { players: Players }).players.get(client.sessionId);
        const input = parseMoveMessage(raw);
        if (!auth || !view || !input) {
          deps.metrics.rejectedMessages.inc();
          return;
        }
        const outcome = core.move(auth.characterId, input, performance.now());
        if (outcome === 'dropped') deps.metrics.rejectedMessages.inc(); // faster than the step rate
        const player = core.players.get(auth.characterId);
        if (outcome !== 'ignored' && player) mirror(view, player);
      });
      this.#timers.push(
        setInterval(() => void this.#save(), deps.timings.checkpointMs),
        setInterval(() => {
          for (const id of core.regrow()) syncResource(id);
          syncFarm(); // crops grow and soils dry, at server time
        }, REGROW_CHECK_MS),
        setInterval(collect, COLLECT_CHECK_MS),
        setInterval(() => {
          void core.renew().then((kept) => {
            if (!kept) void this.disconnect(GAME_CODES.roomClosed); // another process owns the island now
          });
        }, deps.timings.leaseTtlMs / 3),
      );
      this.#scheduleDrain(); // a seat reserved but never taken must not keep the island loaded
    }

    override async onJoin(client: Client): Promise<void> {
      const auth = client.auth as SeatAuth | undefined;
      const core = this.#core;
      if (!core || !auth || auth.islandId !== core.islandId)
        throw new ServerError(GAME_CODES.ticketRefused, 'ticket refused');
      const players = (this.state as { players: Players }).players;
      const held = this.#seats.get(auth.characterId);
      if (held !== undefined) {
        // One presence per character: a second tab is refused rather than shown twice. But a seat waiting
        // in its reconnection window is the same player come back on a new connection (a reloaded tab, a
        // reconnection the client gave up): the new seat takes the character over at once, where it stood,
        // and the old one is turned away.
        const waiting = this.#waiting.get(held);
        const player = waiting ? core.takeOver(auth.characterId, auth.permissions) : undefined;
        if (!waiting || !player) throw new ServerError(GAME_CODES.alreadyHere, 'already on the island');
        this.#seats.set(auth.characterId, client.sessionId);
        this.#waiting.delete(held);
        (waiting.reject as (reason: Error) => void)(new Error('replaced by a new connection')); // typed Function by Colyseus
        players.delete(held);
        const view = new PlayerState();
        view.name = player.characterName;
        mirror(view, player);
        players.set(client.sessionId, view);
      } else {
        // The seat is held from now on (core.join waits for the database): a second join of the same
        // character in the meantime is refused, not admitted twice.
        this.#seats.set(auth.characterId, client.sessionId);
        try {
          const player = await core.join(auth.characterId, auth.characterName, auth.permissions);
          const view = new PlayerState();
          view.name = player.characterName;
          mirror(view, player);
          players.set(client.sessionId, view);
          deps.metrics.players.inc();
        } catch (error) {
          this.#seats.delete(auth.characterId);
          throw new ServerError(
            error instanceof IslandUnavailableError && error.message.includes('full')
              ? GAME_CODES.islandFull
              : GAME_CODES.islandUnavailable,
            error instanceof Error ? error.message : 'island unavailable',
          );
        }
      }
      this.#cancelDrain();
      // The field and what lies on the ground travel in the state (they change, and may be thousands of
      // tiles or hundreds of things): not twice on arrival.
      client.send(ISLAND_MESSAGE, { ...core.document, soil: [], crops: [], drops: [] });
      this.#sendInventory(client, core, auth.characterId);
      client.send(ROLE_MESSAGE, { role: auth.role, permissions: auth.permissions } satisfies RoleMessage);
      // The server's time (lot 5.7): every player sees the same hour of the common clock.
      client.send(CLOCK_MESSAGE, { now: (deps.clock ?? Date.now)() } satisfies ClockMessage);
    }

    /**
     * Applies the island's memberships as they are now to the players present: a removed member is sent
     * away at once, a changed one gets their new permissions (and is told).
     */
    async refreshAccess(): Promise<void> {
      const core = this.#core;
      if (!core) return;
      for (const client of [...this.clients]) {
        const auth = client.auth as SeatAuth | undefined;
        if (!auth) continue;
        const membership = await findMembership(deps.db, core.islandId, auth.accountId);
        if (!membership) {
          this.#sentAway.add(client.sessionId);
          client.leave(GAME_CODES.accessRevoked, 'access withdrawn');
          continue;
        }
        if (membership.role === auth.role && membership.permissions === auth.permissions) continue;
        auth.role = membership.role;
        auth.permissions = membership.permissions;
        core.setPermissions(auth.characterId, membership.permissions);
        client.send(ROLE_MESSAGE, { role: auth.role, permissions: auth.permissions } satisfies RoleMessage);
      }
    }

    /**
     * A dropped connection (network blip, reloaded tab) keeps its place for a while. The window closing
     * without a return is the ordinary end of a drop, not an error: Colyseus then calls onLeave, which
     * frees the place (lot 3.9: the rejection used to reach the logs as "onDrop error" for every one).
     */
    override async onDrop(client: Client, code?: number): Promise<void> {
      // Colyseus takes any departure the server asked for with a code of its own for a drop: sent away
      // (access withdrawn, the island closing), a player gets no window to come back to the seat (a
      // removed member used to be able to rejoin it with its reconnection token), and leaves at once.
      if (this.#sentAway.delete(client.sessionId) || (code !== undefined && SERVER_CODES.has(code))) return;
      const reconnection = this.allowReconnection(client, deps.timings.reconnectSeconds);
      this.#waiting.set(client.sessionId, reconnection);
      await reconnection.catch(() => undefined);
      this.#waiting.delete(client.sessionId);
    }

    /** The player left for good (by choice, or the reconnection window closed). */
    override async onLeave(client: Client): Promise<void> {
      this.#closeChests(client);
      const auth = client.auth as SeatAuth | undefined;
      const players = (this.state as { players: Players } | undefined)?.players;
      if (players?.has(client.sessionId)) {
        players.delete(client.sessionId);
        deps.metrics.players.dec();
      }
      // A departure may come after the server began to shut down (a player in their reconnection window):
      // a failed save or release is not fatal, the session's lease simply expires (fencing protects it).
      // Only the seat holding the character takes it away (see #seats).
      if (auth && this.#seats.get(auth.characterId) === client.sessionId) {
        this.#seats.delete(auth.characterId);
        await this.#core?.leave(auth.characterId).catch((error: unknown) => {
          deps.log(
            `island ${this.#core?.islandId ?? '?'}: departure of ${auth.characterId} not saved: ${String(error)}`,
          );
        });
      }
      if (this.clients.length === 0) this.#scheduleDrain();
    }

    override async onDispose(): Promise<void> {
      if (this.#core && registry.get(this.#core.islandId) === this) registry.delete(this.#core.islandId);
      for (const timer of this.#timers) clearInterval(timer);
      this.#cancelDrain();
      if (this.#core) {
        await this.#core.close();
        deps.metrics.roomsActive.dec();
      }
    }

    /** A character's own inventory, to that character's client only. */
    #sendInventory(client: Client, core: IslandCore, characterId: string): void {
      const slots = core.slotsOf(characterId);
      const progress = core.progressOf(characterId);
      const solins = core.solinsOf(characterId) ?? 0;
      if (slots && progress) client.send(INVENTORY_MESSAGE, { slots, progress, solins } satisfies InventoryMessage);
    }

    async #save(): Promise<void> {
      const core = this.#core;
      if (!core || core.isClosed) return;
      const started = performance.now();
      try {
        await core.checkpoint();
        deps.metrics.checkpointSeconds.observe((performance.now() - started) / 1000);
      } catch (error) {
        deps.metrics.checkpointFailures.inc();
        deps.log(`island ${core.islandId}: checkpoint failed: ${String(error)}`);
        if (core.isClosed) await this.disconnect(GAME_CODES.roomClosed);
      }
    }

    #scheduleDrain(): void {
      this.#cancelDrain();
      this.#drain = setTimeout(() => {
        if (this.clients.length === 0) void this.disconnect();
      }, deps.timings.graceMs);
    }

    #cancelDrain(): void {
      if (this.#drain) clearTimeout(this.#drain);
      this.#drain = undefined;
    }
  };
}
