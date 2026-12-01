// The player's actions on the island (lot 3.1). "Use" (E or Space, or a click) acts on the selected tile
// with the selected toolbar slot. The client asks the shared rules what will happen, shows it at once
// (prediction: a picked flower leaves the ground and flies to the player before the server has answered),
// and sends the request; the server's answer confirms or undoes. Requests not answered yet are sent again
// after a reconnection with their own ids: the server recognises them and never applies one twice.
import { gameCatalog, type Content } from '@cozy/content';
import {
  collisionsOf,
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
import { CHIPS, LEAVES, Particles, WOOD } from './particles.ts';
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

/** Refusals the player should notice (the others mean "nothing to do there"). */
export type Refusal = 'inventory-full' | 'wrong-tool' | 'too-fast' | 'not-allowed';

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
  readonly #listeners: (() => void)[] = [];
  #island: IslandDocument;
  #slots: readonly Slot[] = emptySlots();
  #selected = 0;
  #lastActionAt = -Infinity;
  /** Called when the server refuses something the player should notice. */
  onRefusal: (refusal: Refusal) => void = () => undefined;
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
      const dev = window as { __cozyActions?: () => { slots: readonly Slot[]; pending: number; selected: number } };
      dev.__cozyActions = () => ({ slots: this.#slots, pending: this.#pending.size, selected: this.#selected });
      this.#listeners.push(() => delete dev.__cozyActions);
    }
    // Other players' hits and takings, as they arrive from the server.
    world.resources.events = {
      hit: (def, at) => this.#feelHit(def, at, 0.6),
      taken: (def, at) => this.#feelTaken(def, at, 0.6),
    };
    const tick = (ticker: { deltaMS: number }): void => {
      this.#pickups.update(ticker.deltaMS);
      this.#particles.update(ticker.deltaMS);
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
    this.setSlots(predicted);
    sendMove({ id: crypto.randomUUID(), from, to, qty });
  }

  /** Uses the selected slot on the selected tile. */
  use(now = performance.now()): void {
    const tile = this.#presence.selectedTile;
    const body = this.#presence.localBody;
    if (!tile || !body || this.#presence.paused) return;
    const held = this.#slots[this.#selected];
    const cooldown = (held && this.#catalog.tool(held.item)?.cooldownMs) || HAND_COOLDOWN_MS;
    if (now - this.#lastActionAt < cooldown) return;
    const request: UseRequest = { id: crypto.randomUUID(), x: tile.x, y: tile.y, slot: this.#selected };
    const predicted = useOnTile(
      {
        island: this.#island,
        character: { v: 2, slots: this.#slots, recent: [] },
        body,
        catalog: this.#catalog,
        now: Date.now(),
        random: () => 0,
      },
      request,
    );
    // Nothing there to act on: no request at all (the server would say the same).
    if (predicted.outcome === 'nothing' || predicted.outcome === 'out-of-reach' || predicted.outcome === 'invalid') {
      return;
    }
    this.#lastActionAt = now;
    if (predicted.action) this.#presence.act(predicted.action, tile, cooldown);
    let hidden: string | undefined;
    const target = predicted.target;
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
      // Each drop flies to the player, a little apart; the sound comes when the first arrives.
      let first = true;
      for (const [i, drop] of (predicted.gained ?? []).entries()) {
        const icon = this.#content.items.get(drop.item)?.icon;
        if (!icon) continue;
        const from = {
          x: at.x + (i % 2 === 0 ? -3 : 3) * Math.min(i, 1),
          y: at.y - (predicted.action === 'pick' ? 0 : 6),
        };
        const arrived = first
          ? () => this.#sounds.playOneOf(['sfx.blup.1', 'sfx.blup.2'], { vary: 80 })
          : () => undefined;
        first = false;
        this.#pickups.fly(icon, from, () => this.#presence.playerChest(), arrived);
      }
    }
    this.#pending.set(request.id, { request, predicted: predicted.outcome, ...(hidden ? { hidden } : {}) });
    this.#send(request);
  }

  /** The server's answer to a request. */
  result(message: ResultMessage): void {
    const pending = this.#pending.get(message.id);
    this.#pending.delete(message.id);
    if (pending?.hidden && message.outcome !== 'gathered') this.#world.resources.unhide(pending.hidden);
    if (
      message.outcome === 'inventory-full' ||
      message.outcome === 'wrong-tool' ||
      message.outcome === 'too-fast' ||
      message.outcome === 'not-allowed'
    ) {
      this.onRefusal(message.outcome);
    }
  }

  /** Requests the server has not answered yet (sent again after a reconnection). */
  unanswered(): UseRequest[] {
    return [...this.#pending.values()].map((p) => p.request);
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

  /** The player's slots as the server holds them. */
  setSlots(slots: readonly Slot[]): void {
    this.#slots = slots;
    this.onSlots(slots, this.#selected);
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
  }
}
