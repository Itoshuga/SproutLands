// The panel of build mode (phase 4, lot 4.4), down the left side of the screen: always outside the build
// reach around the player at the game's scales, so it never hides a tile that can be built on. It lists
// the placeable items of the bag (icon and count, keys 1 to 8, the wheel or a click choose one), says what
// the keys do now (with nothing carried, or carrying an object), and offers to extend the island (for who
// may) and to leave. Its buttons and slots are real controls of the semantic layer, with a status line read
// aloud.
import { Container } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { Button, panel, semanticLayer } from './kit.ts';
import { itemName, SLOT_HEIGHT, SLOT_WIDTH, SlotView } from './slot-view.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const PADDING = 8;
const GAP = 2;
const COLUMNS = 4;
/** Entries shown at most (keys 1 to 8). */
export const BUILD_ENTRIES = 8;
const WIDTH = 2 * PADDING + COLUMNS * SLOT_WIDTH + (COLUMNS - 1) * GAP;
const BUTTON_HEIGHT = 27;
const TEXT_WIDTH = WIDTH - 2 * PADDING;

export interface BuildEntry {
  readonly item: string;
  readonly qty: number;
}

export interface BuildPanelState {
  readonly entries: readonly BuildEntry[];
  /** The entry chosen (-1: none). */
  readonly chosen: number;
  /** None chosen on purpose, while the bag has some to place. */
  readonly noneChosen: boolean;
  /** The name of what is carried, when an object is carried. */
  readonly carrying: string | undefined;
  /** Whether the player may extend the island (the button shows). */
  readonly manage: boolean;
  /** Whether R turns what is carried or chosen (lot 4.5): the hint says so. */
  readonly turnable: boolean;
  /** The names of the keys the player chose, for the hint. */
  readonly keys: { readonly use: string; readonly take: string; readonly build: string; readonly turn: string };
}

export interface BuildPanelActions {
  choose(index: number): void;
  extend(): void;
  close(): void;
}

export class BuildPanel {
  readonly container = new Container();
  readonly #assets: GameAssets;
  readonly #stage: GameStage;
  readonly #slots: SlotView[] = [];
  readonly #frame = new Container();
  readonly #title: Label;
  readonly #name: Label;
  readonly #hint: Label;
  readonly #extend: Button;
  readonly #close: Button;
  readonly #spoken: HTMLElement;
  readonly #stopResize: () => void;
  #height = 0;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    iconOf: (item: string) => string | undefined,
    actions: BuildPanelActions,
  ) {
    this.#assets = assets;
    this.#stage = stage;
    this.#title = new Label(assets, t('build.title'), FONTS.title, COLOURS.ink);
    this.#name = new Label(assets, '', FONTS.body, COLOURS.ink, TEXT_WIDTH, 2);
    this.#hint = new Label(assets, '', FONTS.body, COLOURS.ink, TEXT_WIDTH, 6);
    this.#extend = new Button(assets, t('build.extend'), TEXT_WIDTH, () => actions.extend());
    this.#close = new Button(assets, t('build.close'), TEXT_WIDTH, () => actions.close());
    this.#close.element.setAttribute('aria-keyshortcuts', 'C Escape');
    this.container.addChild(this.#frame, this.#title, this.#name, this.#hint, this.#extend, this.#close);
    const layer = semanticLayer();
    for (let i = 0; i < BUILD_ENTRIES; i++) {
      const view = new SlotView(assets, t('build.entry', { n: String(i + 1) }), layer, iconOf);
      view.position.set(PADDING + (i % COLUMNS) * (SLOT_WIDTH + GAP), 0);
      view.on('pointertap', () => actions.choose(i));
      view.element.addEventListener('click', () => actions.choose(i));
      this.container.addChild(view);
      this.#slots.push(view);
    }
    this.#spoken = document.createElement('p');
    this.#spoken.setAttribute('role', 'status');
    this.#spoken.setAttribute('aria-live', 'polite');
    layer.append(this.#spoken);
    stage.ui.addChild(this.container);
    this.#stopResize = stage.onResize(() => this.#layout());
  }

  show(state: BuildPanelState): void {
    let y = PADDING - 1;
    this.#title.position.set(Math.round((WIDTH - this.#title.textWidth) / 2), y);
    y += 18;
    // The placeable items of the bag, four a row (keys 1 to 8 on two rows).
    const rows = Math.max(1, Math.ceil(state.entries.length / COLUMNS));
    this.#slots.forEach((view, i) => {
      const entry = state.entries[i];
      view.visible = entry !== undefined;
      view.element.hidden = entry === undefined;
      view.show(entry ? { item: entry.item, qty: entry.qty } : null, i === state.chosen && !state.carrying);
      view.y = y + Math.floor(i / COLUMNS) * (SLOT_HEIGHT + GAP) - (i === state.chosen && !state.carrying ? 1 : 0);
    });
    y += state.entries.length > 0 ? rows * (SLOT_HEIGHT + GAP) + 4 : 0;
    // What the keys do now.
    const chosen = state.entries[state.chosen];
    const name = state.carrying
      ? t('build.carrying', { name: state.carrying })
      : chosen
        ? itemName(chosen.item)
        : t(state.noneChosen ? 'build.none-chosen' : 'build.empty');
    this.#name.setText(name);
    this.#name.position.set(PADDING, y);
    y += this.#name.textHeight + 6;
    const keys = t(state.carrying ? 'build.hint.carrying' : 'build.hint', state.keys);
    const hint = state.turnable ? [keys, t('build.hint.turn', state.keys)].join('\n') : keys;
    this.#hint.setText(hint);
    this.#hint.position.set(PADDING, y);
    y += this.#hint.textHeight + 8;
    this.#extend.visible = state.manage;
    this.#extend.element.hidden = !state.manage;
    if (state.manage) {
      this.#extend.position.set(PADDING, y);
      y += BUTTON_HEIGHT + 4;
    }
    this.#close.position.set(PADDING, y);
    y += BUTTON_HEIGHT + PADDING;
    if (y !== this.#height) {
      this.#height = y;
      this.#frame.removeChildren().forEach((child) => child.destroy());
      this.#frame.addChild(panel(this.#assets, WIDTH, y));
    }
    this.#spoken.textContent = `${t('build.title')}. ${name}. ${hint}`;
    this.#layout();
  }

  #layout(): void {
    const { height, uiScale } = this.#stage.metrics;
    this.container.scale.set(uiScale);
    this.container.position.set(8 * uiScale, Math.round((height - this.#height * uiScale) / 2));
  }

  destroy(): void {
    this.#stopResize();
    this.#spoken.remove();
    for (const view of this.#slots) view.destroy();
    this.container.destroy({ children: true });
  }
}
