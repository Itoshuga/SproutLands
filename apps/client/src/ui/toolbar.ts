// The toolbar (lot 3.2): the first 8 slots of the inventory at the bottom of the screen. Keys 1 to 8, the
// mouse wheel or a click select a slot; the selected one is darker and lifted by a pixel, and the name of
// what is held shows above the bar for a moment (it fades, it never stays in the way).
import { HOTBAR_SLOTS, type Slot } from '@cozy/shared';
import { Container } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { semanticLayer } from './kit.ts';
import { itemName, SLOT_HEIGHT, SLOT_WIDTH, SlotView } from './slot-view.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const GAP = 2;
/** Distance from the bottom of the screen, in interface pixels. */
const MARGIN = 6;
const NAME_MS = 1500;
const NAME_FADE_MS = 400;

/** Height the toolbar takes at the bottom of the screen (other HUD elements stay above it). */
export const TOOLBAR_HEIGHT = SLOT_HEIGHT + MARGIN + 2;

export class Toolbar {
  readonly container = new Container();
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  readonly #slots: SlotView[] = [];
  readonly #name: Label;
  readonly #nameShadow: Label;
  readonly #unsubscribe: () => void;
  readonly #tick = (ticker: { deltaMS: number }): void => this.#fade(ticker.deltaMS);
  #selected = 0;
  #nameAge = Infinity;
  #current: readonly Slot[] = [];

  constructor(
    assets: GameAssets,
    stage: GameStage,
    sounds: Sounds,
    iconOf: (item: string) => string | undefined,
    onSelect: (slot: number) => void,
  ) {
    this.#stage = stage;
    this.#sounds = sounds;
    const layer = semanticLayer();
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const view = new SlotView(assets, t('toolbar.slot', { n: String(i + 1) }), layer, iconOf);
      view.position.set(i * (SLOT_WIDTH + GAP), 0);
      view.on('pointertap', () => onSelect(i));
      view.element.addEventListener('click', () => onSelect(i));
      this.container.addChild(view);
      this.#slots.push(view);
    }
    this.#nameShadow = new Label(assets, '', FONTS.body, COLOURS.ink);
    this.#name = new Label(assets, '', FONTS.body, COLOURS.light);
    this.container.addChild(this.#nameShadow, this.#name);
    stage.ui.addChild(this.container);
    this.#unsubscribe = stage.onResize(() => this.#layout());
    stage.app.ticker.add(this.#tick);
  }

  show(slots: readonly Slot[], selected: number): void {
    const changed = selected !== this.#selected || slots[selected]?.item !== this.#current[selected]?.item;
    this.#current = slots;
    this.#slots.forEach((view, i) => {
      view.show(slots[i] ?? null, i === selected);
      view.y = i === selected ? -1 : 0; // lifted: the eye finds it without relying on colour
    });
    if (selected !== this.#selected) this.#sounds.play('sfx.squick.1', { bus: 'ui', vary: 40 });
    this.#selected = selected;
    if (changed) this.#showName(slots[selected] ?? null);
  }

  #showName(slot: Slot): void {
    const text = slot ? itemName(slot.item) : '';
    this.#name.setText(text);
    this.#nameShadow.setText(text);
    this.#nameAge = text ? 0 : Infinity;
    this.#layout();
    this.#fade(0);
  }

  #fade(frameMs: number): void {
    this.#nameAge += frameMs;
    const alpha = Math.max(0, Math.min(1, (NAME_MS + NAME_FADE_MS - this.#nameAge) / NAME_FADE_MS));
    this.#name.alpha = alpha;
    this.#nameShadow.alpha = alpha;
  }

  #layout(): void {
    const { width, height, uiScale } = this.#stage.metrics;
    const barWidth = HOTBAR_SLOTS * SLOT_WIDTH + (HOTBAR_SLOTS - 1) * GAP;
    this.container.scale.set(uiScale);
    this.container.position.set(
      Math.round((width - barWidth * uiScale) / 2),
      Math.round(height - (SLOT_HEIGHT + MARGIN) * uiScale),
    );
    const nameX = Math.round((barWidth - this.#name.textWidth) / 2);
    this.#name.position.set(nameX, -this.#name.textHeight - 4);
    this.#nameShadow.position.set(nameX, -this.#name.textHeight - 3);
  }

  destroy(): void {
    this.#unsubscribe();
    this.#stage.app.ticker.remove(this.#tick);
    this.container.destroy({ children: true });
  }
}
