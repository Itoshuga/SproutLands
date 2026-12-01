// Authoritative island room core, independent of the network transport (ADR 0004, ADR 0009).
// - It holds the island lease: no other process may write the island while it is open. Losing the lease
//   (a frozen process woken up after another took over) closes it: it never writes again (fencing).
// - Each player holds a character session: a character plays on one island at a time.
// - Checkpoints copy the state synchronously (a consistent cut) and persist it in one fenced transaction,
//   serialized; a failed save keeps the changes pending for the next one.
// - It never runs while nobody is there: the transport closes it after the grace period (lot 2.4).
// - It moves the characters from their inputs, never from a position a client declares, at most one step
//   per input and no faster than the fixed step rate (token bucket): a speed hack gains nothing (lot 2.5).
import { type Content, placementCatalog } from '@cozy/content';
import {
  acquireCharacterSession,
  acquireIslandLease,
  checkpoint,
  type Db,
  FencedError,
  type Inventory,
  loadInventory,
  loadIslandState,
  releaseCharacterSession,
  releaseIslandLease,
  renewCharacterSessions,
  renewIslandLease,
} from '@cozy/persistence';
import {
  type CollisionMap,
  createCollisionMap,
  type Direction,
  type IslandDocument,
  type Motion,
  motionOf,
  MOVEMENT,
  type MoveMessage,
  stepMovement,
  SUBPIXELS,
  TILE,
  validateIslandDocument,
} from '@cozy/shared';

export const MAX_PLAYERS = 8;

export class IslandUnavailableError extends Error {
  override readonly name = 'IslandUnavailableError';
}

export interface CoreOptions {
  /** Identifies this process in leases and sessions. */
  readonly holderId: string;
  readonly leaseTtlMs: number;
  readonly content: Content;
}

export interface PresentPlayer {
  readonly characterId: string;
  readonly characterName: string;
  /** Feet position in sixteenths of a source pixel, at the spawn on arrival (presence: never saved). */
  x: number;
  y: number;
  facing: Direction;
  motion: Motion;
  /** Number of the last movement input received, applied or dropped by the rate limit. */
  seq: number;
}

/** What became of a movement input. */
export type MoveOutcome = 'moved' | 'dropped' | 'ignored';

/** Token bucket of a player's movement inputs: one per fixed step, a short burst tolerated. */
interface InputBudget {
  tokens: number;
  refilledAt: number | undefined;
}

interface Session {
  readonly epoch: number;
  inventory: Inventory;
  dirty: boolean;
}

export class IslandCore {
  readonly islandId: string;
  readonly epoch: number;
  readonly document: IslandDocument;
  readonly players = new Map<string, PresentPlayer>();
  readonly collisions: CollisionMap;
  readonly #budgets = new Map<string, InputBudget>();
  readonly #db: Db;
  readonly #options: CoreOptions;
  readonly #sessions = new Map<string, Session>();
  /** Characters that left since the last checkpoint: their final state must still be written. */
  readonly #departed = new Map<string, Session>();
  #stateVersion: number;
  #islandDirty = false;
  #closed = false;
  #saving: Promise<void> = Promise.resolve();

  private constructor(
    db: Db,
    islandId: string,
    options: CoreOptions,
    epoch: number,
    document: IslandDocument,
    stateVersion: number,
  ) {
    this.#db = db;
    this.islandId = islandId;
    this.#options = options;
    this.epoch = epoch;
    this.document = document;
    this.#stateVersion = stateVersion;
    this.collisions = createCollisionMap(document, placementCatalog(options.content));
  }

  /** Takes the lease, loads and validates the island. Throws IslandUnavailableError when another room holds it. */
  static async open(db: Db, islandId: string, options: CoreOptions): Promise<IslandCore> {
    const epoch = await acquireIslandLease(db, islandId, options.holderId, options.leaseTtlMs);
    if (epoch === null) throw new IslandUnavailableError(`island ${islandId} is open in another room`);
    try {
      const state = await loadIslandState(db, islandId);
      const document = state.document as IslandDocument;
      // A saved island that breaks the rules is never served: it would spread the damage (data model §3).
      const problems = validateIslandDocument(document, placementCatalog(options.content));
      if (state.schemaVersion !== 1 || problems.length > 0) {
        throw new Error(
          `island ${islandId} failed validation: ${problems.join('; ') || `schema ${state.schemaVersion}`}`,
        );
      }
      return new IslandCore(db, islandId, options, epoch, document, state.stateVersion);
    } catch (error) {
      await releaseIslandLease(db, islandId, options.holderId, epoch);
      throw error;
    }
  }

  get isClosed(): boolean {
    return this.#closed;
  }

  get stateVersion(): number {
    return this.#stateVersion;
  }

