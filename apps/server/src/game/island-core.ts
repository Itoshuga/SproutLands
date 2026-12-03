// Authoritative island room core, independent of the network transport (ADR 0004, ADR 0009).
// - It holds the island lease: no other process may write the island while it is open. Losing the lease
//   (a frozen process woken up after another took over) closes it: it never writes again (fencing).
// - Each player holds a character session: a character plays on one island at a time.
// - Checkpoints copy the state synchronously (a consistent cut) and persist it in one fenced transaction,
//   serialized; a failed save keeps the changes pending for the next one.
// - It never runs while nobody is there: the transport closes it after the grace period (lot 2.4).
// - It moves the characters from their inputs, never from a position a client declares, at most one step
//   per input and no faster than the fixed step rate (token bucket): a speed hack gains nothing (lot 2.5).
// - It applies the characters' actions one at a time, in arrival order, with the rules of @cozy/shared, its
//   own position of the character and its own clock (lot 3.1). Each request is applied once: its outcome
//   is recorded in the character document, saved with the island in the same transaction, so a request
//   sent again (reconnection, retry, even after a crash and a restart) finds it instead of acting twice.
// - What a tool knocks out lies on the ground until someone near enough picks it up (lot 4.9): the core
//   decides who, from its own positions, and the thing leaves the island and enters that bag in the same
//   step, saved by the same checkpoint: it is never in two places, nor in none.
// - Documents are migrated to the current version when loaded (a snapshot of the island is taken first).
import { createHash, randomUUID } from 'node:crypto';
import { type Content, extensionCostOf, extensionSolinsOf, gameCatalog } from '@cozy/content';
import {
  acquireCharacterSession,
  acquireIslandLease,
  checkpoint,
  type ChestTransfer,
  createSnapshot,
  type Db,
  FencedError,
  listIslandModules,
  loadInventory,
  type ModuleUnlock,
  loadIslandState,
  releaseCharacterSession,
  releaseIslandLease,
  renewCharacterSessions,
  renewIslandLease,
  snapshotIfDue,
} from '@cozy/persistence';
import {
  type CharacterAction,
  collectDrops,
  type Collector,
  type DropSpring,
  type GroundDrop,
  type Pickup,
  extend,
  type ExtendRequest,
  templateFor,
  CHARACTER_DOCUMENT_VERSION,
  type CharacterDocument,
  build,
  type BuildRequest,
  collisionsOf,
  chestOf,
  type ChestMoveRequest,
  awardProgress,
  bonusChance,
  type AchievementRule,
  isAchieved,
  type TitleRequest,
  sell,
  type SellRequest,
  ledgerKey,
  buy,
  type BuyRequest,
  balanceAfter,
  characterEntry,
  entryProblems,
  type LedgerEntry,
  type CosmeticRule,
  type Look,
  mayWear,
  wornLook,
  LOOK_FAMILIES,
  advanceQuests,
  claimQuest,
  type ClaimRequest,
  type QuestRule,
  type CollectionRule,
  isUnlocked,
  PROGRESS_KINDS,
  can,
  discover,
  type ProgressEvent,
  type SkillChange,
  type SkillRule,
  collides,
  type CollisionMap,
  permissionFor,
  ROLE_PERMISSIONS,
  craft,
  type CraftRequest,
  type Direction,
  footprintTiles,
  type GameCatalog,
  type IslandDocument,
  ISLAND_SCHEMA_VERSION,
  migrateCharacterDocument,
  migrateIslandDocument,
  type MoveItemsRequest,
  moveStack,
  type Motion,
  motionOf,
  MOVEMENT,
  moveWithChest,
  type MoveMessage,
  provideObjects,
  regrowResources,
  remember,
  type Slot,
  type Stack,
  stepMovement,
  SUBPIXELS,
  TILE,
  type UseOutcome,
  type UseRequest,
  type ResultMessage,
  useOnTile,
  validateCharacterDocument,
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
  /** Server time in milliseconds since the epoch (simulated in tests). */
  readonly clock?: () => number;
  /** Random numbers in [0, 1) for the quantities of drops (fixed in tests). */
  readonly random?: () => number;
  /** How often the island gets a periodic restore point while it is played (a day by default, H-22). */
  readonly restorePointMs?: number;
}

/** A periodic restore point a day at most (H-22): at each wake, and during a long session. */
const RESTORE_POINT_MS = 24 * 3_600_000;

/** The bare hand is quick, tools take their own time (content); a short burst absorbs network jitter. */
const HAND_COOLDOWN_MS = 250;
const ACTION_BURST = 2;
/** Moving items in one's bag is quick, but bounded: 20 per second, a burst of 10. */
const MOVES_PER_SECOND = 20;
const MOVE_BURST = 10;
/** Every permission: what the owner may do, and the default in tests and tools. */
const ALL_PERMISSIONS = ROLE_PERMISSIONS.owner;

/** What became of a use request, for the acting client. */
export type ActionOutcome = ResultMessage['outcome'];

/** What a use may earn experience for (phase 5): what changed something. */
const PROGRESS_OUTCOMES: ReadonlySet<string> = new Set(PROGRESS_KINDS);

