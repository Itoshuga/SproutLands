// Authoritative island room, independent of the network transport (ADR 0004).
// - Actions run one at a time on the single JS thread: two harvests of the same crop cannot both win.
// - Each player's recent request ids are remembered: a retried request returns the original result.
// - Checkpoints snapshot the state synchronously (consistent cut), then persist it asynchronously in
//   one fenced transaction. Losing the lease turns the room read-only and closes it.
import type { Db } from './db.ts';
import {
  acquireCharacterSession,
  acquireIslandLease,
  releaseCharacterSession,
  releaseIslandLease,
  renewCharacterSessions,
  renewIslandLease,
} from './leases.ts';
import {
  checkpoint,
  type CheckpointHooks,
  FencedError,
  type Inventory,
  ISLAND_SIZE,
  type IslandDocument,
  loadInventory,
  loadIsland,
} from './store.ts';

export const MAX_PLAYERS = 8;
const REMEMBERED_REQUESTS = 256;

export interface Clock {
  now(): number;
}

export type ActionResult =
  | { readonly ok: true; readonly item?: string; readonly inventoryCount?: number }
  | {
      readonly ok: false;
      readonly reason: 'not_ripe' | 'empty' | 'occupied' | 'out_of_bounds' | 'not_joined' | 'room_closed';
    };

interface Player {
  readonly sessionEpoch: number;
  inventory: Inventory;
  dirty: boolean;
  readonly results: Map<string, ActionResult>;
}

export interface RoomOptions {
  readonly holderId: string;
  readonly clock: Clock;
  readonly leaseTtlMs: number;
}

export class RoomUnavailableError extends Error {}

export class IslandRoom {
  private readonly players = new Map<string, Player>();
  private islandDirty = false;
  private closed = false;
  private saving: Promise<void> = Promise.resolve();
  /** Characters that left since the last checkpoint: their final inventory must still be written. */
  private readonly departed = new Map<string, Player>();

  private readonly db: Db;
  readonly islandId: string;
  private readonly options: RoomOptions;
  readonly epoch: number;
  private readonly document: IslandDocument;
  stateVersion: number;

  private constructor(
    db: Db,
    islandId: string,
    options: RoomOptions,
    epoch: number,
    document: IslandDocument,
    stateVersion: number,
  ) {
    this.db = db;
    this.islandId = islandId;
    this.options = options;
    this.epoch = epoch;
    this.document = document;
    this.stateVersion = stateVersion;
  }

  static async open(db: Db, islandId: string, options: RoomOptions): Promise<IslandRoom> {
    const epoch = await acquireIslandLease(db, islandId, options.holderId, options.leaseTtlMs);
    if (epoch === null) throw new RoomUnavailableError(`island ${islandId} is held by another room`);
    const { document, stateVersion } = await loadIsland(db, islandId);
    return new IslandRoom(db, islandId, options, epoch, document, stateVersion);
  }

  get isClosed(): boolean {
    return this.closed;
  }

  get playerCount(): number {
    return this.players.size;
  }

  async join(characterId: string): Promise<Inventory> {
    if (this.closed) throw new RoomUnavailableError('room closed');
    if (this.players.has(characterId)) return { ...this.players.get(characterId)?.inventory };
    if (this.players.size >= MAX_PLAYERS) throw new RoomUnavailableError('island is full');
    const sessionEpoch = await acquireCharacterSession(
      this.db,
      characterId,
      this.islandId,
      this.options.holderId,
      this.options.leaseTtlMs,
    );
    if (sessionEpoch === null) throw new RoomUnavailableError(`character ${characterId} is playing elsewhere`);
    const inventory = await loadInventory(this.db, characterId);
    this.players.set(characterId, { sessionEpoch, inventory, dirty: false, results: new Map() });
    return { ...inventory };
  }

  async leave(characterId: string): Promise<void> {
    const player = this.players.get(characterId);
    if (!player) return;
    this.players.delete(characterId);
    this.departed.set(characterId, player);
    await this.checkpoint();
    if (!this.closed) await releaseCharacterSession(this.db, characterId, this.options.holderId, player.sessionEpoch);
  }

  /** Crop stage evaluated lazily from server time: no simulation runs while the island is unloaded. */
  isRipe(x: number, y: number): boolean {
    const crop = this.document.crops[`${x},${y}`];
    return crop !== undefined && this.options.clock.now() >= crop.plantedAt + crop.growMs;
  }

