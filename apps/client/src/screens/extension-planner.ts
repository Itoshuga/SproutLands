// Planning an extension of the island (phase 4, lot 4.3): the world shows where the island may grow, the
// chosen place half seen (extension-preview.ts), the camera goes to it, and a panel gives its name and
// cost (extension-panel.ts). A question confirms (an extension is for good, for every member); the server
// decides, and the new land appears for everyone (the island's new shape). Arrows or a click choose a
// place; Escape leaves.
import { extensionCostOf, extensionSolinsOf } from '@cozy/content';
import {
  type ExtendRequest,
  extensionSlots,
  MODULE_SIZE,
  moduleKey,
  type ResultMessage,
  SUBPIXELS,
  TILE,
} from '@cozy/shared';
import type { Ticker } from 'pixi.js';
import { type MessageKey, t } from '../i18n/index.ts';
import { ExtensionPanel } from '../ui/extension-panel.ts';
import { itemName } from '../ui/slot-view.ts';
import type { ActionController } from '../world/actions.ts';
import { ExtensionPreview } from '../world/extension-preview.ts';
import { type Direction, nearestSlot, type Slot, slotCentre, slotTowards } from '../world/extension-slots.ts';
import { Particles, SPARKLE } from '../world/particles.ts';
import type { Presence } from '../world/presence.ts';
import { confirmMenu, type Game, hideMenu, show } from './screen.ts';

/** What a refusal says (anything else: try again). */
const REFUSALS: Partial<Record<string, MessageKey>> = {
  'missing-inputs': 'extend.refused.missing-inputs',
  'too-poor': 'extend.refused.too-poor',
  exists: 'extend.refused.exists',
  'not-allowed': 'extend.refused.not-allowed',
  'too-far': 'extend.refused.too-far',
  'not-adjacent': 'extend.refused.not-adjacent',
  'covers-dock': 'extend.refused.covers-dock',
};

/** How long the camera stays on new land, while it appears, before going back to the player. */
const CELEBRATION_MS = 1400;

/** Sand and grass, for the dust of new land. */
const LAND = [0xe8c98f, 0xd9b77c, 0x9ccc65];

