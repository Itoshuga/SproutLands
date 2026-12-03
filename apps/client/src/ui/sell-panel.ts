// The merchant's crate (lot 6.3): the bag in a panel; choosing a stack shows what the merchant pays for one
// and for all of it, before anything is sold. "Vendre 1" or "Tout vendre" asks the server, which takes the
// items and pays the Solins together; the bag changes when it answers (no prediction: money is never shown
// before it is real). The tools are never taken. Keyboard: Tab from slot to slot, Enter chooses, then the
// buttons; Escape or "Fermer" closes.
import { HOTBAR_SLOTS, INVENTORY_SLOTS, type Slot } from '@cozy/shared';
import { Container } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { Button, panel, semanticLayer } from './kit.ts';
import { itemName, SLOT_HEIGHT, SLOT_WIDTH, SlotView } from './slot-view.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const COLUMNS = 8;
const GAP = 2;
const PADDING = 10;
const TITLE_HEIGHT = 14;
const ROW_BREAK = 6;
const FOOTER_LINES = 2;
const GRID_WIDTH = COLUMNS * SLOT_WIDTH + (COLUMNS - 1) * GAP;
const ROWS = INVENTORY_SLOTS / COLUMNS;
const PANEL_WIDTH = GRID_WIDTH + 2 * PADDING;
const BUTTON_GAP = 6;
const BUTTON_WIDTH = Math.floor((GRID_WIDTH - 2 * BUTTON_GAP) / 3);

