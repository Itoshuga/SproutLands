// The player's actions on the island (lot 3.1). "Use" (E or Space, or a click) acts on the selected tile
// with the selected toolbar slot. The client asks the shared rules what will happen, shows it at once
// (prediction: a picked flower leaves the ground and flies to the player before the server has answered),
// and sends the request; the server's answer confirms or undoes. Requests not answered yet are sent again
// after a reconnection with their own ids: the server recognises them and never applies one twice.
import { gameCatalog, type Content } from '@cozy/content';
import {
  createCollisionMap,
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
  /** Called when a picked item reaches the player (a sound). */
  onGathered: () => void = () => undefined;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    world: IslandView,
    presence: Presence,
    island: IslandDocument,
    content: Content,
    overlay: Container,
    send: (request: UseRequest) => void,
  ) {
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
    const tick = (ticker: { deltaMS: number }): void => this.#pickups.update(ticker.deltaMS);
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
    let hidden: string | undefined;
    if (predicted.outcome === 'gathered' && predicted.target) {
      const from = this.#world.resources.position(predicted.target);
      this.#world.resources.hide(predicted.target);
      hidden = predicted.target;
      const drop = predicted.gained?.[0];
      const icon = drop && this.#content.items.get(drop.item)?.icon;
      if (from && icon)
        this.#pickups.fly(
          icon,
          from,
          () => this.#presence.playerChest(),
          () => this.onGathered(),
        );
      else this.onGathered();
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
    this.#presence.setCollisionMap(createCollisionMap(this.#island, this.#catalog.placement));
  }

  /** The player's slots as the server holds them. */
  setSlots(slots: readonly Slot[]): void {
    this.#slots = slots;
    this.onSlots(slots, this.#selected);
  }

  destroy(): void {
    for (const stop of this.#listeners) stop();
    this.#pickups.destroy();
  }
}
