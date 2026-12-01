// A chest (lot 3.6): what it holds above, the bag below (the toolbar row first), in the game's design system.
// A click on a stack sends it to the other side, onto a stack of the same item with room or the first empty
// slot (half of it with the right button or Shift); dragging it puts it on the slot it is dropped on, on
// either side (lot 3.8). The keyboard goes from slot to slot with Tab, Enter sends the focused stack across
// (half with Shift). Escape or the close button closes it. What happens is shown at once (prediction) and
// corrected by the server, which may have seen another player move first.
import { HOTBAR_SLOTS, INVENTORY_SLOTS, type Slot } from '@cozy/shared';
import { Container, type FederatedPointerEvent, Sprite } from 'pixi.js';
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
const LABEL_HEIGHT = 10;
const SECTION_GAP = 6;
const GRID_WIDTH = COLUMNS * SLOT_WIDTH + (COLUMNS - 1) * GAP;
const PANEL_WIDTH = GRID_WIDTH + 2 * PADDING;
const CLOSE_WIDTH = 60;
/** How far the pointer goes, in screen pixels, before a press on a stack becomes a drag. */
const DRAG_START = 4;
const FOOTER_LINES = 2;

const rowsOf = (slots: number): number => Math.ceil(slots / COLUMNS);

export class ChestPanel {
  readonly container = new Container();
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  readonly #move: (from: number, to: number, qty: number) => void;
  readonly #onClose: () => void;
  readonly #storage: number;
  readonly #views: SlotView[] = [];
  readonly #footer: Label;
  readonly #closeButton: Button;
  readonly #listeners: (() => void)[] = [];
  readonly #height: number;
  #bag: readonly Slot[] = [];
  #chest: readonly Slot[] | undefined;
  #chestId: string | undefined;
  readonly #assets: GameAssets;
  readonly #iconOf: (item: string) => string | undefined;
  /** The stack's icon following the pointer while dragged. */
  readonly #ghost = new Sprite();
  /** A press on a stack: a click (sent across) unless the pointer moves away with it (a drag). */
  #press: { from: number; half: boolean; x: number; y: number } | undefined;
  #dragging = false;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    sounds: Sounds,
    title: string,
    storage: number,
    iconOf: (item: string) => string | undefined,
    move: (from: number, to: number, qty: number) => void,
    onClose: () => void,
  ) {
    this.#stage = stage;
    this.#assets = assets;
    this.#iconOf = iconOf;
    this.#sounds = sounds;
    this.#move = move;
    this.#onClose = onClose;
    this.#storage = storage;
    const chestTop = PADDING + TITLE_HEIGHT;
    const bagLabelTop = chestTop + rowsOf(storage) * (SLOT_HEIGHT + GAP) + SECTION_GAP;
    const bagTop = bagLabelTop + LABEL_HEIGHT;
    const footerTop = bagTop + rowsOf(INVENTORY_SLOTS) * (SLOT_HEIGHT + GAP) + SECTION_GAP + 4;
    // Room for two lines of help or of an error above the button.
    const buttonsTop = footerTop + FOOTER_LINES * assets.font(FONTS.body).lineHeight + 2;
    this.#height = buttonsTop + 27 + PADDING;

    const frame = panel(assets, PANEL_WIDTH, this.#height);
    const heading = new Label(assets, title, FONTS.title, COLOURS.ink);
    heading.position.set(Math.round((PANEL_WIDTH - heading.textWidth) / 2), PADDING - 2);
    const bagLabel = new Label(assets, t('bag.title'), FONTS.body, COLOURS.ink);
    bagLabel.position.set(PADDING, bagLabelTop);
    this.#footer = new Label(assets, '', FONTS.body, COLOURS.ink, GRID_WIDTH, FOOTER_LINES);
    this.#footer.position.set(PADDING, footerTop);
    this.container.addChild(frame, heading, bagLabel, this.#footer);

    // Slots in move order: the bag's (0 to 31), then the chest's; laid out chest first, on top.
    const layer = semanticLayer();
    for (let i = 0; i < INVENTORY_SLOTS + storage; i++) {
      const inChest = i >= INVENTORY_SLOTS;
      const local = inChest ? i - INVENTORY_SLOTS : i;
      const caption = inChest
        ? t('chest.slot', { n: String(local + 1) })
        : local < HOTBAR_SLOTS
          ? t('bag.toolbar-slot', { n: String(local + 1) })
          : t('bag.slot', { n: String(local - HOTBAR_SLOTS + 1) });
      const view = new SlotView(assets, caption, layer, iconOf);
      const row = Math.floor(local / COLUMNS);
      view.position.set(
        PADDING + (local % COLUMNS) * (SLOT_WIDTH + GAP),
        (inChest ? chestTop : bagTop) + row * (SLOT_HEIGHT + GAP),
      );
      view.on('pointerdown', (event: FederatedPointerEvent) => {
        if (this.#slotAt(i) && this.#chest)
          this.#press = { from: i, half: event.button === 2 || event.shiftKey, x: event.clientX, y: event.clientY };
      });
      view.on('pointerover', () => this.#describe());
      view.on('pointerout', () => this.#describe());
      view.element.addEventListener('click', (event) => {
        if (event.detail === 0) this.#send(i, event.shiftKey); // keyboard: Enter or Space
      });
      view.element.addEventListener('focus', () => this.#describe());
      this.#views.push(view);
    }
    // Tab order follows the layout: the chest's slots first.
    for (const view of [...this.#views.slice(INVENTORY_SLOTS), ...this.#views.slice(0, INVENTORY_SLOTS)]) {
      layer.append(view.element);
      this.container.addChild(view);
    }
    this.#closeButton = new Button(assets, t('workbench.close'), CLOSE_WIDTH, () => this.close());
    this.#closeButton.position.set(Math.round((PANEL_WIDTH - CLOSE_WIDTH) / 2), buttonsTop);
    this.container.addChild(this.#closeButton);

    this.container.visible = false;
    this.#setElementsVisible(false);
    this.#ghost.anchor.set(0.5);
    this.#ghost.visible = false;
    stage.ui.addChild(this.container, this.#ghost);
    this.#listeners.push(stage.onResize(() => this.#layout()));
    const pointerMove = (event: PointerEvent): void => this.#pointerMove(event);
    const pointerUp = (): void => this.#pointerUp();
    stage.app.canvas.addEventListener('pointermove', pointerMove);
    window.addEventListener('pointerup', pointerUp);
    this.#listeners.push(
      () => stage.app.canvas.removeEventListener('pointermove', pointerMove),
      () => window.removeEventListener('pointerup', pointerUp),
    );
    const noMenu = (event: Event): void => {
      if (this.isOpen) event.preventDefault(); // the right button sends half
    };
    stage.app.canvas.addEventListener('contextmenu', noMenu);
    this.#listeners.push(() => stage.app.canvas.removeEventListener('contextmenu', noMenu));
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  /** The chest being looked at, while open. */
  get chest(): string | undefined {
    return this.isOpen ? this.#chestId : undefined;
  }

  /** Opens on a chest; its contents arrive from the server (`showChest`). */
  open(chest: string): void {
    this.#chestId = chest;
    this.#chest = undefined;
    if (this.isOpen) return;
    this.container.visible = true;
    this.#setElementsVisible(true);
    this.#layout();
    this.#footer.setColour(COLOURS.ink);
    this.#footer.setText(t('chest.opening'));
    this.#render();
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.7 });
    // Focus once the click that opened it is over: the browser moves the focus on the press that follows.
    setTimeout(() => {
      if (this.isOpen) this.#views[INVENTORY_SLOTS]?.element.focus({ preventScroll: true });
    }, 0);
  }

  close(): void {
    if (!this.isOpen) return;
    this.#endPress();
    this.container.visible = false;
    this.#setElementsVisible(false);
    for (const view of this.#views) view.element.blur();
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
    this.#onClose();
  }

  show(bag: readonly Slot[], chest: readonly Slot[] | undefined): void {
    this.#bag = bag;
    const first = chest !== undefined && this.#chest === undefined;
    this.#chest = chest;
    if (first) {
      this.#footer.setColour(COLOURS.ink);
      this.#footer.setText(t('chest.help'));
    }
    if (this.isOpen) this.#render();
  }

  /** Where a slot is on screen, in CSS pixels (the development sandbox drives the panel with the mouse). */
  slotCentre(i: number): { x: number; y: number } | undefined {
    const view = this.#views[i];
    if (!view) return undefined;
    const bounds = view.getBounds();
    const dpr = this.#stage.metrics.dpr;
    return { x: (bounds.x + bounds.width / 2) / dpr, y: (bounds.y + bounds.height / 2) / dpr };
  }

  /** Something went wrong: said in the panel, in the colour of errors. */
  refused(message: string): void {
    this.#footer.setColour(COLOURS.error);
    this.#footer.setText(message);
  }

  /** Sends the stack of a slot to the other side: a stack of the same item with room, or an empty slot. */
  #send(from: number, half: boolean): void {
    const stack = this.#slotAt(from);
    if (!stack || !this.#chest) return;
    const toChest = from < INVENTORY_SLOTS;
    const [start, end] = toChest ? [INVENTORY_SLOTS, INVENTORY_SLOTS + this.#storage] : [0, INVENTORY_SLOTS];
    let to = -1;
    for (let i = start; i < end && to < 0; i++) {
      const there = this.#slotAt(i);
      if (there?.item === stack.item) to = i; // merged up to the stack size; the rest stays
    }
    for (let i = start; i < end && to < 0; i++) if (!this.#slotAt(i)) to = i;
    if (to < 0) {
      this.refused(t(toChest ? 'chest.full' : 'action.refused.inventory-full'));
      this.#sounds.play('sfx.boo.1', { volume: 0.35, vary: 50 });
      return;
    }
    this.#move(from, to, half ? Math.ceil(stack.qty / 2) : stack.qty);
    this.#sounds.play('sfx.squick.2', { bus: 'ui', vary: 60 });
  }

  /** Past a few pixels, the press becomes a drag: the stack's icon follows the pointer. */
  #pointerMove(event: PointerEvent): void {
    const press = this.#press;
    if (!press) return;
    if (!this.#dragging) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_START) return;
      const icon = this.#slotAt(press.from) && this.#iconOf(this.#slotAt(press.from)?.item ?? '');
      this.#dragging = true;
      if (icon) {
        this.#ghost.texture = this.#assets.texture(icon);
        this.#ghost.scale.set(this.#stage.metrics.uiScale);
        this.#ghost.visible = true;
      }
      this.#views[press.from]?.show(this.#slotAt(press.from), true);
      this.#sounds.play('sfx.squick.1', { bus: 'ui', vary: 60 });
    }
    const dpr = this.#stage.metrics.dpr;
    this.#ghost.position.set(Math.round(event.clientX * dpr), Math.round(event.clientY * dpr));
  }

  /** A click sends the stack across; a drag puts it on the slot under the pointer (or nowhere: it stays). */
  #pointerUp(): void {
    const press = this.#press;
    const dragging = this.#dragging;
    this.#endPress();
    if (!press || !this.isOpen) return;
    const stack = this.#slotAt(press.from);
    if (!stack) return;
    if (!dragging) {
      this.#send(press.from, press.half);
      return;
    }
    const target = this.#views.findIndex((view) => view.pointed);
    if (target < 0 || target === press.from) return;
    this.#move(press.from, target, press.half ? Math.ceil(stack.qty / 2) : stack.qty);
    this.#sounds.play('sfx.squick.2', { bus: 'ui', vary: 60 });
  }

  #endPress(): void {
    const from = this.#press?.from;
    this.#press = undefined;
    this.#dragging = false;
    this.#ghost.visible = false;
    if (from !== undefined) this.#views[from]?.show(this.#slotAt(from), false);
  }

  #slotAt(i: number): Slot {
    return i < INVENTORY_SLOTS ? (this.#bag[i] ?? null) : (this.#chest?.[i - INVENTORY_SLOTS] ?? null);
  }

  #render(): void {
    this.#views.forEach((view, i) => view.show(this.#slotAt(i), false));
    this.#describe();
  }

  /** The footer: what is pointed at or focused, when nothing else is said. */
  #describe(): void {
    const pointed = this.#views.find((view) => view.hovered)?.slot ?? null;
    if (!pointed || this.#footer.colour === COLOURS.error) return;
    this.#footer.setText(`${itemName(pointed.item)}${pointed.qty > 1 ? ` (${pointed.qty})` : ''}`);
  }

  #setElementsVisible(visible: boolean): void {
    this.#closeButton.element.hidden = !visible;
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
    for (const stop of this.#listeners) stop();
    this.container.destroy({ children: true }); // the slots and the button take their elements with them
  }
}
