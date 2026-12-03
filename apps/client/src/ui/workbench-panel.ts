// The workbench (lot 3.5): the recipes made there, in tabs by category (lot 4.5: materials, building,
// furniture, decoration) of two rows each, the chosen one with what it takes against what the bag holds,
// and a button to make it. A tab is a toggle button that stays pressed while it is the one shown. The mouse chooses a recipe and presses the button; the keyboard
// goes from recipe to recipe with Tab, and Enter makes the one focused. What the bag lacks is written in
// the colour of errors, not only told by colour: the counts say it too ("0/1"). Escape or the close button
// closes it. Making a recipe is shown at once (prediction); the server confirms or corrects.
import { RECIPE_CATEGORIES, type Recipe, type RecipeCategory } from '@cozy/content';
import { countItem, type RecipeUnlock, type Slot } from '@cozy/shared';
import { Container, Sprite, type Ticker } from 'pixi.js';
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
const ROWS = 2;
/** Recipes a tab shows at most. */
const PER_TAB = COLUMNS * ROWS;
const GRID_WIDTH = COLUMNS * SLOT_WIDTH + (COLUMNS - 1) * GAP;
const TAB_WIDTH = 76;
const TAB_GAP = 4;
const TABS_WIDTH = RECIPE_CATEGORIES.length * TAB_WIDTH + (RECIPE_CATEGORIES.length - 1) * TAB_GAP;
const PANEL_WIDTH = Math.max(GRID_WIDTH, TABS_WIDTH) + 2 * PADDING + 20;
const TABS_Y = PADDING + TITLE_HEIGHT;
const GRID_Y = TABS_Y + 27 + 6;
const NAME_Y = GRID_Y + ROWS * SLOT_HEIGHT + (ROWS - 1) * GAP + 8;
const INPUTS_Y = NAME_Y + 12;
const BUTTONS_Y = INPUTS_Y + 22;
const FOOTER_Y = BUTTONS_Y + 27 + 6;
// Two lines for the help or a refusal below the buttons.
const PANEL_HEIGHT = FOOTER_Y + 21 + PADDING;
const CRAFT_WIDTH = 80;
const CLOSE_WIDTH = 60;
/** A made recipe hops in its slot: two pixels up and back, whole pixels only. */
const HOP_MS = 220;

