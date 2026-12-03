// The collection journal (lot 5.2): one tab per page of the collection, each item of the page in a slot.
// What the character has held at least once shows as itself; the rest as a faint silhouette, named "?"
// (never colour alone). The pages and their items are content (collections.json); what is found comes
// from the server with the bag (lot 5.1). Opened with J, closed with J, Escape or its button.
import type { CollectionPage } from '@cozy/content';
import { Container } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { Button, panel, semanticLayer } from './kit.ts';
import { itemName, SLOT_HEIGHT, SLOT_WIDTH, SlotView } from './slot-view.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const GAP = 2;
const PADDING = 10;
const TITLE_HEIGHT = 14;
const COLUMNS = 8;
/** A page holds 24 items at most (content schema). */
const PER_PAGE = 24;
const GRID_WIDTH = COLUMNS * SLOT_WIDTH + (COLUMNS - 1) * GAP;
const TAB_WIDTH = 58;
const TAB_GAP = 3;
const CLOSE_WIDTH = 60;

export class JournalPanel {
  readonly container = new Container();
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  readonly #pages: readonly CollectionPage[];
  readonly #tabs: Button[];
  readonly #views: SlotView[] = [];
  readonly #close: Button;
  readonly #count: Label;
  readonly #footer: Label;
  readonly #onClose: () => void;
  readonly #unsubscribe: () => void;
  readonly #width: number;
  readonly #height: number;
  #found: ReadonlySet<string> = new Set();
  #page = 0;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    sounds: Sounds,
    pages: readonly CollectionPage[],
    iconOf: (item: string) => string | undefined,
    onClose: () => void,
  ) {
    this.#stage = stage;
    this.#sounds = sounds;
    this.#pages = pages;
    this.#onClose = onClose;
    const tabsWidth = pages.length * TAB_WIDTH + Math.max(0, pages.length - 1) * TAB_GAP;
    this.#width = Math.max(GRID_WIDTH, tabsWidth) + 2 * PADDING;
    const tabsY = PADDING + TITLE_HEIGHT;
    const gridY = tabsY + 27 + 6;
    // As many rows as the longest page needs.
    const rows = Math.ceil(Math.max(1, ...pages.map((p) => p.items.length)) / COLUMNS);
    const countY = gridY + rows * (SLOT_HEIGHT + GAP) + 4;
    const footerY = countY + 12;
    const closeY = footerY + 14;
    this.#height = closeY + 27 + PADDING;
    const frame = panel(assets, this.#width, this.#height);
    const title = new Label(assets, t('journal.title'), FONTS.title, COLOURS.ink);
    title.position.set(Math.round((this.#width - title.textWidth) / 2), PADDING - 2);
    this.#count = new Label(assets, '', FONTS.body, COLOURS.ink, GRID_WIDTH);
    this.#footer = new Label(assets, '', FONTS.body, COLOURS.ink, GRID_WIDTH);
    const left = Math.round((this.#width - GRID_WIDTH) / 2);
    this.#count.position.set(left, countY);
    this.#footer.position.set(left, footerY);
    this.container.addChild(frame, title, this.#count, this.#footer);
    const tabsLeft = Math.round((this.#width - tabsWidth) / 2);
    this.#tabs = pages.map((page, i) => {
      const button = new Button(assets, itemName(page.id), TAB_WIDTH, () => this.#showPage(i));
      button.position.set(tabsLeft + i * (TAB_WIDTH + TAB_GAP), tabsY);
      this.container.addChild(button);
      return button;
    });
    const layer = semanticLayer();
    for (let i = 0; i < PER_PAGE; i++) {
      const view = new SlotView(assets, t('journal.slot', { n: String(i + 1) }), layer, iconOf);
      view.position.set(
        left + (i % COLUMNS) * (SLOT_WIDTH + GAP),
        gridY + Math.floor(i / COLUMNS) * (SLOT_HEIGHT + GAP),
      );
      view.on('pointerover', () => this.#describe());
      view.on('pointerout', () => this.#describe());
      view.element.addEventListener('focus', () => this.#describe());
      view.element.addEventListener('blur', () => this.#describe());
      this.container.addChild(view);
      this.#views.push(view);
    }
    this.#close = new Button(assets, t('journal.close'), CLOSE_WIDTH, () => this.close());
    this.#close.position.set(Math.round((this.#width - CLOSE_WIDTH) / 2), closeY);
    this.container.addChild(this.#close);
    this.container.visible = false;
    this.#setElementsVisible(false);
    stage.ui.addChild(this.container);
    this.#unsubscribe = stage.onResize(() => this.#layout());
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  open(): void {
    if (this.isOpen) return;
    this.container.visible = true;
    this.#render();
    this.#layout();
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.7 });
    this.#tabs[this.#page]?.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.container.visible = false;
    this.#setElementsVisible(false);
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
    this.#onClose();
  }

  /** What the character has found, as the server says. */
  show(found: readonly string[]): void {
    this.#found = new Set(found);
    if (this.isOpen) this.#render();
  }

  /** How many items of a page are found, and how many it holds. */
  static tally(page: CollectionPage, found: ReadonlySet<string>): { found: number; of: number } {
    return { found: page.items.filter((item) => found.has(item)).length, of: page.items.length };
  }

  #showPage(i: number): void {
    if (i === this.#page || !this.#pages[i]) return;
    this.#page = i;
    this.#sounds.play('sfx.squick.1', { bus: 'ui', vary: 60 });
    this.#render();
  }

  #render(): void {
    const page = this.#pages[this.#page];
    if (!page) return;
    this.#tabs.forEach((tab, i) => (tab.selected = i === this.#page));
    this.#views.forEach((view, i) => {
      const item = page.items[i];
      view.show(item ? { item, qty: 1 } : null, false, item !== undefined && !this.#found.has(item));
    });
    const { found, of } = JournalPanel.tally(page, this.#found);
    this.#count.setText(
      found === of
        ? t('journal.complete', { of: String(of) })
        : t('journal.count', { found: String(found), of: String(of) }),
    );
    this.#setElementsVisible(true);
    this.#describe();
  }

  /** The footer: the name of what is pointed at or focused, or "?" while it is not found. */
  #describe(): void {
    const page = this.#pages[this.#page];
    const i = this.#views.findIndex((view) => view.hovered);
    const item = i >= 0 ? page?.items[i] : undefined;
    this.#footer.setText(item ? (this.#found.has(item) ? itemName(item) : t('journal.unknown')) : t('journal.help'));
  }

  #setElementsVisible(visible: boolean): void {
    const shown = this.#pages[this.#page]?.items.length ?? 0;
    for (const tab of this.#tabs) tab.element.hidden = !visible;
    this.#views.forEach((view, i) => {
      view.element.hidden = !visible || i >= shown;
      view.visible = i < shown;
    });
    this.#close.element.hidden = !visible;
  }

  #layout(): void {
    const { width, height, uiScale } = this.#stage.metrics;
    this.container.scale.set(uiScale);
    this.container.position.set(
      Math.round((width - this.#width * uiScale) / 2),
      Math.round((height - this.#height * uiScale) / 2),
    );
  }

  destroy(): void {
    this.#unsubscribe();
    this.container.destroy({ children: true });
  }
}
