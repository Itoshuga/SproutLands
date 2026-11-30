// Colyseus transport around the island room core (ADR 0009). Lifecycle (target architecture §6.2):
// cold → loading (lease, load, validation) → active → draining (grace period after the last player) →
// saving → cold. An empty island costs nothing once unloaded: no room, no timer, no lease.
import { consumeConnectionTicket, type Db, findPlayer } from '@cozy/persistence';
import { GAME_CODES, ISLAND_MESSAGE } from '@cozy/shared';
import type { Content } from '@cozy/content';
import type { IslandRoomMetrics } from '@cozy/telemetry';
import { type Client, Room, ServerError } from '@colyseus/core';
import { type MapSchema, schema, t } from '@colyseus/schema';
import { IslandCore, IslandUnavailableError, MAX_PLAYERS } from './island-core.ts';

export interface RoomTimings {
  /** Save period of tier B changes (ADR 0004). */
  readonly checkpointMs: number;
  readonly leaseTtlMs: number;
  /** How long an empty room waits before it saves and unloads (a returning player finds it warm). */
  readonly graceMs: number;
  /** How long a dropped player keeps their place (network blip, tab reloaded). */
  readonly reconnectSeconds: number;
}

export const DEFAULT_TIMINGS: RoomTimings = {
  checkpointMs: 5_000,
  leaseTtlMs: 15_000,
  graceMs: 60_000,
  reconnectSeconds: 30,
};

export interface IslandRoomDependencies {
  readonly db: Db;
  readonly content: Content;
  readonly holderId: string;
  readonly metrics: IslandRoomMetrics;
  readonly timings: RoomTimings;
  readonly log: (message: string) => void;
}

/** What the static onAuth returns: bound to the seat reservation, so nobody can take another's seat. */
interface SeatAuth {
  readonly islandId: string;
  readonly characterId: string;
  readonly characterName: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TICKET = /^[A-Za-z0-9_-]{43}$/;

const PlayerState = schema({ name: t.string(), x: t.int16(), y: t.int16() }, 'PlayerState');
const IslandState = schema({ players: t.map(PlayerState) }, 'IslandState');
type Players = MapSchema<InstanceType<typeof PlayerState>>;

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;

/** The room class, closed over the server's dependencies (never taken from client options). */
export function islandRoomClass(deps: IslandRoomDependencies) {
  return class IslandRoom extends Room {
    override maxClients = MAX_PLAYERS;
    override autoDispose = false; // the grace period decides when an empty room unloads
    override patchRate = 100; // state patches at 10 Hz

    #core: IslandCore | undefined;
    #timers: NodeJS.Timeout[] = [];
    #drain: NodeJS.Timeout | undefined;

    /**
     * Runs during matchmaking, BEFORE any room is found or created: without a valid ticket for this island,
     * nothing is loaded. Until roles exist (phase 4), only the owner enters their island.
     */
    static override async onAuth(_token: string, options: unknown): Promise<SeatAuth> {
      const islandId = field(options, 'islandId');
      const ticket = field(options, 'ticket');
      if (typeof islandId !== 'string' || !UUID.test(islandId) || typeof ticket !== 'string' || !TICKET.test(ticket)) {
        throw new ServerError(GAME_CODES.ticketRefused, 'ticket refused');
      }
      const consumed = await consumeConnectionTicket(deps.db, ticket, islandId);
      const player = consumed ? await findPlayer(deps.db, consumed.accountId) : null;
      if (!player || player.islandId !== islandId) throw new ServerError(GAME_CODES.ticketRefused, 'ticket refused');
      return { islandId, characterId: player.characterId, characterName: player.characterName };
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
        });
      } catch (error) {
        if (!(error instanceof IslandUnavailableError)) deps.log(`island ${islandId} failed to open: ${String(error)}`);
        throw new ServerError(GAME_CODES.islandUnavailable, 'island unavailable');
      }
      deps.metrics.wakeSeconds.observe((performance.now() - started) / 1000);
      deps.metrics.roomsActive.inc();
      this.setState(new IslandState());
      const core = this.#core;
      this.#timers.push(
        setInterval(() => void this.#save(), deps.timings.checkpointMs),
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
      // One presence per character: a second tab is refused rather than shown twice.
      if (core.players.has(auth.characterId)) throw new ServerError(GAME_CODES.alreadyHere, 'already on the island');
      try {
        const player = await core.join(auth.characterId, auth.characterName);
        const state = new PlayerState();
        Object.assign(state, { name: player.characterName, x: player.x, y: player.y });
        (this.state as { players: Players }).players.set(client.sessionId, state);
      } catch (error) {
        throw new ServerError(
          error instanceof IslandUnavailableError && error.message.includes('full')
            ? GAME_CODES.islandFull
            : GAME_CODES.islandUnavailable,
          error instanceof Error ? error.message : 'island unavailable',
        );
      }
      this.#cancelDrain();
      deps.metrics.players.inc();
      client.send(ISLAND_MESSAGE, core.document);
    }

    /** A dropped connection (network blip, reloaded tab) keeps its place for a while. */
    override async onDrop(client: Client): Promise<void> {
      await this.allowReconnection(client, deps.timings.reconnectSeconds);
    }

    /** The player left for good (by choice, or the reconnection window closed). */
    override async onLeave(client: Client): Promise<void> {
      const auth = client.auth as SeatAuth | undefined;
      const players = (this.state as { players: Players } | undefined)?.players;
      if (players?.has(client.sessionId)) {
        players.delete(client.sessionId);
        deps.metrics.players.dec();
      }
      if (auth) await this.#core?.leave(auth.characterId);
      if (this.clients.length === 0) this.#scheduleDrain();
    }

    override async onDispose(): Promise<void> {
      for (const timer of this.#timers) clearInterval(timer);
      this.#cancelDrain();
      if (this.#core) {
        await this.#core.close();
        deps.metrics.roomsActive.dec();
      }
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
