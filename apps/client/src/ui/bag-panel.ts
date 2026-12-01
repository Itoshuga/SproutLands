// The bag (lot 3.2): the whole inventory in a panel, the toolbar row on top, the 24 bag slots below.
// Items move by drag and drop (the whole stack; half of it with the right button or Shift), or with the
// keyboard: Enter or Space takes a stack (half with Shift), then puts it on the slot chosen next; Escape
// lets go, then closes. The name of what is pointed at, focused or held is written at the bottom.
import { HOTBAR_SLOTS, INVENTORY_SLOTS, type Slot } from '@cozy/shared';
import { Container, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { panel, semanticLayer } from './kit.ts';
import { itemName, SLOT_HEIGHT, SLOT_WIDTH, SlotView } from './slot-view.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const COLUMNS = 8;
const GAP = 2;
const PADDING = 10;
const TITLE_HEIGHT = 14;
/** Space between the toolbar row and the bag rows. */
const ROW_BREAK = 6;
/** Two lines of the body font: what is held or pointed at, or the help. */
const FOOTER_LINES = 2;
const FOOTER_HEIGHT = 22;
const GRID_WIDTH = COLUMNS * SLOT_WIDTH + (COLUMNS - 1) * GAP;
const ROWS = INVENTORY_SLOTS / COLUMNS;
const PANEL_WIDTH = GRID_WIDTH + 2 * PADDING;
const PANEL_HEIGHT = TITLE_HEIGHT + ROWS * (SLOT_HEIGHT + GAP) + ROW_BREAK + FOOTER_HEIGHT + 2 * PADDING;

interface Held {
  readonly from: number;
  readonly qty: number;
}

export class BagPanel {
  readonly container = new Container();
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  readonly #move: (from: number, to: number, qty: number) => void;
  readonly #onClose: () => void;
  readonly #views: SlotView[] = [];
  readonly #footer: Label;
  readonly #ghost: Sprite;
  readonly #iconOf: (item: string) => string | undefined;
  readonly #assets: GameAssets;
  readonly #unsubscribe: () => void;
  readonly #listeners: (() => void)[] = [];
  #slots: readonly Slot[] = [];
  #held: Held | undefined;
  #dragging = false;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    sounds: Sounds,
    iconOf: (item: string) => string | undefined,
    move: (from: number, to: number, qty: number) => void,
    onClose: () => void,
  ) {
    this.#assets = assets;
    this.#stage = stage;
    this.#sounds = sounds;
    this.#iconOf = iconOf;
    this.#move = move;
    this.#onClose = onClose;
    const frame = panel(assets, PANEL_WIDTH, PANEL_HEIGHT);
    const title = new Label(assets, t('bag.title'), FONTS.title, COLOURS.ink);
    title.position.set(Math.round((PANEL_WIDTH - title.textWidth) / 2), PADDING - 2);
    this.#footer = new Label(assets, '', FONTS.body, COLOURS.ink, GRID_WIDTH, FOOTER_LINES);
    this.#footer.position.set(PADDING, PANEL_HEIGHT - PADDING - FOOTER_HEIGHT + 3);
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
        PADDING + TITLE_HEIGHT + row * (SLOT_HEIGHT + GAP) + (row > 0 ? ROW_BREAK : 0),
      );
      view.on('pointerdown', (event: { button: number; shiftKey: boolean }) =>
        this.#grab(i, event.button === 2 || event.shiftKey, true),
      );
      view.on('pointerover', () => this.#describe());
      view.on('pointerout', () => this.#describe());
      view.element.addEventListener('click', (event) => this.#keyboardPick(i, event.shiftKey));
      view.element.addEventListener('focus', () => this.#describe());
      this.container.addChild(view);
      this.#views.push(view);
    }
    this.#ghost = new Sprite();
    this.#ghost.anchor.set(0.5);
    this.#ghost.visible = false;
    this.container.visible = false;
    this.#setElementsVisible(false); // a closed bag is not reached with Tab nor read aloud
    stage.ui.addChild(this.container, this.#ghost);
    this.#unsubscribe = stage.onResize(() => this.#layout());

    const pointerMove = (event: PointerEvent): void => {
      const dpr = this.#stage.metrics.dpr;
      this.#ghost.position.set(Math.round(event.clientX * dpr), Math.round(event.clientY * dpr));
    };
    const pointerUp = (): void => {
      if (!this.#dragging || !this.#held) return;
      const target = this.#views.findIndex((view) => view.hovered);
      if (target >= 0 && target !== this.#held.from) this.#drop(target);
      else this.#release();
    };
    const noMenu = (event: Event): void => {
      if (this.isOpen) event.preventDefault(); // the right button splits a stack
    };
    const canvas = stage.app.canvas;
    canvas.addEventListener('pointermove', pointerMove);
    window.addEventListener('pointerup', pointerUp);
    canvas.addEventListener('contextmenu', noMenu);
    this.#listeners.push(
      () => canvas.removeEventListener('pointermove', pointerMove),
      () => window.removeEventListener('pointerup', pointerUp),
      () => canvas.removeEventListener('contextmenu', noMenu),
    );
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  open(): void {
    if (this.isOpen) return;
    this.container.visible = true;
    this.#setElementsVisible(true);
    this.#layout();
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.7 });
    this.#views[0]?.element.focus({ preventScroll: true });
  }

  /** Escape: lets go of what is held first, then closes. */
  close(): void {
    if (!this.isOpen) return;
    if (this.#held) {
      this.#release();
      return;
    }
    this.container.visible = false;
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
    for (const view of this.#views) view.element.blur();
    this.#setElementsVisible(false);
    this.#onClose();
  }

  show(slots: readonly Slot[]): void {
    this.#slots = slots;
    // A held stack that changed under us (the server corrected it) is let go.
    if (this.#held && !slots[this.#held.from]) this.#release();
    this.#views.forEach((view, i) => view.show(slots[i] ?? null, this.#held?.from === i));
    this.#describe();
  }

  #grab(slot: number, half: boolean, drag: boolean): void {
    const stack = this.#slots[slot];
    if (!stack || !this.isOpen) return;
    this.#held = { from: slot, qty: half ? Math.ceil(stack.qty / 2) : stack.qty };
    this.#dragging = drag;
    const icon = this.#iconOf(stack.item);
    if (drag && icon) {
      this.#ghost.texture = this.#assets.texture(icon);
      this.#ghost.scale.set(this.#stage.metrics.uiScale);
      this.#ghost.visible = true;
    }
    this.#sounds.play('sfx.squick.1', { bus: 'ui', vary: 60 });
    this.show(this.#slots);
  }

  #keyboardPick(slot: number, half: boolean): void {
    if (this.#held) this.#drop(slot);
    else this.#grab(slot, half, false);
  }

  #drop(target: number): void {
    const held = this.#held;
    this.#release();
    if (!held || target === held.from) return;
    this.#move(held.from, target, held.qty);
    this.#sounds.play('sfx.squick.2', { bus: 'ui', vary: 60 });
  }

  #release(): void {
    this.#held = undefined;
    this.#dragging = false;
    this.#ghost.visible = false;
    this.#views.forEach((view, i) => view.show(this.#slots[i] ?? null, false));
    this.#describe();
  }

  /** The footer: what is held, or what is pointed at or focused. */
  #describe(): void {
    const held = this.#held && this.#slots[this.#held.from];
    const pointed = this.#views.find((view) => view.hovered)?.slot ?? null;
    const text = held
      ? t('bag.holding', { item: itemName(held.item), qty: String(this.#held?.qty ?? held.qty) })
      : pointed
        ? `${itemName(pointed.item)}${pointed.qty > 1 ? ` (${pointed.qty})` : ''}`
        : t('bag.help');
    this.#footer.setText(text);
  }

  #setElementsVisible(visible: boolean): void {
    for (const view of this.#views) view.element.hidden = !visible;
  }

  #layout(): void {
    const { width, height, uiScale } = this.#stage.metrics;
    this.container.scale.set(uiScale);
    this.container.position.set(
      Math.round((width - PANEL_WIDTH * uiScale) / 2),
      Math.round((height - PANEL_HEIGHT * uiScale) / 2),
    );
  }

  destroy(): void {
    for (const stop of this.#listeners) stop();
    this.#unsubscribe();
    this.#ghost.destroy();
    this.container.destroy({ children: true });
  }
}