export interface ActionReport {
  readonly outcome: ActionOutcome;
  readonly replayed: boolean;
  /** The resource acted on, when its state changed (for the views of every client). */
  readonly changed?: string;
  /** The character's slots changed. */
  readonly inventoryChanged: boolean;
  /** What the action gave the character, and what it took (a seed sown). */
  readonly gained?: readonly Stack[];
  readonly spent?: readonly Stack[];
  /** What fell to the ground (lot 4.9), where and when each thing springs from, the side a tree fell to. */
  readonly dropped?: readonly GroundDrop[];
  readonly springs?: Readonly<Record<string, DropSpring>>;
  readonly fell?: -1 | 1;
  /** Experience the action gave (phase 5), and items the character held for the first time. */
  readonly progressed?: readonly SkillChange[];
  /** One more gathered or made by a skill's bonus (lot 5.3). */
  readonly bonus?: number;
  /** Letters whose counts changed, and those now ready (lot 5.5): the client is told. */
  readonly ready?: readonly string[];
  readonly found?: readonly string[];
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
  /** The last thing the character did (for everyone's animation), and how many things so far. */
  act: CharacterAction | undefined;
  acts: number;
  /** The achievement whose title the character wears (lot 5.6), seen by everyone. */
  title: string | undefined;
  /** The look the character wears (lot 5.8b), seen by everyone. */
  look: Look;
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
  character: CharacterDocument;
  dirty: boolean;
  /** Action cadence: a token bucket refilled at the pace of the tool used. */
  actionTokens: number;
  lastActionAt: number | undefined;
  moveTokens: number;
  lastMoveAt: number | undefined;
}

/** The stacks a bag holds. */
const heldStacks = (slots: readonly Slot[]): Stack[] => slots.filter((slot): slot is Stack => slot !== null);

