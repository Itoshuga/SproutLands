// The panel of the extension planner (phase 4, lot 4.3), at the bottom of the screen while the world shows
// the places where the island may grow: the chosen place's name, its cost (each item's icon and
// "have/need", in the colour of errors when short, never colour alone), the way to choose another place,
// and the button that extends. Arrows choose a place (Escape leaves); the buttons are real controls of the
// semantic layer, with a status line read aloud.
import { countItem, type Slot, type Stack } from '@cozy/shared';
import { Container, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { Button, panel, semanticLayer } from './kit.ts';
import { itemName } from './slot-view.ts';
import { COLOURS, FONTS, Label } from './text.ts';
import { TOOLBAR_HEIGHT } from './toolbar.ts';
import type { Direction } from '../world/extension-slots.ts';

const WIDTH = 300;
const PADDING = 10;
const BUTTON_HEIGHT = 27;
const SMALL = 28;
const EXTEND_WIDTH = 90;
const CLOSE_WIDTH = 70;

export interface ExtensionPanelState {
  /** The chosen place: its template's name, its rank among the places. */
  readonly name: string;
  readonly index: number;
  readonly count: number;
  readonly cost: readonly Stack[];
  /** Its share in Solins (lot 6.5), and the Solins held; none when 0. */
  readonly solins: { readonly need: number; readonly have: number };
  /** The player's slots, to say what they have of each item. */
  readonly slots: readonly Slot[];
  /** A word under the cost (a refusal, "extending…"), in the colour of errors when it is one. */
  readonly message?: { readonly text: string; readonly error: boolean };
  readonly pending: boolean;
}

export interface ExtensionPanelActions {
  choose(direction: Direction | 'previous' | 'next'): void;
  extend(): void;
  close(): void;
}

export class ExtensionPanel {
  readonly container = new Container();
  readonly #assets: GameAssets;
  readonly #stage: GameStage;
  readonly #iconOf: (item: string) => string | undefined;
  readonly #name: Label;
  readonly #where: Label;
  readonly #cost = new Container();
  readonly #message: Label;
  readonly #hint: Label;
  readonly #previous: Button;
  readonly #next: Button;
  readonly #extend: Button;
  readonly #close: Button;
  readonly #spoken: HTMLElement;
  readonly #listeners: (() => void)[] = [];
  readonly #height: number;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    iconOf: (item: string) => string | undefined,
    actions: ExtensionPanelActions,
  ) {
    this.#assets = assets;
    this.#stage = stage;
    this.#iconOf = iconOf;
    const title = new Label(assets, t('extend.title'), FONTS.title, COLOURS.ink);
    title.position.set(Math.round((WIDTH - title.textWidth) / 2), PADDING - 1);
    this.#name = new Label(assets, '', FONTS.body, COLOURS.ink, WIDTH - 2 * PADDING - 2 * SMALL - 8);
    this.#name.position.set(PADDING + SMALL + 4, PADDING + 22);
    this.#where = new Label(assets, '', FONTS.body, COLOURS.ink);
    this.#cost.position.set(PADDING, PADDING + 52);
    this.#message = new Label(assets, '', FONTS.body, COLOURS.ink, WIDTH - 2 * PADDING, 2);
    this.#message.position.set(PADDING, PADDING + 76);
    this.#hint = new Label(assets, t('extend.hint'), FONTS.body, COLOURS.ink, WIDTH - 2 * PADDING, 2);
    this.#hint.position.set(PADDING, PADDING + 98);
    const buttonsTop = PADDING + 120;
    this.#height = buttonsTop + BUTTON_HEIGHT + PADDING;
    this.#previous = new Button(assets, '<', SMALL, () => actions.choose('previous'));
    this.#previous.position.set(PADDING, PADDING + 16);
    this.#previous.element.setAttribute('aria-label', t('extend.previous'));
    this.#next = new Button(assets, '>', SMALL, () => actions.choose('next'));
    this.#next.position.set(WIDTH - PADDING - SMALL, PADDING + 16);
    this.#next.element.setAttribute('aria-label', t('extend.next'));
    this.#extend = new Button(assets, t('extend.button'), EXTEND_WIDTH, () => actions.extend());
    this.#close = new Button(assets, t('extend.close'), CLOSE_WIDTH, () => actions.close());
    const both = EXTEND_WIDTH + 8 + CLOSE_WIDTH;
    this.#extend.position.set(Math.round((WIDTH - both) / 2), buttonsTop);
    this.#close.position.set(Math.round((WIDTH - both) / 2) + EXTEND_WIDTH + 8, buttonsTop);
    this.container.addChild(
      panel(assets, WIDTH, this.#height),
      title,
      this.#name,
      this.#where,
      this.#cost,
      this.#message,
      this.#hint,
      this.#previous,
      this.#next,
      this.#extend,
      this.#close,
    );
    this.#spoken = document.createElement('p');
    this.#spoken.setAttribute('role', 'status');
    this.#spoken.setAttribute('aria-live', 'polite');
    semanticLayer().append(this.#spoken);
    stage.ui.addChild(this.container);
    this.#listeners.push(stage.onResize(() => this.#layout()));
    // Before the game hears them (capture on the window): arrows choose a place, Escape leaves.
    const keys = (event: KeyboardEvent): void => {
      const direction = ARROWS[event.code];
      if (event.code === 'Escape') actions.close();
      else if (direction) actions.choose(direction);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', keys, true);
    this.#listeners.push(() => window.removeEventListener('keydown', keys, true));
    setTimeout(() => this.#extend.focus(), 0);
  }

  show(state: ExtensionPanelState): void {
    this.#name.setText(state.name);
    this.#name.position.x = Math.round((WIDTH - this.#name.textWidth) / 2);
    this.#where.setText(t('extend.slot', { n: String(state.index + 1), count: String(state.count) }));
    this.#where.position.set(Math.round((WIDTH - this.#where.textWidth) / 2), PADDING + 34);
    // The cost: each item's icon and "have/need".
    this.#cost.removeChildren().forEach((child) => child.destroy());
    let x = 0;
    let missing = false;
    const words: string[] = [];
    for (const stack of state.cost) {
      const have = countItem(state.slots, stack.item);
      missing ||= have < stack.qty;
      const icon = this.#iconOf(stack.item);
      if (icon) {
        const sprite = new Sprite(this.#assets.texture(icon));
        sprite.position.set(x, 0);
        this.#cost.addChild(sprite);
      }
      const count = new Label(
        this.#assets,
        `${have}/${stack.qty}`,
        FONTS.body,
        have < stack.qty ? COLOURS.error : COLOURS.ink,
      );
      count.position.set(x + 18, 5);
      this.#cost.addChild(count);
      x += 18 + count.textWidth + 12;
      words.push(t('extend.cost-item', { have: String(have), need: String(stack.qty), item: itemName(stack.item) }));
    }
    if (state.solins.need > 0) {
      const { need, have } = state.solins;
      missing ||= have < need;
      const coin = new Sprite(this.#assets.texture('ui.coins/small'));
      coin.position.set(x, 0);
      this.#cost.addChild(coin);
      const count = new Label(this.#assets, `${have}/${need}`, FONTS.body, have < need ? COLOURS.error : COLOURS.ink);
      count.position.set(x + 18, 5);
      this.#cost.addChild(count);
      x += 18 + count.textWidth + 12;
      words.push(t('extend.cost-solins', { have: String(have), need: String(need) }));
    }
    this.#cost.position.x = Math.round((WIDTH - x + 12) / 2);
    this.#message.setText(state.message?.text ?? '');
    this.#message.setColour(state.message?.error ? COLOURS.error : COLOURS.ink);
    this.#extend.disabled = missing || state.pending;
    this.#previous.disabled = state.count < 2;
    this.#next.disabled = state.count < 2;
    this.#spoken.textContent = [
      `${state.name}, ${t('extend.slot', { n: String(state.index + 1), count: String(state.count) })}.`,
      `${t('extend.cost')} ${words.join(', ')}.`,
      state.message?.text ?? '',
    ].join(' ');
    this.#layout();
  }

  /** The height the panel takes at the bottom of the screen, toolbar included (device pixels). */
  get occupied(): number {
    return (TOOLBAR_HEIGHT + this.#height + 6) * this.#stage.metrics.uiScale;
  }

  #layout(): void {
    const { width, height, uiScale } = this.#stage.metrics;
    this.container.scale.set(uiScale);
    this.container.position.set(
      Math.round((width - WIDTH * uiScale) / 2),
      Math.round(height - (TOOLBAR_HEIGHT + this.#height + 6) * uiScale),
    );
  }

  destroy(): void {
    for (const stop of this.#listeners) stop();
    this.#spoken.remove();
    this.container.destroy({ children: true });
  }
}

const ARROWS: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};