export class SellPanel {
  readonly container = new Container();
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  readonly #price: (item: string) => number | undefined;
  readonly #sell: (crate: string, item: string, qty: number) => void;
  readonly #onClose: () => void;
  readonly #views: SlotView[] = [];
  readonly #footer: Label;
  readonly #one: Button;
  readonly #all: Button;
  readonly #close: Button;
  readonly #height: number;
  readonly #unsubscribe: () => void;
  #slots: readonly Slot[] = [];
  #crate: string | undefined;
  #chosen: string | undefined;
  /** A sale asked and not answered yet: nothing else is sold meanwhile. */
  #waiting = false;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    sounds: Sounds,
    iconOf: (item: string) => string | undefined,
    price: (item: string) => number | undefined,
    sell: (crate: string, item: string, qty: number) => void,
    onClose: () => void,
  ) {
    this.#stage = stage;
    this.#sounds = sounds;
    this.#price = price;
    this.#sell = sell;
    this.#onClose = onClose;
    const gridTop = PADDING + TITLE_HEIGHT;
    const footerTop = gridTop + ROWS * (SLOT_HEIGHT + GAP) + ROW_BREAK + 4;
    const buttonsTop = footerTop + FOOTER_LINES * assets.font(FONTS.body).lineHeight + 2;
    this.#height = buttonsTop + 27 + PADDING;
    const frame = panel(assets, PANEL_WIDTH, this.#height);
    const title = new Label(assets, t('sell.title'), FONTS.title, COLOURS.ink);
    title.position.set(Math.round((PANEL_WIDTH - title.textWidth) / 2), PADDING - 2);
    this.#footer = new Label(assets, '', FONTS.body, COLOURS.ink, GRID_WIDTH, FOOTER_LINES);
    this.#footer.position.set(PADDING, footerTop);
    this.container.addChild(frame, title, this.#footer);
    const layer = semanticLayer();
    for (let i = 0; i < INVENTORY_SLOTS; i++) {
      const caption =
        i < HOTBAR_SLOTS
          ? t('bag.toolbar-slot', { n: String(i + 1) })
          : t('bag.slot', { n: String(i - HOTBAR_SLOTS + 1) });
      const view = new SlotView(assets, caption, layer, iconOf);
      const row = Math.floor(i / COLUMNS);
      view.position.set(
        PADDING + (i % COLUMNS) * (SLOT_WIDTH + GAP),
        gridTop + row * (SLOT_HEIGHT + GAP) + (row > 0 ? ROW_BREAK : 0),
      );
      view.on('pointertap', () => this.#choose(i));
      view.element.addEventListener('click', (event) => {
        if (event.detail === 0) this.#choose(i); // keyboard: Enter or Space
      });
      this.container.addChild(view);
      this.#views.push(view);
    }
    this.#one = new Button(assets, t('sell.one'), BUTTON_WIDTH, () => this.#confirm(false));
    this.#all = new Button(assets, t('sell.all'), BUTTON_WIDTH, () => this.#confirm(true));
    this.#close = new Button(assets, t('workbench.close'), BUTTON_WIDTH, () => this.close());
    [this.#one, this.#all, this.#close].forEach((button, k) => {
      button.position.set(PADDING + k * (BUTTON_WIDTH + BUTTON_GAP), buttonsTop);
      this.container.addChild(button);
    });
    this.container.visible = false;
    this.#setElementsVisible(false);
    stage.ui.addChild(this.container);
    this.#unsubscribe = stage.onResize(() => this.#layout());
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  /** Where the sale buttons are, in screen pixels: the coins start there. */
  get coinsFrom(): { x: number; y: number } {
    const bounds = this.#all.getBounds();
    return { x: bounds.x + bounds.width / 2, y: bounds.y };
  }

  open(crate: string): void {
    this.#crate = crate;
    this.#chosen = undefined;
    this.#waiting = false;
    if (this.isOpen) return;
    this.container.visible = true;
    this.#setElementsVisible(true);
    this.#layout();
    this.#say(t('sell.help'));
    this.#render();
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.7 });
    setTimeout(() => {
      if (this.isOpen) this.#views[0]?.element.focus({ preventScroll: true });
    }, 0);
  }

  close(): void {
    if (!this.isOpen) return;
    this.container.visible = false;
    this.#setElementsVisible(false);
    for (const view of this.#views) view.element.blur();
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
    this.#onClose();
  }

  show(slots: readonly Slot[]): void {
    this.#slots = slots;
    if (this.isOpen) this.#render();
  }

  /** The server's answer to a sale asked here. */
  answered(sold: { item: string; qty: number; earned: number } | undefined): void {
    this.#waiting = false;
    if (sold) {
      this.#say(t('sell.sold', { item: itemName(sold.item), qty: String(sold.qty), n: String(sold.earned) }));
      if (this.#countOf(sold.item) === 0) this.#chosen = undefined;
    }
    this.#render();
  }

  refused(message: string): void {
    this.#waiting = false;
    this.#say(message, true);
    this.#render();
  }

  #choose(i: number): void {
    const slot = this.#slots[i];
    if (!slot) return;
    this.#chosen = slot.item;
    this.#sounds.play('sfx.squick.1', { bus: 'ui', vary: 60 });
    const price = this.#price(slot.item);
    if (price === undefined) this.#say(t('sell.unsellable', { item: itemName(slot.item) }), true);
    else {
      const qty = this.#countOf(slot.item);
      this.#say(
        t('sell.offer', { item: itemName(slot.item), price: String(price), qty: String(qty), n: String(price * qty) }),
      );
    }
    this.#render();
  }

  #confirm(all: boolean): void {
    const item = this.#chosen;
    if (!item || !this.#crate || this.#waiting || this.#price(item) === undefined) return;
    const qty = all ? this.#countOf(item) : 1;
    if (qty < 1) return;
    this.#waiting = true;
    this.#sell(this.#crate, item, qty);
    this.#render();
  }

  #countOf(item: string): number {
    return this.#slots.reduce((n, slot) => n + (slot?.item === item ? slot.qty : 0), 0);
  }

  #say(text: string, error = false): void {
    this.#footer.setColour(error ? COLOURS.error : COLOURS.ink);
    this.#footer.setText(text);
  }

  #render(): void {
    this.#views.forEach((view, i) => {
      const slot = this.#slots[i] ?? null;
      view.show(slot, slot !== null && slot.item === this.#chosen);
    });
    const price = this.#chosen ? this.#price(this.#chosen) : undefined;
    const qty = this.#chosen ? this.#countOf(this.#chosen) : 0;
    const able = price !== undefined && qty > 0 && !this.#waiting;
    this.#one.disabled = !able;
    this.#all.disabled = !able;
    this.#one.setText(able ? t('sell.one-for', { n: String(price) }) : t('sell.one'));
    this.#all.setText(able ? t('sell.all-for', { n: String(price * qty) }) : t('sell.all'));
  }

  #setElementsVisible(visible: boolean): void {
    for (const button of [this.#one, this.#all, this.#close]) button.element.hidden = !visible;
    for (const view of this.#views) view.element.hidden = !visible;
  }

  #layout(): void {
    const { width, height, uiScale } = this.#stage.metrics;
    this.container.scale.set(uiScale);
    this.container.position.set(
      Math.round((width - PANEL_WIDTH * uiScale) / 2),
      Math.round((height - this.#height * uiScale) / 2),
    );
  }

  destroy(): void {
    this.#unsubscribe();
    this.container.destroy({ children: true });
  }
}