export class IslandCore {
  readonly islandId: string;
  readonly epoch: number;
  readonly players = new Map<string, PresentPlayer>();
  readonly catalog: GameCatalog;
  readonly #skills: readonly SkillRule[];
  /** The pages of the collection: some unlock recipes (lot 5.4). */
  readonly #pages: readonly CollectionRule[];
  /** The letters (lot 5.5). */
  readonly #quests: readonly QuestRule[];
  /** Achievements and their titles (lot 5.6). */
  readonly #achievements: readonly AchievementRule[];
  /** The free cosmetics of the wardrobe (lot 5.8b). */
  readonly #cosmetics: readonly CosmeticRule[];
  #document: IslandDocument;
  #collisions: CollisionMap;
  readonly #clock: () => number;
  readonly #random: () => number;
  readonly #budgets = new Map<string, InputBudget>();
  readonly #db: Db;
  readonly #options: CoreOptions;
  readonly #sessions = new Map<string, Session>();
  /** Characters that left since the last checkpoint: their final state must still be written. */
  /** What each present character may do (lot 3.7). */
  readonly #permissions = new Map<string, number>();
  /** Chest transfers not saved yet (journal, written with the island). */
  readonly #transfers: ChestTransfer[] = [];
  /** Extensions not saved yet (registry, written with the island). */
  readonly #unlocks: ModuleUnlock[] = [];
  /** Entries of the register of the Solins since the last save, written with it (D-24). */
  readonly #ledger: LedgerEntry[] = [];
  readonly #departed = new Map<string, Session>();
  #stateVersion: number;
  #islandDirty = false;
  #closed = false;
  #saving: Promise<void> = Promise.resolve();
  /** When the island, still played, is due its next periodic restore point. */
  #nextRestorePointAt: number;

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
    this.#document = document;
    this.#stateVersion = stateVersion;
    this.catalog = gameCatalog(options.content);
    this.#skills = [...options.content.skills.values()];
    this.#pages = [...options.content.collections.values()];
    this.#quests = [...options.content.quests.values()];
    this.#achievements = [...options.content.achievements.values()];
    this.#cosmetics = [...options.content.cosmetics.values()];
    this.#collisions = collisionsOf(document, this.catalog);
    this.#clock = options.clock ?? Date.now;
    this.#nextRestorePointAt = this.#clock() + (options.restorePointMs ?? RESTORE_POINT_MS);
    this.#random = options.random ?? Math.random;
  }

  get document(): IslandDocument {
    return this.#document;
  }

  /** What stops a character: water and the blocking resources standing now. */
  get collisions(): CollisionMap {
    return this.#collisions;
  }

  #setDocument(document: IslandDocument): void {
    this.#document = document;
    this.#collisions = collisionsOf(document, this.catalog);
    this.#islandDirty = true;
  }

  /** Takes the lease, loads and validates the island. Throws IslandUnavailableError when another room holds it. */
  static async open(db: Db, islandId: string, options: CoreOptions): Promise<IslandCore> {
    const epoch = await acquireIslandLease(db, islandId, options.holderId, options.leaseTtlMs);
    if (epoch === null) throw new IslandUnavailableError(`island ${islandId} is open in another room`);
    try {
      const state = await loadIslandState(db, islandId);
      const migrated = migrateIslandDocument(state.document);
      const placement = gameCatalog(options.content).placement;
      // A saved island that breaks the rules is never served: it would spread the damage (data model §3).
      const check = (doc: IslandDocument): void => {
        const problems = validateIslandDocument(doc, placement);
        if (problems.length > 0) throw new Error(`island ${islandId} failed validation: ${problems.join('; ')}`);
      };
      check(migrated.document);
      // The registry of extensions and the document must agree (data model §2.2): a module of one missing
      // from the other is never corrected silently; the island stays closed and the alert says why.
      const registered = new Set((await listIslandModules(db, islandId)).map((m) => `${m.mx},${m.my}`));
      const held = Object.keys(migrated.document.modules).filter((key) => key !== '0,0');
      const unregistered = held.filter((key) => !registered.has(key));
      const absent = [...registered].filter((key) => !held.includes(key));
      if (unregistered.length > 0 || absent.length > 0)
        throw new Error(
          `island ${islandId}: the extension registry and the document disagree ` +
            `(in the document only: ${unregistered.join(' ') || 'none'}; in the registry only: ${absent.join(' ') || 'none'})`,
        );
      // Objects its templates place from the start and the island lacks (the workbench, for an island created
      // before it existed) are given to it now, where they fit, and the result checked again.
      const provided = provideObjects(migrated.document, options.content.modules, placement, (def) =>
        stableId(islandId, def),
      );
      if (provided.placed.length > 0) check(provided.document);
      const document = provided.document;
      const core = new IslandCore(db, islandId, options, epoch, document, state.stateVersion);
      if (migrated.from < ISLAND_SCHEMA_VERSION) {
        await createSnapshot(db, islandId, 'before_migration'); // the stored version stays restorable
      }
      // A restore point of the island as it was stored, unless a recent one exists (lot 4.8): support can put
      // a damaged island back to it (docs/operations/backup-and-restore.md).
      await snapshotIfDue(db, islandId, options.restorePointMs ?? RESTORE_POINT_MS);
      // Saved in the current version, with what it was given, at the next checkpoint.
      core.#islandDirty = migrated.from < ISLAND_SCHEMA_VERSION || provided.placed.length > 0;
      return core;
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
  async join(
    characterId: string,
    characterName: string,
    permissions: number = ALL_PERMISSIONS,
  ): Promise<PresentPlayer> {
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
    let character: CharacterDocument;
    let migrated: boolean;
    try {
      const loaded = migrateCharacterDocument(
        await loadInventory(this.#db, characterId),
        this.#options.content.starterKit,
        this.catalog.stackSize,
      );
      const problems = validateCharacterDocument(loaded.document, this.catalog.stackSize);
      if (problems.length > 0) throw new Error(problems.join('; '));
      character = loaded.document;
      migrated = loaded.from < CHARACTER_DOCUMENT_VERSION;
    } catch (error) {
      await releaseCharacterSession(this.#db, characterId, this.#options.holderId, epoch);
      throw new IslandUnavailableError(`character ${characterId}: invalid data (${String(error)})`);
    }
    // A migrated document (the starting kit of a new character) is saved at the next checkpoint.
    this.#permissions.set(characterId, permissions);
    this.#sessions.set(characterId, {
      epoch,
      character,
      dirty: migrated,
      actionTokens: ACTION_BURST,
      lastActionAt: undefined,
      moveTokens: MOVE_BURST,
      lastMoveAt: undefined,
    });
    const player: PresentPlayer = {
      characterId,
      characterName,
      x: (this.document.spawn.x * TILE + TILE / 2) * SUBPIXELS,
      y: (this.document.spawn.y * TILE + TILE - 2) * SUBPIXELS,
      facing: 'down',
      motion: 'idle',
      seq: 0,
      act: undefined,
      acts: 0,
      title: this.#wornTitle(this.#sessions.get(characterId)?.character.progress),
      look: this.#wornLook(this.#sessions.get(characterId)?.character.progress),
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
    this.#permissions.delete(characterId);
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

  /** The slots of a present character (toolbar then bag). */
  slotsOf(characterId: string): readonly Slot[] | undefined {
    return this.#sessions.get(characterId)?.character.slots;
  }

  /**
   * Applies a use request of a present character, once. Checks, in order: a request already applied (its
   * recorded outcome, nothing happens again), the cadence of the tool, then the rules themselves (reach
   * from the server's position, tool, target, room in the inventory).
   */
  act(characterId: string, request: UseRequest, now = this.#clock()): ActionReport {
    const session = this.#sessions.get(characterId);
    const player = this.players.get(characterId);
    if (this.#closed || !session || !player) return { outcome: 'invalid', replayed: false, inventoryChanged: false };
    const known = session.character.recent.find((r) => r.id === request.id);
    if (known) return { outcome: known.outcome as ActionOutcome, replayed: true, inventoryChanged: false };

    const held = session.character.slots[request.slot];
    const cooldown = (held && this.catalog.tool(held.item)?.cooldownMs) || HAND_COOLDOWN_MS;
    if (session.lastActionAt !== undefined) {
      session.actionTokens = Math.min(ACTION_BURST, session.actionTokens + (now - session.lastActionAt) / cooldown);
    }
    if (session.actionTokens < 1) return { outcome: 'too-fast', replayed: false, inventoryChanged: false }; // not recorded: may be sent again
    session.actionTokens -= 1;
    session.lastActionAt = now;

    const permissions = this.#permissions.get(characterId) ?? 0;
    const result = useOnTile(
      {
        island: this.#document,
        character: session.character,
        body: player,
        catalog: this.catalog,
        now,
        random: this.#random,
        newId: () => randomUUID(),
        occupied: this.#occupied,
        actor: characterId,
        bonus: (subject) => this.#bonus(session, { on: 'gathered', of: subject }),
      },
      request,
    );
    // What the action would change needs the member's permission (lot 3.7): refused whole otherwise.
    const needed = permissionFor(result.outcome);
    if (needed && !can(permissions, needed)) {
      session.character = {
        ...session.character,
        recent: remember(session.character.recent, request.id, 'not-allowed'),
      };
      session.dirty = true;
      return { outcome: 'not-allowed', replayed: false, inventoryChanged: false };
    }
    if (result.island) this.#setDocument(result.island);
    if (result.action) {
      player.act = result.action;
      player.acts += 1;
    }
    const outcome: UseOutcome = result.outcome;
    session.character = {
      ...session.character,
      slots: result.slots ?? session.character.slots,
      recent: remember(session.character.recent, request.id, outcome),
    };
    // Its experience, in the same step as the request it is recorded with: never twice (phase 5).
    const earns = PROGRESS_OUTCOMES.has(outcome) ? [{ on: outcome as ProgressEvent['on'], of: result.of }] : [];
    const progress = this.#progress(session, earns, result.gained);
    session.dirty = true;
    return {
      outcome,
      replayed: false,
      ...progress,
      inventoryChanged: result.slots !== undefined,
      ...(result.island && result.target ? { changed: result.target } : {}),
      ...(result.gained ? { gained: result.gained } : {}),
      ...(result.dropped && result.dropped.length > 0 ? { dropped: result.dropped } : {}),
      ...(result.springs ? { springs: result.springs } : {}),
      ...(result.fell ? { fell: result.fell } : {}),
      ...(result.bonus ? { bonus: result.bonus } : {}),
      ...((outcome === 'planted' || outcome === 'placed') && held ? { spent: [{ item: held.item, qty: 1 }] } : {}),
    };
  }

  /**
   * What lies ready on the ground goes to whoever may take it, near it (lot 4.9): the nearest present
   * character with the harvest permission and room in their bag, whoever knocked it out first for a moment.
   * The island and the bags change together and are saved by the same checkpoint. Called often (a few
   * times a second); nothing to do costs a test.
   */
  collect(now = this.#clock()): readonly Pickup[] {
    if (this.#closed || this.#document.drops.length === 0) return [];
    const collectors: Collector[] = [];
    for (const [id, player] of this.players) {
      const session = this.#sessions.get(id);
      if (!session) continue;
      const allowed = can(this.#permissions.get(id) ?? 0, 'harvest');
      collectors.push({ id, x: player.x, y: player.y, slots: session.character.slots, allowed });
    }
    const result = collectDrops(this.#document, collectors, this.catalog.stackSize, now);
    if (result.pickups.length === 0) return [];
    // Nothing on the ground blocks the way: the collisions stay as they are.
    this.#document = result.island;
    this.#islandDirty = true;
    for (const [id, slots] of result.slots) {
      const session = this.#sessions.get(id);
      if (!session) continue;
      session.character = { ...session.character, slots };
      const items = result.pickups.filter((p) => p.by === id).map((p) => ({ item: p.item, qty: p.qty }));
      this.#progress(session, [], items);
      session.dirty = true;
    }
    return result.pickups;
  }

  /**
   * A character's progression after what the server applied for them (phase 5): experience from its events,
   * the items they now hold for the first time. Saved with their bag and their requests.
   */
  #progress(
    session: Session,
    events: readonly ProgressEvent[],
    gained: readonly Stack[] | undefined,
  ): { progressed?: SkillChange[]; found?: string[]; ready?: string[] } {
    const awarded = awardProgress(session.character.progress, events, this.#skills);
    // The letters count the same events (lot 5.5).
    const counted = advanceQuests(awarded.progress, events, this.#quests);
    const discovered = discover(
      counted.progress,
      (gained ?? []).map((s) => s.item),
    );
    if (discovered.progress !== session.character.progress)
      session.character = { ...session.character, progress: discovered.progress };
    return {
      ...(awarded.changes.length > 0 ? { progressed: awarded.changes } : {}),
      ...(discovered.found.length > 0 ? { found: discovered.found } : {}),
      ...(counted.ready.length > 0 || counted.progress !== awarded.progress ? { ready: counted.ready } : {}),
    };
  }

  /**
   * Gives a present character the reward of a letter whose goal is reached (lot 5.5), whole into their bag,
   * once: a request sent again returns its recorded outcome, and the letter is done in the same save as the
   * reward. Paced like a click.
   */
  claim(characterId: string, request: ClaimRequest, now = this.#clock()): ActionReport {
    const session = this.#sessions.get(characterId);
    if (this.#closed || !session) return { outcome: 'invalid', replayed: false, inventoryChanged: false };
    const known = session.character.recent.find((r) => r.id === request.id);
    if (known) return { outcome: known.outcome as ActionOutcome, replayed: true, inventoryChanged: false };
    if (session.lastActionAt !== undefined) {
      session.actionTokens = Math.min(
        ACTION_BURST,
        session.actionTokens + (now - session.lastActionAt) / HAND_COOLDOWN_MS,
      );
    }
    if (session.actionTokens < 1) return { outcome: 'too-fast', replayed: false, inventoryChanged: false };
    session.actionTokens -= 1;
    session.lastActionAt = now;
    const quest = this.#quests.find((q) => q.id === request.quest);
    const result = claimQuest(session.character, quest, this.#quests, (item) => this.catalog.stackSize(item));
    session.character = {
      ...session.character,
      slots: result.slots ?? session.character.slots,
      progress: result.progress ?? session.character.progress,
      recent: remember(session.character.recent, request.id, result.outcome),
    };
    // The letter's Solins (lot 6.5), in the same step: the rule checked that they fit.
    if (result.outcome === 'claimed' && result.solins)
      this.transact(characterId, {
        key: request.id,
        kind: 'letter',
        system: 'source.letters',
        delta: result.solins,
        details: { quest: request.quest },
      });
    const progress = result.gained ? this.#progress(session, [], result.gained) : {};
    session.dirty = true;
    return {
      outcome: result.outcome,
      replayed: false,
      ...progress,
      inventoryChanged: result.slots !== undefined,
      ...(result.gained ? { gained: result.gained } : {}),
    };
  }

  /**
   * One more of a harvest or a craft, drawn by the server from the bonuses the character's skills reached
   * (lot 5.3): 1 or 0. Drawn only when a bonus applies, so that nothing else's randomness moves.
   */
  #bonus(session: Session, event: ProgressEvent): number {
    const chance = bonusChance(session.character.progress, this.#skills, event);
    return chance > 0 && this.#random() < chance ? 1 : 0;
  }

  /** A worn title, if its achievement is still in the content and reached (lot 5.6). */
  #wornTitle(progress: CharacterDocument['progress'] | undefined): string | undefined {
    const rule = progress?.title ? this.#achievements.find((a) => a.id === progress.title) : undefined;
    return rule && progress && isAchieved(rule.needs, progress, this.#skills, this.#pages) ? rule.id : undefined;
  }

  /**
   * Wears the title of an achievement the character reached, or none (lot 5.6). Saved with the character;
   * true when it changed (everyone then sees it).
   */
  setTitle(characterId: string, request: TitleRequest): boolean {
    const session = this.#sessions.get(characterId);
    const player = this.players.get(characterId);
    if (this.#closed || !session || !player) return false;
    const progress = session.character.progress;
    const rule = request.title === null ? undefined : this.#achievements.find((a) => a.id === request.title);
    if (request.title !== null && !(rule && isAchieved(rule.needs, progress, this.#skills, this.#pages))) return false;
    const title = rule?.id;
    if (title === player.title) return false;
    const { title: _old, ...rest } = progress;
    session.character = { ...session.character, progress: title ? { ...rest, title } : rest };
    session.dirty = true;
    player.title = title;
    return true;
  }

  /** The look a character wears: each part it chose and may still wear (lot 5.8b). */
  #wornLook(progress: CharacterDocument['progress'] | undefined): Look {
    return wornLook(progress ?? { xp: {}, found: [] }, this.#cosmetics, this.#skills, this.#pages);
  }

  /**
   * Wears a look whose every part the character may wear (lot 5.8b). Saved with the character; true when it
   * changed (everyone then sees it). A look changes only pixels: nothing else reads it.
   */
  setLook(characterId: string, look: Look): boolean {
    const session = this.#sessions.get(characterId);
    const player = this.players.get(characterId);
    if (this.#closed || !session || !player) return false;
    const progress = session.character.progress;
    if (!LOOK_FAMILIES.every((f) => mayWear(f, look[f], progress, this.#cosmetics, this.#skills, this.#pages)))
      return false;
    if (LOOK_FAMILIES.every((f) => player.look[f] === look[f])) return false;
    session.character = { ...session.character, progress: { ...progress, look } };
    session.dirty = true;
    player.look = look;
    return true;
  }

  /** A present character's Solins (phase 6). */
  solinsOf(characterId: string): number | undefined {
    const session = this.#sessions.get(characterId);
    return session ? (session.character.solins ?? 0) : undefined;
  }

  /**
   * Moves Solins between a present character and a system account (a source when `delta` > 0, a sink when
   * < 0), as one entry of the register keyed by `key` (lot 6.1, D-24). Its balance and the entry are saved by
   * the same checkpoint. Refused (false, nothing changed) when the balance would go below zero, or when the
   * entry is malformed. The caller applies the matching change of items in the same step.
   */
  transact(
    characterId: string,
    entry: { key: string; kind: string; system: string; delta: number; details: Record<string, unknown> },
  ): boolean {
    const session = this.#sessions.get(characterId);
    if (this.#closed || !session) return false;
    const after = balanceAfter(session.character.solins ?? 0, entry.delta);
    const made = characterEntry({
      ...entry,
      character: characterId,
      actor: characterId,
      occurredAt: new Date(this.#clock()),
    });
    if (after === undefined || entryProblems(made).length > 0) return false;
    session.character = { ...session.character, solins: after };
    session.dirty = true;
    this.#ledger.push(made);
    return true;
  }

  /** The progression of a present character, as saved (phase 5). */
  progressOf(characterId: string): CharacterDocument['progress'] | undefined {
    return this.#sessions.get(characterId)?.character.progress;
  }

  /** A character's feet on a tile: a blocking object is never set down there (it would trap them). */
  readonly #occupied = (tx: number, ty: number): boolean => {
    const tile: CollisionMap = { isBlocked: (x, y) => x === tx && y === ty };
    return [...this.players.values()].some((p) => collides(tile, p.x, p.y));
  };

  /**
   * Applies a build request (lot 4.4) of a present character, once: a request sent again returns its
   * recorded outcome. Placing from the bag, moving (lifted and set down by the same request: the object
   * keeps its identity and what it holds, and is never lost nor doubled) and taking back all need the build
   * permission, checked first: a visitor learns nothing of what would fit. The request and what it changed
   * are saved together.
   */
  build(characterId: string, request: BuildRequest, now = this.#clock()): ActionReport {
    const session = this.#sessions.get(characterId);
    const player = this.players.get(characterId);
    if (this.#closed || !session || !player) return { outcome: 'invalid', replayed: false, inventoryChanged: false };
    const known = session.character.recent.find((r) => r.id === request.id);
    if (known) return { outcome: known.outcome as ActionOutcome, replayed: true, inventoryChanged: false };
    if (session.lastActionAt !== undefined) {
      session.actionTokens = Math.min(
        ACTION_BURST,
        session.actionTokens + (now - session.lastActionAt) / HAND_COOLDOWN_MS,
      );
    }
    if (session.actionTokens < 1) return { outcome: 'too-fast', replayed: false, inventoryChanged: false };
    session.actionTokens -= 1;
    session.lastActionAt = now;
    const record = (outcome: ActionOutcome, slots = session.character.slots): void => {
      session.character = {
        ...session.character,
        slots,
        recent: remember(session.character.recent, request.id, outcome),
      };
      session.dirty = true;
    };
    if (!can(this.#permissions.get(characterId) ?? 0, 'build')) {
      record('not-allowed');
      return { outcome: 'not-allowed', replayed: false, inventoryChanged: false };
    }
    const result = build(
      {
        island: this.#document,
        character: session.character,
        body: player,
        catalog: this.catalog,
        newId: () => randomUUID(),
        occupied: this.#occupied,
      },
      request,
    );
    if (result.island) this.#setDocument(result.island);
    record(result.outcome, result.slots ?? session.character.slots);
    // An object taken back is held: found, if it was not (lot 5.2).
    const progress = result.slots ? this.#progress(session, [], heldStacks(result.slots)) : {};
    return {
      outcome: result.outcome,
      replayed: false,
      inventoryChanged: result.slots !== undefined,
      ...progress,
      ...(result.gained ? { gained: result.gained } : {}),
      ...(result.spent ? { spent: result.spent } : {}),
    };
  }

  /**
   * Makes a recipe at a station of the island for a present character, at once and whole, once: a request
   * sent again returns its recorded outcome, and the request is recorded with the inventory it changed, in
   * the same save (a crash loses both, and the request sent again is then applied once).
   */
  craft(characterId: string, request: CraftRequest, now = this.#clock()): ActionReport {
    const session = this.#sessions.get(characterId);
    const player = this.players.get(characterId);
    if (this.#closed || !session || !player) return { outcome: 'invalid', replayed: false, inventoryChanged: false };
    const known = session.character.recent.find((r) => r.id === request.id);
    if (known) return { outcome: known.outcome as ActionOutcome, replayed: true, inventoryChanged: false };
    // The pace of the bare hand: crafting is a click, like picking.
    if (session.lastActionAt !== undefined) {
      session.actionTokens = Math.min(
        ACTION_BURST,
        session.actionTokens + (now - session.lastActionAt) / HAND_COOLDOWN_MS,
      );
    }
    if (session.actionTokens < 1) return { outcome: 'too-fast', replayed: false, inventoryChanged: false }; // not recorded: may be sent again
    session.actionTokens -= 1;
    session.lastActionAt = now;

    const result = craft(
      {
        island: this.#document,
        character: session.character,
        body: player,
        catalog: this.catalog,
        unlocked: (unlock) => isUnlocked(unlock, session.character.progress, this.#skills, this.#pages),
        bonus: (recipe) => this.#bonus(session, { on: 'crafted', of: recipe }),
      },
      request,
    );
    session.character = {
      ...session.character,
      slots: result.slots ?? session.character.slots,
      recent: remember(session.character.recent, request.id, result.outcome),
    };
    const progress =
      result.outcome === 'crafted'
        ? this.#progress(session, [{ on: 'crafted', of: request.recipe }], result.gained)
        : {};
    session.dirty = true;
    return {
      outcome: result.outcome,
      replayed: false,
      ...progress,
      inventoryChanged: result.slots !== undefined,
      ...(result.gained ? { gained: result.gained } : {}),
      ...(result.spent ? { spent: result.spent } : {}),
      ...(result.bonus ? { bonus: result.bonus } : {}),
    };
  }

  /**
   * Sells items of a character's bag at the island's crate (lot 6.3, D-24): the items leave the bag and the
   * Solins arrive in the same step, with their entry of the register, all saved by the same checkpoint. A
   * request sent again returns its recorded outcome; nothing is sold twice.
   */
  sell(characterId: string, request: SellRequest, now = this.#clock()): ActionReport & { earned?: number } {
    const session = this.#sessions.get(characterId);
    const player = this.players.get(characterId);
    if (this.#closed || !session || !player) return { outcome: 'invalid', replayed: false, inventoryChanged: false };
    const known = session.character.recent.find((r) => r.id === request.id);
    if (known) return { outcome: known.outcome as ActionOutcome, replayed: true, inventoryChanged: false };
    if (session.lastActionAt !== undefined) {
      session.actionTokens = Math.min(
        ACTION_BURST,
        session.actionTokens + (now - session.lastActionAt) / HAND_COOLDOWN_MS,
      );
    }
    if (session.actionTokens < 1) return { outcome: 'too-fast', replayed: false, inventoryChanged: false };
    session.actionTokens -= 1;
    session.lastActionAt = now;
    const result = sell(
      {
        island: this.#document,
        character: session.character,
        body: player,
        catalog: this.catalog,
        price: (item) => this.#options.content.sellPrice.get(item),
      },
      request,
    );
    let outcome: ActionOutcome = result.outcome;
    if (result.outcome === 'sold' && result.slots && result.earned !== undefined) {
      const price = result.earned / request.qty;
      const before = session.character;
      session.character = { ...session.character, slots: result.slots };
      const paid = this.transact(characterId, {
        key: request.id,
        kind: 'sale',
        system: 'source.merchant',
        delta: result.earned,
        details: { item: request.item, qty: request.qty, price },
      });
      if (!paid) {
        session.character = before; // never reached: the rule checked the balance
        outcome = 'too-rich';
      }
    }
    session.character = { ...session.character, recent: remember(session.character.recent, request.id, outcome) };
    session.dirty = true;
    return {
      outcome,
      replayed: false,
      inventoryChanged: outcome === 'sold',
      ...(outcome === 'sold' && result.earned !== undefined ? { earned: result.earned } : {}),
    };
  }

  /**
   * Buys from the merchant's counter (lot 6.4, H-37): the items arrive in the bag and the Solins leave in the
   * same step, with their entry of the register (`sink.merchant`); refused whole, debiting nothing, without
   * enough Solins or room. A request sent again returns its recorded outcome.
   */
  buy(characterId: string, request: BuyRequest, now = this.#clock()): ActionReport {
    const session = this.#sessions.get(characterId);
    const player = this.players.get(characterId);
    if (this.#closed || !session || !player) return { outcome: 'invalid', replayed: false, inventoryChanged: false };
    const known = session.character.recent.find((r) => r.id === request.id);
    if (known) return { outcome: known.outcome as ActionOutcome, replayed: true, inventoryChanged: false };
    if (session.lastActionAt !== undefined) {
      session.actionTokens = Math.min(
        ACTION_BURST,
        session.actionTokens + (now - session.lastActionAt) / HAND_COOLDOWN_MS,
      );
    }
    if (session.actionTokens < 1) return { outcome: 'too-fast', replayed: false, inventoryChanged: false };
    session.actionTokens -= 1;
    session.lastActionAt = now;
    const result = buy(
      {
        island: this.#document,
        character: session.character,
        body: player,
        catalog: this.catalog,
        cost: (item) => this.#options.content.buyPrice.get(item),
      },
      request,
    );
    let outcome: ActionOutcome = result.outcome;
    if (result.outcome === 'bought' && result.slots && result.spent !== undefined) {
      const before = session.character;
      session.character = { ...session.character, slots: result.slots };
      const paid = this.transact(characterId, {
        key: request.id,
        kind: 'purchase',
        system: 'sink.merchant',
        delta: -result.spent,
        details: { item: request.item, qty: request.qty, price: result.spent / request.qty },
      });
      if (!paid) {
        session.character = before; // never reached: the rule checked the balance
        outcome = 'too-poor';
      }
    }
    session.character = { ...session.character, recent: remember(session.character.recent, request.id, outcome) };
    session.dirty = true;
    const progress =
      outcome === 'bought' ? this.#progress(session, [], [{ item: request.item, qty: request.qty }]) : {};
    return { outcome, replayed: false, ...progress, inventoryChanged: outcome === 'bought' };
  }

  /**
   * Extends the island with a module (phase 4), for a character who may (H-17: manage), paid from their bag,
   * whole and once: a request sent again returns its recorded outcome. The module, the payment, the request
   * and the registry row are saved together; the room saves at once after an extension (an operation of
   * level A, ADR 0004). Two extensions of the same place at the same moment: the second finds it taken.
   */
  extend(characterId: string, request: ExtendRequest, now = this.#clock()): ActionReport {
    const session = this.#sessions.get(characterId);
    if (this.#closed || !session) return { outcome: 'invalid', replayed: false, inventoryChanged: false };
    const known = session.character.recent.find((r) => r.id === request.id);
    if (known) return { outcome: known.outcome as ActionOutcome, replayed: true, inventoryChanged: false };
    if (session.lastActionAt !== undefined) {
      session.actionTokens = Math.min(
        ACTION_BURST,
        session.actionTokens + (now - session.lastActionAt) / HAND_COOLDOWN_MS,
      );
    }
    if (session.actionTokens < 1) return { outcome: 'too-fast', replayed: false, inventoryChanged: false };
    session.actionTokens -= 1;
    session.lastActionAt = now;
    const record = (outcome: ActionOutcome): void => {
      session.character = { ...session.character, recent: remember(session.character.recent, request.id, outcome) };
      session.dirty = true;
    };
    if (!can(this.#permissions.get(characterId) ?? 0, 'manage')) {
      record('not-allowed');
      return { outcome: 'not-allowed', replayed: false, inventoryChanged: false };
    }
    const templates = [...this.#options.content.extensions.values()];
    // The n-th extension: the island holds the starting module and n − 1 extensions so far.
    const nth = Object.keys(this.#document.modules).length;
    const cost = extensionCostOf(this.#options.content, nth);
    const solins = extensionSolinsOf(this.#options.content, nth);
    let counter = 0;
    const result = extend(
      {
        island: this.#document,
        character: session.character,
        cost,
        solins,
        template: templateFor(templates, this.islandId, request.mx, request.my),
        // Identifiers from the island and the place: the same things if the extension is made again after
        // a crash, before any save.
        newId: () => stableId(this.islandId, `module:${request.mx},${request.my}:${++counter}`),
      },
      request,
    );
    if (result.outcome !== 'extended' || !result.island || !result.slots) {
      record(result.outcome);
      return { outcome: result.outcome, replayed: false, inventoryChanged: false };
    }
    // Its share in Solins (lot 6.5), with its entry of the register, named by the registry of modules. The
    // rule checked the balance: the payment cannot fail here.
    session.character = { ...session.character, slots: result.slots };
    const paid =
      solins === 0 ||
      this.transact(characterId, {
        key: request.id,
        kind: 'extension',
        system: 'sink.extensions',
        delta: -solins,
        details: { mx: request.mx, my: request.my, nth },
      });
    if (!paid) throw new Error(`island ${this.islandId}: an extension's Solins checked, then refused`);
    this.#setDocument(result.island);
    this.#unlocks.push({
      ...(solins > 0 ? { ledgerKey: ledgerKey(characterId, request.id) } : {}),
      mx: request.mx,
      my: request.my,
      templateId: result.island.modules[`${request.mx},${request.my}`]?.templateId ?? '',
      characterId,
      cost,
      requestId: request.id,
      unlockedAt: new Date(now),
    });
    session.character = {
      ...session.character,
      slots: result.slots,
      recent: remember(session.character.recent, request.id, 'extended'),
    };
    session.dirty = true;
    return { outcome: 'extended', replayed: false, inventoryChanged: true, spent: cost };
  }

  /**
   * Moves items between two slots of a present character's inventory, once (a request sent again returns
   * its recorded outcome). Nothing is created or lost: the shared inventory rules guarantee it.
   */
  moveItems(characterId: string, request: MoveItemsRequest, now = this.#clock()): ActionReport {
    const session = this.#sessions.get(characterId);
    if (this.#closed || !session) return { outcome: 'invalid', replayed: false, inventoryChanged: false };
    const known = session.character.recent.find((r) => r.id === request.id);
    if (known) return { outcome: known.outcome as ActionOutcome, replayed: true, inventoryChanged: false };
    if (session.lastMoveAt !== undefined) {
      session.moveTokens = Math.min(
        MOVE_BURST,
        session.moveTokens + ((now - session.lastMoveAt) * MOVES_PER_SECOND) / 1000,
      );
    }
    session.lastMoveAt = now;
    if (session.moveTokens < 1) return { outcome: 'too-fast', replayed: false, inventoryChanged: false };
    session.moveTokens -= 1;
    const slots = moveStack(session.character.slots, request.from, request.to, request.qty, this.catalog.stackSize);
    const outcome = slots ? 'moved' : 'invalid';
    session.character = {
      ...session.character,
      slots: slots ?? session.character.slots,
      recent: remember(session.character.recent, request.id, outcome),
    };
    session.dirty = true;
    return { outcome, replayed: false, inventoryChanged: slots !== null };
  }

  /**
   * Moves items between a present character's slots and a chest within reach, once (a request sent again
   * returns its recorded outcome), at the pace of moves in the bag. What went in and out of the chest is
   * journaled, and written with the island and the inventory in the same save.
   */
  chestMove(characterId: string, request: ChestMoveRequest, now = this.#clock()): ActionReport {
    const session = this.#sessions.get(characterId);
    const player = this.players.get(characterId);
    if (this.#closed || !session || !player) return { outcome: 'invalid', replayed: false, inventoryChanged: false };
    const known = session.character.recent.find((r) => r.id === request.id);
    if (known) return { outcome: known.outcome as ActionOutcome, replayed: true, inventoryChanged: false };
    if (session.lastMoveAt !== undefined) {
      session.moveTokens = Math.min(
        MOVE_BURST,
        session.moveTokens + ((now - session.lastMoveAt) * MOVES_PER_SECOND) / 1000,
      );
    }
    session.lastMoveAt = now;
    if (session.moveTokens < 1) return { outcome: 'too-fast', replayed: false, inventoryChanged: false };
    session.moveTokens -= 1;
    if (!can(this.#permissions.get(characterId) ?? 0, 'chests')) {
      return { outcome: 'not-allowed', replayed: false, inventoryChanged: false };
    }
    const result = moveWithChest(
      { island: this.#document, character: session.character, body: player, catalog: this.catalog },
      request,
    );
    if (result.island) this.#setDocument(result.island);
    for (const transfer of result.transfers ?? []) {
      this.#transfers.push({
        chestId: request.chest,
        characterId,
        item: transfer.item,
        qty: transfer.qty,
        requestId: request.id,
        occurredAt: new Date(now),
      });
    }
    session.character = {
      ...session.character,
      slots: result.slots ?? session.character.slots,
      recent: remember(session.character.recent, request.id, result.outcome),
    };
    session.dirty = true;
    // What was taken out of the chest is held: found, if it was not (lot 5.2).
    const progress = result.slots ? this.#progress(session, [], heldStacks(result.slots)) : {};
    return {
      outcome: result.outcome,
      replayed: false,
      inventoryChanged: result.slots !== undefined,
      ...progress,
      ...(result.island ? { changed: request.chest } : {}),
    };
  }

  /**
   * The same character, back on a new connection while its old one waited to reconnect: it keeps its
   * place, inventory and session; only its count of movement inputs restarts (the new connection counts
   * from one) and its permissions are the new ticket's.
   */
  takeOver(characterId: string, permissions: number): PresentPlayer | undefined {
    const player = this.players.get(characterId);
    if (!player || !this.#sessions.has(characterId)) return undefined;
    player.seq = 0;
    player.motion = 'idle';
    this.#budgets.set(characterId, { tokens: MOVEMENT.burstSteps, refilledAt: undefined });
    this.#permissions.set(characterId, permissions);
    return player;
  }

  /** A present member's permissions changed (lot 3.7): applied to their next actions. */
  setPermissions(characterId: string, permissions: number): void {
    if (this.#sessions.has(characterId)) this.#permissions.set(characterId, permissions);
  }

  /** What a chest holds now (null: no such chest). */
  chestSlots(chest: string): readonly Slot[] | null {
    return chestOf(this.#document, chest)?.slots ?? null;
  }

  /**
   * Resources whose time has come grow back, and fruit trees bear again (server time, whatever happened while
   * the island was unloaded). A blocking one waits while a character stands where it would reappear.
   * Returns the resources changed.
   */
  regrow(now = this.#clock()): string[] {
    const { island, regrown, fruited } = regrowResources(this.#document, now, (thing) => {
      const rule = this.catalog.placement(thing.def);
      if (!rule?.blocking) return true;
      const tiles = footprintTiles(thing, rule);
      const blocked: CollisionMap = { isBlocked: (tx, ty) => tiles.some((t) => t.x === tx && t.y === ty) };
      return ![...this.players.values()].some((p) => collides(blocked, p.x, p.y));
    });
    if (regrown.length > 0 || fruited.length > 0) this.#setDocument(island);
    return [...regrown, ...fruited];
  }

  /** Marks the island as changed. */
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
    const characters = changed.map(([id, s]) => ({
      id,
      sessionEpoch: s.epoch,
      inventory: structuredClone(s.character) as unknown as Record<string, unknown>,
    }));
    const departed = [...this.#departed.keys()];
    const transfers = this.#transfers.splice(0); // written with this save, or kept for the next one
    const unlocks = this.#unlocks.splice(0);
    const ledger = this.#ledger.splice(0);
    this.#islandDirty = false;
    for (const [, s] of changed) s.dirty = false;
    try {
      this.#stateVersion = await checkpoint(this.#db, {
        islandId: this.islandId,
        holderId: this.#options.holderId,
        epoch: this.epoch,
        schemaVersion: ISLAND_SCHEMA_VERSION,
        contentVersion: this.document.contentVersion,
        document,
        characters,
        characterSchemaVersion: CHARACTER_DOCUMENT_VERSION,
        transfers,
        unlocks,
        ledger,
      });
      for (const id of departed) this.#departed.delete(id);
    } catch (error) {
      if (error instanceof FencedError) {
        this.#closed = true; // another room owns the island now
      } else {
        this.#islandDirty = true;
        for (const [, s] of changed) s.dirty = true;
        this.#transfers.unshift(...transfers);
        this.#unlocks.unshift(...unlocks);
        this.#ledger.unshift(...ledger);
      }
      throw error;
    }
    // A long session gets its periodic restore point too, of what was just saved (lot 4.8).
    const now = this.#clock();
    if (now >= this.#nextRestorePointAt) {
      const every = this.#options.restorePointMs ?? RESTORE_POINT_MS;
      this.#nextRestorePointAt = now + every;
      try {
        await snapshotIfDue(this.#db, this.islandId, every);
      } catch (error) {
        this.#nextRestorePointAt = now; // tried again at the next save
        throw new Error(`saved, but the periodic restore point failed: ${String(error)}`, { cause: error });
      }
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

/**
 * An identifier in the shape of a UUID, always the same for an island and a definition: an object given to
 * an island when it wakes is the same object if it is given again after a crash, before any save.
 */
function stableId(islandId: string, def: string): string {
  const hex = createHash('sha256').update(`${islandId}\u0000${def}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