  /** Takes the character's session and places it at the spawn. Throws when full or playing elsewhere. */
  async join(characterId: string, characterName: string): Promise<PresentPlayer> {
    if (this.#closed) throw new IslandUnavailableError('room closed');
    const present = this.players.get(characterId);
    if (present) return present; // the same character again (another tab): one presence
    if (this.players.size >= MAX_PLAYERS) throw new IslandUnavailableError('island is full');
    const epoch = await acquireCharacterSession(
      this.#db,
      characterId,
      this.islandId,
      this.#options.holderId,
      this.#options.leaseTtlMs,
    );
    if (epoch === null) throw new IslandUnavailableError(`character ${characterId} is playing elsewhere`);
    const inventory = await loadInventory(this.#db, characterId);
    this.#sessions.set(characterId, { epoch, inventory, dirty: false });
    const player: PresentPlayer = {
      characterId,
      characterName,
      x: (this.document.spawn.x * TILE + TILE / 2) * SUBPIXELS,
      y: (this.document.spawn.y * TILE + TILE - 2) * SUBPIXELS,
      facing: 'down',
      motion: 'idle',
      seq: 0,
    };
    this.players.set(characterId, player);
    this.#budgets.set(characterId, { tokens: MOVEMENT.burstSteps, refilledAt: undefined });
    return player;
  }

  /** The character leaves for good: its state is saved, then its session released. */
  async leave(characterId: string): Promise<void> {
    const session = this.#sessions.get(characterId);
    if (!session || this.#closed) return; // closed: every session was saved and released already
    this.#sessions.delete(characterId);
    this.players.delete(characterId);
    this.#budgets.delete(characterId);
    this.#departed.set(characterId, session);
    await this.checkpoint().catch(() => undefined); // a failed save stays pending; the lease decides
    if (!this.#closed) await releaseCharacterSession(this.#db, characterId, this.#options.holderId, session.epoch);
  }

  /**
   * Applies one movement input of a present character. Inputs out of order are ignored; inputs beyond the
   * rate are dropped but acknowledged, so the client's prediction is corrected back to the server's.
   * `now` is a monotonic clock in milliseconds.
   */
  move(characterId: string, input: MoveMessage, now: number): MoveOutcome {
    const player = this.players.get(characterId);
    const budget = this.#budgets.get(characterId);
    if (this.#closed || !player || !budget || input.seq <= player.seq) return 'ignored';
    if (budget.refilledAt !== undefined) {
      budget.tokens = Math.min(MOVEMENT.burstSteps, budget.tokens + (now - budget.refilledAt) / MOVEMENT.stepMs);
    }
    budget.refilledAt = now;
    player.seq = input.seq;
    if (budget.tokens < 1) return 'dropped';
    budget.tokens -= 1;
    const body = stepMovement(player, input, this.collisions);
    player.x = body.x;
    player.y = body.y;
    player.facing = body.facing;
    player.motion = motionOf(input);
    return 'moved';
  }

  /** Marks the island as changed (gameplay actions arrive in phase 3). */
  markIslandDirty(): void {
    this.#islandDirty = true;
  }

  /** Persists pending changes in one fenced transaction; saves never overlap. */
  checkpoint(): Promise<void> {
    const run = this.#saving.then(() => this.#persist());
    this.#saving = run.catch(() => undefined); // a failed save must not poison the queue
    return run;
  }

  async #persist(): Promise<void> {
    if (this.#closed) return;
    for (const [id, s] of this.#departed) if (!s.dirty) this.#departed.delete(id);
    const changed = [...this.#sessions, ...this.#departed].filter(([, s]) => s.dirty);
    if (!this.#islandDirty && changed.length === 0) return;
    const document = structuredClone(this.document); // consistent cut: no action interleaves
    const characters = changed.map(([id, s]) => ({ id, sessionEpoch: s.epoch, inventory: { ...s.inventory } }));
    const departed = [...this.#departed.keys()];
    this.#islandDirty = false;
    for (const [, s] of changed) s.dirty = false;
    try {
      this.#stateVersion = await checkpoint(this.#db, {
        islandId: this.islandId,
        holderId: this.#options.holderId,
        epoch: this.epoch,
        schemaVersion: 1,
        contentVersion: this.document.contentVersion,
        document,
        characters,
      });
      for (const id of departed) this.#departed.delete(id);
    } catch (error) {
      if (error instanceof FencedError) {
        this.#closed = true; // another room owns the island now
      } else {
        this.#islandDirty = true;
        for (const [, s] of changed) s.dirty = true;
      }
      throw error;
    }
  }

  /** Renews the lease and every session; returns false (and closes) when any was lost. */
  async renew(): Promise<boolean> {
    if (this.#closed) return false;
    const leaseKept = await renewIslandLease(
      this.#db,
      this.islandId,
      this.#options.holderId,
      this.epoch,
      this.#options.leaseTtlMs,
    );
    const sessions = new Map([...this.#sessions].map(([id, s]) => [id, s.epoch]));
    const lost = await renewCharacterSessions(this.#db, this.#options.holderId, sessions, this.#options.leaseTtlMs);
    if (!leaseKept || lost.length > 0) this.#closed = true;
    return !this.#closed;
  }

  /** Final checkpoint, then every session and the lease are released. Idempotent. */
  async close(): Promise<void> {
    if (this.#closed) return;
    await this.checkpoint().catch(() => undefined);
    if (this.#closed) return; // fenced during the final save: nothing of ours to release
    for (const [id, s] of this.#sessions) await releaseCharacterSession(this.#db, id, this.#options.holderId, s.epoch);
    await releaseIslandLease(this.#db, this.islandId, this.#options.holderId, this.epoch);
    this.#sessions.clear();
    this.players.clear();
    this.#budgets.clear();
    this.#closed = true;
  }
}