export class WorkbenchPanel {
  readonly container = new Container();
  readonly #assets: GameAssets;
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  /** The recipes of each tab, in the order of the content. */
  readonly #tabs: readonly {
    readonly category: RecipeCategory;
    readonly recipes: readonly Recipe[];
    readonly button: Button;
  }[];
  #tab = 0;
  readonly #iconOf: (item: string) => string | undefined;
  readonly #make: (station: string, recipe: string) => void;
  readonly #onClose: () => void;
  readonly #views: SlotView[] = [];
  readonly #name: Label;
  readonly #inputs = new Container();
  readonly #footer: Label;
  readonly #craftButton: Button;
  readonly #closeButton: Button;
  readonly #listeners: (() => void)[] = [];
  #slots: readonly Slot[] = [];
  #selected = 0;
  #station: string | undefined;
  #hop = 0;
  /** Whether the character unlocked a recipe's condition (lot 5.4): locked ones show as silhouettes. */
  #unlocked: (unlock: RecipeUnlock) => boolean = () => false;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    sounds: Sounds,
    title: string,
    recipes: readonly Recipe[],
    iconOf: (item: string) => string | undefined,
    make: (station: string, recipe: string) => void,
    onClose: () => void,
  ) {
    this.#assets = assets;
    this.#stage = stage;
    this.#sounds = sounds;
    this.#iconOf = iconOf;
    this.#make = make;
    this.#onClose = onClose;
    const frame = panel(assets, PANEL_WIDTH, PANEL_HEIGHT);
    const heading = new Label(assets, title, FONTS.title, COLOURS.ink);
    heading.position.set(Math.round((PANEL_WIDTH - heading.textWidth) / 2), PADDING - 2);
    this.#name = new Label(assets, '', FONTS.body, COLOURS.ink, PANEL_WIDTH - 2 * PADDING);
    this.#name.position.set(PADDING, NAME_Y);
    this.#inputs.position.set(PADDING, INPUTS_Y);
    this.#footer = new Label(assets, '', FONTS.body, COLOURS.ink, PANEL_WIDTH - 2 * PADDING, 2);
    this.#footer.position.set(PADDING, FOOTER_Y);
    this.container.addChild(frame, heading, this.#name, this.#inputs, this.#footer);

    // One tab per category the station makes, first in the semantic layer (Tab reaches them first).
    const tabsLeft = Math.round((PANEL_WIDTH - TABS_WIDTH) / 2);
    this.#tabs = RECIPE_CATEGORIES.flatMap((category) => {
      const of = recipes.filter((r) => r.category === category).slice(0, PER_TAB);
      return of.length === 0 ? [] : [{ category, recipes: of }];
    }).map(({ category, recipes: of }, i) => {
      const button = new Button(assets, t(`workbench.category.${category}`), TAB_WIDTH, () => this.#showTab(i));
      button.position.set(tabsLeft + i * (TAB_WIDTH + TAB_GAP), TABS_Y);
      this.container.addChild(button);
      return { category, recipes: of, button };
    });
    const layer = semanticLayer();
    for (let i = 0; i < PER_TAB; i++) {
      const view = new SlotView(assets, '', layer, iconOf);
      view.position.set(this.#slotX(i), this.#slotY(i));
      view.on('pointerdown', () => this.#select(i));
      view.element.addEventListener('focus', () => this.#select(i));
      // Keyboard activation (Enter, Space) makes the focused recipe; pointer taps only choose it.
      view.element.addEventListener('click', (event) => {
        const recipe = this.#recipes[i];
        if (event.detail === 0 && recipe) this.#craft(recipe);
      });
      this.container.addChild(view);
      this.#views.push(view);
    }
    this.#craftButton = new Button(assets, t('workbench.craft'), CRAFT_WIDTH, () => {
      const recipe = this.#recipes[this.#selected];
      if (recipe) this.#craft(recipe);
    });
    this.#closeButton = new Button(assets, t('workbench.close'), CLOSE_WIDTH, () => this.close());
    const buttonsLeft = Math.round((PANEL_WIDTH - CRAFT_WIDTH - CLOSE_WIDTH - 6) / 2);
    this.#craftButton.position.set(buttonsLeft, BUTTONS_Y);
    this.#closeButton.position.set(buttonsLeft + CRAFT_WIDTH + 6, BUTTONS_Y);
    this.container.addChild(this.#craftButton, this.#closeButton);

    this.container.visible = false;
    this.#setButtonsVisible(false);
    stage.ui.addChild(this.container);
    this.#listeners.push(stage.onResize(() => this.#layout()));
    const tick = (ticker: Ticker): void => this.#update(ticker.deltaMS);
    stage.app.ticker.add(tick);
    this.#listeners.push(() => stage.app.ticker.remove(tick));
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  /** The recipes of the tab shown. */
  get #recipes(): readonly Recipe[] {
    return this.#tabs[this.#tab]?.recipes ?? [];
  }

  #slotX(i: number): number {
    return Math.round((PANEL_WIDTH - GRID_WIDTH) / 2) + (i % COLUMNS) * (SLOT_WIDTH + GAP);
  }

  #slotY(i: number): number {
    return GRID_Y + Math.floor(i / COLUMNS) * (SLOT_HEIGHT + GAP);
  }

  #showTab(i: number): void {
    if (i === this.#tab || !this.#tabs[i]) return;
    this.#tab = i;
    this.#selected = 0;
    this.#sounds.play('sfx.squick.1', { bus: 'ui', vary: 120, volume: 0.6 });
    this.#setButtonsVisible(true);
    this.#render();
  }

  /** Opens the workbench placed as `station` (its object identifier on the island). */
  open(station: string): void {
    this.#station = station;
    if (this.isOpen) return;
    this.container.visible = true;
    this.#setButtonsVisible(true);
    this.#layout();
    this.#footer.setColour(COLOURS.ink);
    this.#footer.setText(t('workbench.help'));
    this.#render();
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.7 });
    // Focus once the click that opened it is over: the browser moves the focus on the press that follows.
    setTimeout(() => {
      if (this.isOpen) this.#views[this.#selected]?.element.focus({ preventScroll: true });
    }, 0);
  }

  close(): void {
    if (!this.isOpen) return;
    this.container.visible = false;
    this.#setButtonsVisible(false);
    for (const view of this.#views) view.element.blur();
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
    this.#onClose();
  }

  /** What the character unlocked, as their progression says (lot 5.4); the panel follows it. */
  setUnlocked(unlocked: (unlock: RecipeUnlock) => boolean): void {
    this.#unlocked = unlocked;
    if (this.isOpen) this.#render();
  }

  #isLocked(recipe: Recipe): boolean {
    return recipe.unlock !== undefined && !this.#unlocked(recipe.unlock);
  }

  /** How to learn a locked recipe. */
  #hint(recipe: Recipe): string {
    const unlock = recipe.unlock;
    if (!unlock) return '';
    return 'skill' in unlock
      ? t('workbench.locked.skill', { skill: itemName(unlock.skill), level: String(unlock.level) })
      : t('workbench.locked.collection', { page: itemName(unlock.collection) });
  }

  /** The bag as the client knows it: counts and the button follow it. */
  show(slots: readonly Slot[]): void {
    this.#slots = slots;
    if (this.isOpen) this.#render();
  }

  /** A recipe was made (predicted): its slot hops and the footer says so. */
  crafted(recipeId: string): void {
    const recipe = this.#tabs.flatMap((tab) => tab.recipes).find((r) => r.id === recipeId);
    const output = recipe?.outputs[0];
    if (!output) return;
    this.#hop = HOP_MS;
    this.#footer.setColour(COLOURS.ink);
    this.#footer.setText(t('workbench.crafted', { item: itemName(output.item), qty: String(output.qty) }));
  }

  /** Something went wrong: said in the panel, in the colour of errors. */
  refused(message: string): void {
    this.#footer.setColour(COLOURS.error);
    this.#footer.setText(message);
  }

  #select(i: number): void {
    if (i === this.#selected || !this.#recipes[i]) return;
    this.#selected = i;
    this.#sounds.play('sfx.squick.1', { bus: 'ui', vary: 60, volume: 0.6 });
    this.#render();
  }

  #craft(recipe: Recipe): void {
    if (this.#station) this.#make(this.#station, recipe.id);
  }

  #render(): void {
    this.#tabs.forEach((tab, i) => (tab.button.selected = i === this.#tab));
    this.#recipes.forEach((recipe, i) => {
      const view = this.#views[i];
      const output = recipe.outputs[0];
      if (!view || !output) return;
      const locked = this.#isLocked(recipe);
      view.show(output, i === this.#selected, locked);
      if (locked) {
        view.setCaption(`${t('workbench.locked.name')} : ${this.#hint(recipe)}`);
        return;
      }
      const needs = recipe.inputs
        .map((input) =>
          t('workbench.need', {
            qty: String(input.qty),
            item: itemName(input.item),
            have: String(countItem(this.#slots, input.item)),
          }),
        )
        .join(', ');
      view.setCaption(t('workbench.recipe', { item: itemName(output.item), qty: String(output.qty), needs }));
    });
    const recipe = this.#recipes[this.#selected];
    const output = recipe?.outputs[0];
    if (!recipe || !output) return;
    const locked = this.#isLocked(recipe);
    // A locked recipe: how to learn it instead of its name; what it takes stays shown, to plan ahead.
    this.#name.setText(locked ? this.#hint(recipe) : `${itemName(output.item)} (${output.qty})`);
    // What it takes: each input's icon and "have/need", in the colour of errors when short.
    this.#inputs.removeChildren().forEach((child) => child.destroy());
    let x = 0;
    let missing = false;
    for (const input of recipe.inputs) {
      const have = countItem(this.#slots, input.item);
      missing ||= have < input.qty;
      const icon = this.#iconOf(input.item);
      if (icon) {
        const sprite = new Sprite(this.#assets.texture(icon));
        sprite.position.set(x, 0);
        this.#inputs.addChild(sprite);
      }
      const count = new Label(
        this.#assets,
        `${have}/${input.qty}`,
        FONTS.body,
        have < input.qty ? COLOURS.error : COLOURS.ink,
      );
      count.position.set(x + 18, 5);
      this.#inputs.addChild(count);
      x += 18 + count.textWidth + 10;
    }
    this.#craftButton.disabled = missing || locked;
  }

  #update(frameMs: number): void {
    if (this.#hop <= 0) return;
    this.#hop = Math.max(0, this.#hop - frameMs);
    const view = this.#views[this.#selected];
    if (!view) return;
    const t = 1 - this.#hop / HOP_MS;
    view.position.set(this.#slotX(this.#selected), this.#slotY(this.#selected) - Math.round(Math.sin(Math.PI * t) * 2));
  }

  #setButtonsVisible(visible: boolean): void {
    for (const button of [this.#craftButton, this.#closeButton]) button.element.hidden = !visible;
    for (const tab of this.#tabs) tab.button.element.hidden = !visible;
    // The slots of the tab shown; the others are neither drawn nor reached.
    this.#views.forEach((view, i) => {
      const shown = i < this.#recipes.length;
      view.visible = shown;
      view.element.hidden = !visible || !shown;
    });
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
    this.container.destroy({ children: true }); // the slots and buttons take their elements with them
  }
}