export class ExtensionPlanner {
  readonly #game: Game;
  readonly #presence: Presence;
  readonly #actions: ActionController;
  readonly #islandId: string;
  readonly #send: (request: ExtendRequest) => void;
  readonly #onClose: () => void;
  readonly #particles: Particles;
  #preview: ExtensionPreview | undefined;
  #panel: ExtensionPanel | undefined;
  #slots: Slot[] = [];
  #chosen = 0;
  #pending: ExtendRequest | undefined;
  #message: { text: string; error: boolean } | undefined;
  /** The question before extending is on screen: Escape answers it, arrows wait. */
  #confirming = false;
  /** New land appearing: the camera on it, the player still, for a moment. */
  #celebration: ReturnType<typeof setTimeout> | undefined;
  readonly #tick = (ticker: Ticker): void => {
    this.#preview?.update(ticker.deltaMS);
    this.#particles.update(ticker.deltaMS);
  };
  readonly #pointer = (event: PointerEvent): void => {
    if (!this.isOpen || !this.#preview) return;
    const { dpr } = this.#game.stage.metrics;
    const view = this.#game.world.camera.view(this.#game.stage.metrics);
    const at = this.#game.stage.screenToWorld(event.clientX * dpr, event.clientY * dpr, view);
    const slot = this.#preview.at(this.#slots, at.x, at.y);
    if (!slot) return;
    this.#chosen = this.#slots.indexOf(slot);
    this.#message = undefined;
    this.#game.sounds.play('sfx.squick.1', { bus: 'ui', vary: 40 });
    this.#refresh();
  };

  constructor(
    game: Game,
    presence: Presence,
    actions: ActionController,
    islandId: string,
    send: (request: ExtendRequest) => void,
    onClose: () => void,
  ) {
    this.#game = game;
    this.#presence = presence;
    this.#actions = actions;
    this.#islandId = islandId;
    this.#send = send;
    this.#onClose = onClose;
    this.#particles = new Particles(game.world.overlay);
    game.stage.app.ticker.add(this.#tick);
  }

  get isOpen(): boolean {
    return this.#panel !== undefined;
  }

  /** Planning, or showing new land: the game menu waits. */
  get busy(): boolean {
    return this.isOpen || this.#celebration !== undefined;
  }

  /** Opens on the place nearest the player; says so when the island cannot grow any more. */
  open(): void {
    if (this.busy) return;
    this.#slots = extensionSlots(this.#actions.island);
    if (this.#slots.length === 0) {
      this.#presence.say(t('extend.none'));
      this.#onClose();
      return;
    }
    const body = this.#presence.localBody;
    const player = body ? { x: body.x / SUBPIXELS, y: body.y / SUBPIXELS } : { x: 0, y: 0 };
    this.#chosen = Math.max(0, nearestSlot(this.#slots, player));
    this.#message = undefined;
    this.#presence.paused = true;
    this.#preview = new ExtensionPreview(this.#game.assets, this.#game.content, this.#game.world, this.#islandId);
    this.#panel = new ExtensionPanel(
      this.#game.assets,
      this.#game.stage,
      (item) => this.#game.content.items.get(item)?.icon,
      {
        choose: (direction) => this.#choose(direction),
        extend: () => this.#confirm(),
        close: () => this.close(),
      },
    );
    this.#game.stage.app.canvas.addEventListener('pointerdown', this.#pointer);
    this.#game.sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.7 });
    this.#refresh();
  }

  close(): void {
    if (!this.isOpen) return;
    if (this.#confirming) {
      this.#confirming = false;
      hideMenu();
      this.#refresh();
      return;
    }
    this.#closeUi();
    this.#presence.lookAt(undefined);
    this.#presence.paused = false;
    this.#game.sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
    this.#onClose();
  }

  #closeUi(): void {
    this.#game.stage.app.canvas.removeEventListener('pointerdown', this.#pointer);
    this.#preview?.destroy();
    this.#panel?.destroy();
    this.#preview = undefined;
    this.#panel = undefined;
  }

  /** The island changed (an extension, maybe by someone else): the places are worked out again. */
  reshape(): void {
    if (!this.isOpen) return;
    // Our own extension, arrived before its answer (sent once saved): the answer closes the planner.
    const pending = this.#pending;
    if (pending && this.#actions.island.modules[moduleKey(pending.mx, pending.my)]) return;
    const chosen = this.#slots[this.#chosen];
    this.#slots = extensionSlots(this.#actions.island);
    if (this.#slots.length === 0) return this.close();
    const still = chosen ? this.#slots.findIndex((s) => s.mx === chosen.mx && s.my === chosen.my) : -1;
    this.#chosen = still >= 0 ? still : Math.min(this.#chosen, this.#slots.length - 1);
    this.#refresh();
  }

  /** The player's slots changed: the cost's "have" too (the place shown is the same). */
  refreshInventory(): void {
    if (this.isOpen) this.#showPanel();
  }

  /** The answer to an extension request: true when it was ours. */
  result(message: ResultMessage): boolean {
    const pending = this.#pending;
    if (!pending || message.id !== pending.id) return false;
    this.#pending = undefined;
    if (message.outcome === 'extended') {
      // The camera stays on the new land while it appears, then goes back to the player.
      this.#closeUi();
      this.#celebrate(pending);
      this.#presence.say(t('extend.done'));
      this.#presence.lookAt(slotCentre(pending));
      this.#celebration = setTimeout(() => {
        this.#celebration = undefined;
        this.#presence.lookAt(undefined);
        this.#presence.paused = false;
        this.#onClose();
      }, CELEBRATION_MS);
      return true;
    }
    this.#message = { text: t(REFUSALS[message.outcome] ?? 'extend.refused.other'), error: true };
    this.#game.sounds.play('sfx.boo.1', { volume: 0.35, vary: 50 });
    // The places may have changed meanwhile (the one asked for taken by someone else): known again first.
    const asked = this.#slots[this.#chosen];
    this.#slots = extensionSlots(this.#actions.island);
    if (this.#slots.length === 0) {
      this.close();
      this.#presence.say(t('extend.none'));
      return true;
    }
    const still = asked ? this.#slots.findIndex((s) => s.mx === asked.mx && s.my === asked.my) : -1;
    this.#chosen = still >= 0 ? still : Math.min(this.#chosen, this.#slots.length - 1);
    this.#refresh();
    return true;
  }

  /** A request not answered (the connection dropped): sent again, recognised by the server. */
  unanswered(): ExtendRequest | undefined {
    return this.#pending;
  }

  #choose(direction: Direction | 'previous' | 'next'): void {
    if (this.#pending || this.#confirming || this.#slots.length === 0) return;
    const count = this.#slots.length;
    if (direction === 'previous' || direction === 'next') {
      this.#chosen = (this.#chosen + (direction === 'next' ? 1 : count - 1)) % count;
    } else {
      const from = this.#slots[this.#chosen];
      const next = from ? slotTowards(this.#slots, from, direction) : -1;
      if (next < 0) return;
      this.#chosen = next;
    }
    this.#message = undefined;
    this.#game.sounds.play('sfx.squick.1', { bus: 'ui', vary: 40 });
    this.#refresh();
  }

  #solinsCost(): number {
    return extensionSolinsOf(this.#game.content, Object.keys(this.#actions.island.modules).length);
  }

  #cost(): ReturnType<typeof extensionCostOf> {
    return extensionCostOf(this.#game.content, Object.keys(this.#actions.island.modules).length);
  }

  /** The place chosen shown in the world, the camera on it, and the panel. */
  #refresh(): void {
    const slot = this.#slots[this.#chosen];
    if (!slot || !this.#preview || !this.#panel) return;
    this.#preview.show(this.#actions.island, this.#slots, slot);
    // The place in the middle of what the panel leaves of the screen.
    const centre = slotCentre(slot);
    const lift = this.#panel.occupied / 2 / this.#game.stage.metrics.zoom;
    this.#presence.lookAt({ x: centre.x, y: Math.round(centre.y + lift) });
    this.#showPanel();
  }

  /** The panel alone (the cost's "have", a message): the place shown in the world does not change. */
  #showPanel(): void {
    const slot = this.#slots[this.#chosen];
    if (!slot || !this.#preview || !this.#panel) return;
    this.#panel.show({
      name: itemName(this.#preview.templateOf(slot)),
      index: this.#chosen,
      count: this.#slots.length,
      cost: this.#cost(),
      solins: { need: this.#solinsCost(), have: this.#actions.solins },
      slots: this.#actions.slots,
      ...(this.#pending
        ? { message: { text: t('extend.pending'), error: false } }
        : this.#message
          ? { message: this.#message }
          : {}),
      pending: this.#pending !== undefined,
    });
  }

  #confirm(): void {
    const slot = this.#slots[this.#chosen];
    if (!slot || !this.#preview || this.#pending) return;
    const name = itemName(this.#preview.templateOf(slot));
    const solins = this.#solinsCost();
    const cost = [
      ...this.#cost().map((stack) => `${stack.qty} × ${itemName(stack.item)}`),
      ...(solins > 0 ? [t('extend.solins', { n: String(solins) })] : []),
    ].join(', ');
    const back = (): void => {
      this.#confirming = false;
      hideMenu();
      this.#refresh();
    };
    this.#confirming = true;
    show(
      confirmMenu(
        this.#game,
        {
          title: t('extend.confirm.title'),
          body: t('extend.confirm.body', { name, cost }),
          confirm: t('extend.confirm.button'),
        },
        () => {
          this.#confirming = false;
          hideMenu();
          this.#pending = { id: crypto.randomUUID(), mx: slot.mx, my: slot.my };
          this.#send(this.#pending);
          this.#showPanel(); // "extending…": the place shown stays as it is
        },
        back,
      ),
    );
  }

  /** New land: dust rising over the place, and a short tune. */
  #celebrate(slot: Slot): void {
    const left = slot.mx * MODULE_SIZE * TILE;
    const top = slot.my * MODULE_SIZE * TILE;
    for (let i = 0; i < 12; i++) {
      const at = { x: left + ((i * 37) % 10) * TILE + TILE / 2, y: top + ((i * 53) % 10) * TILE + TILE / 2 };
      this.#particles.burst(at, i % 3 === 0 ? SPARKLE : LAND, 4, 1.2);
    }
    this.#game.sounds.play('sfx.flute.2', { bus: 'sfx', volume: 0.8 });
  }

  destroy(): void {
    if (this.#celebration !== undefined) clearTimeout(this.#celebration);
    this.#celebration = undefined;
    if (this.isOpen) this.close();
    this.#game.stage.app.ticker.remove(this.#tick);
  }
}