  harvest(characterId: string, requestId: string, x: number, y: number): ActionResult {
    return this.remember(characterId, requestId, (player) => {
      if (!inBounds(x, y)) return { ok: false, reason: 'out_of_bounds' };
      const key = `${x},${y}`;
      const crop = this.document.crops[key];
      if (!crop) return { ok: false, reason: 'empty' };
      if (!this.isRipe(x, y)) return { ok: false, reason: 'not_ripe' };
      delete this.document.crops[key];
      const count = (player.inventory[crop.item] ?? 0) + 1;
      player.inventory[crop.item] = count;
      player.dirty = true;
      this.islandDirty = true;
      return { ok: true, item: crop.item, inventoryCount: count };
    });
  }

  plant(characterId: string, requestId: string, x: number, y: number, growMs: number): ActionResult {
    return this.remember(characterId, requestId, () => {
      if (!inBounds(x, y)) return { ok: false, reason: 'out_of_bounds' };
      const key = `${x},${y}`;
      if (this.document.crops[key]) return { ok: false, reason: 'occupied' };
      this.document.crops[key] = { item: 'crop.carrot', plantedAt: this.options.clock.now(), growMs };
      this.islandDirty = true;
      return { ok: true };
    });
  }

  private remember(characterId: string, requestId: string, apply: (player: Player) => ActionResult): ActionResult {
    if (this.closed) return { ok: false, reason: 'room_closed' };
    const player = this.players.get(characterId);
    if (!player) return { ok: false, reason: 'not_joined' };
    const previous = player.results.get(requestId);
    if (previous) return previous;
    const result = apply(player);
    player.results.set(requestId, result);
    if (player.results.size > REMEMBERED_REQUESTS) {
      const oldest = player.results.keys().next().value;
      if (oldest !== undefined) player.results.delete(oldest);
    }
    return result;
  }

  /** Persists pending changes. Checkpoints are serialised; a lost lease closes the room. */
  checkpoint(hooks?: CheckpointHooks): Promise<void> {
    const run = this.saving.then(() => this.persist(hooks));
    // The queue must survive a failed save: chaining on a rejected promise would fail every later checkpoint.
    this.saving = run.catch(() => undefined);
    return run;
  }

  private async persist(hooks?: CheckpointHooks): Promise<void> {
    if (this.closed) return;
    for (const [id, p] of this.departed) if (!p.dirty) this.departed.delete(id); // nothing left to write
    const changed = [...this.players.entries(), ...this.departed.entries()].filter(([, p]) => p.dirty);
    if (!this.islandDirty && changed.length === 0) return;
    // Consistent cut taken synchronously: no action can interleave before the copy is complete.
    const document = structuredClone(this.document);
    const characters = changed.map(([id, p]) => ({ id, sessionEpoch: p.sessionEpoch, inventory: { ...p.inventory } }));
    const departedNow = [...this.departed.keys()];
    this.islandDirty = false;
    for (const [, p] of changed) p.dirty = false;
    try {
      this.stateVersion = await checkpoint(
        this.db,
        { islandId: this.islandId, holderId: this.options.holderId, epoch: this.epoch, document, characters },
        hooks,
      );
      for (const id of departedNow) this.departed.delete(id);
    } catch (error) {
      if (error instanceof FencedError) {
        this.closed = true; // another room owns the island now: never write again
      } else {
        // Transient failure: keep the changes pending for the next attempt.
        this.islandDirty = true;
        for (const [, p] of changed) p.dirty = true;
      }
      throw error;
    }
  }

  /** Renews the island lease and every character session; closes the room if any was lost. */
  async renew(): Promise<boolean> {
    if (this.closed) return false;
    const islandOk = await renewIslandLease(
      this.db,
      this.islandId,
      this.options.holderId,
      this.epoch,
      this.options.leaseTtlMs,
    );
    const sessions = new Map([...this.players].map(([id, p]) => [id, p.sessionEpoch]));
    const lost = await renewCharacterSessions(this.db, this.options.holderId, sessions, this.options.leaseTtlMs);
    if (!islandOk || lost.length > 0) this.closed = true;
    return !this.closed;
  }

  /** Final checkpoint, then releases every session and the lease. */
  async close(): Promise<void> {
    if (this.closed) return;
    await this.checkpoint();
    for (const [id, p] of this.players)
      await releaseCharacterSession(this.db, id, this.options.holderId, p.sessionEpoch);
    await releaseIslandLease(this.db, this.islandId, this.options.holderId, this.epoch);
    this.players.clear();
    this.closed = true;
  }
}

function inBounds(x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < ISLAND_SIZE && y < ISLAND_SIZE;
}
