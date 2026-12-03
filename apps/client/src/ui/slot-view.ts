// One inventory slot drawn in the canvas (lot 3.2): the UI pack's rounded slot (lighter when idle, darker
// when selected), the item's icon at its own pixel size, centred, and the quantity when there are several.
// Like every interactive component (ADR 0008), it has a real button in the semantic layer: keyboard focus
// and screen readers work natively, and a focused slot shows a ring (never colour alone).
import { LOCALES, nameKey } from '@cozy/content';
import type { Slot } from '@cozy/shared';
import { Container, Graphics, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { t } from '../i18n/index.ts';
import { COLOURS, FONTS, Label } from './text.ts';

export const SLOT_WIDTH = 30;
export const SLOT_HEIGHT = 32;
/** The well of the slot sprite: where the icon sits (measured on ui.slot). */
const WELL = { x: 15, y: 15 };

/** An item's name in the player's language (content translations). */
export const itemName = (item: string): string => LOCALES['fr']?.[nameKey(item)] ?? item;

export class SlotView extends Container {
  readonly element: HTMLButtonElement;
  readonly #assets: GameAssets;
  readonly #iconOf: (item: string) => string | undefined;
  readonly #frame: Sprite;
  readonly #icon = new Sprite();
  readonly #qty: Label;
  readonly #qtyShadow: Label;
  readonly #ring = new Graphics();
  #slot: Slot = null;
  #selected = false;
  /** Shown as a silhouette: an item of the collection not found yet (lot 5.2). */
  #unknown = false;
  #hover = false;
  #focused = false;
  #caption: string;

  constructor(assets: GameAssets, caption: string, layer: HTMLElement, iconOf: (item: string) => string | undefined) {
    super();
    this.#assets = assets;
    this.#iconOf = iconOf;
    this.#caption = caption;
    this.#frame = new Sprite(assets.texture('ui.slot/idle'));
    this.#qtyShadow = new Label(assets, '', FONTS.body, COLOURS.light);
    this.#qty = new Label(assets, '', FONTS.body, COLOURS.ink);
    this.#ring.rect(-1, -1, SLOT_WIDTH + 2, SLOT_HEIGHT + 2).stroke({ width: 1, color: COLOURS.ink, alignment: 1 });
    this.#icon.anchor.set(0.5);
    this.addChild(this.#frame, this.#icon, this.#qtyShadow, this.#qty, this.#ring);
    this.eventMode = 'static';
    this.cursor = 'pointer';
    this.on('pointerover', () => this.#set({ hover: true }));
    this.on('pointerout', () => this.#set({ hover: false }));
    this.element = document.createElement('button');
    this.element.type = 'button';
    this.element.addEventListener('focus', () => this.#set({ focused: true }));
    this.element.addEventListener('blur', () => this.#set({ focused: false }));
    layer.append(this.element);
    this.#render();
  }

  get slot(): Slot {
    return this.#slot;
  }

  get hovered(): boolean {
    return this.#hover || this.#focused;
  }

  /** Under the pointer (not merely focused): where a dragged stack is dropped. */
  get pointed(): boolean {
    return this.#hover;
  }

  show(slot: Slot, selected = this.#selected, unknown = false): void {
    this.#slot = slot;
    this.#selected = selected;
    this.#unknown = unknown;
    this.#render();
  }

  setCaption(caption: string): void {
    this.#caption = caption;
    this.#render();
  }

  #set(state: Partial<{ hover: boolean; focused: boolean }>): void {
    this.#hover = state.hover ?? this.#hover;
    this.#focused = state.focused ?? this.#focused;
    this.#render();
  }

  #render(): void {
    const slot = this.#slot;
    this.#frame.texture = this.#assets.texture(this.#selected ? 'ui.slot/selected' : 'ui.slot/idle');
    this.#frame.tint = this.#hover && !this.#selected ? 0xfff8ee : 0xffffff;
    const icon = slot ? this.#iconOf(slot.item) : undefined;
    this.#icon.visible = icon !== undefined;
    // Not found yet: its shape only, in the ink of the interface, faint (never colour alone: also its name).
    this.#icon.tint = this.#unknown ? COLOURS.ink : 0xffffff;
    this.#icon.alpha = this.#unknown ? 0.35 : 1;
    if (icon) {
      this.#icon.texture = this.#assets.texture(icon);
      // Centred on whole pixels: an odd-sized icon must not land between two.
      this.#icon.position.set(
        WELL.x - (this.#icon.texture.width % 2) / 2,
        WELL.y - (this.#icon.texture.height % 2) / 2,
      );
    }
    const qty = slot && slot.qty > 1 && !this.#unknown ? String(slot.qty) : '';
    for (const label of [this.#qty, this.#qtyShadow]) {
      label.setText(qty);
      label.visible = qty !== '';
    }
    this.#qty.position.set(SLOT_WIDTH - 4 - this.#qty.textWidth, SLOT_HEIGHT - 9 - this.#qty.textHeight);
    this.#qtyShadow.position.set(this.#qty.x + 1, this.#qty.y + 1);
    this.#ring.visible = this.#focused;
    const name = this.#unknown
      ? t('journal.unknown')
      : slot
        ? `${itemName(slot.item)}${slot.qty > 1 ? ` (${slot.qty})` : ''}`
        : t('slot.empty');
    this.element.textContent = `${this.#caption} : ${name}`;
    this.element.setAttribute('aria-pressed', String(this.#selected));
  }

  override destroy(): void {
    this.element.remove();
    super.destroy({ children: true });
  }
}
