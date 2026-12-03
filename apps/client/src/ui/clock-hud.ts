// The clock of the HUD (lot 5.7): the day and the hour of the common clock, in a small panel at the top left,
// rewritten only when the minute shown changes. Read aloud as a live region of the semantic layer, politely
// and at most once per game hour, so that it never chatters.
import type { GameTime } from '@cozy/shared';
import { Container } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { panel, semanticLayer } from './kit.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const WIDTH = 92;
const HEIGHT = 24;
const MARGIN = 8;
/** Minutes shown by steps of ten: the clock moves calmly. */
const STEP = 10;

export class ClockHud {
  readonly container = new Container();
  readonly #stage: GameStage;
  readonly #label: Label;
  readonly #spoken: HTMLElement;
  readonly #unsubscribe: () => void;
  #shown = '';
  #hour = -1;

  constructor(assets: GameAssets, stage: GameStage) {
    this.#stage = stage;
    this.#label = new Label(assets, '', FONTS.body, COLOURS.ink);
    this.container.addChild(panel(assets, WIDTH, HEIGHT), this.#label);
    this.#spoken = document.createElement('p');
    this.#spoken.setAttribute('aria-live', 'polite');
    semanticLayer().append(this.#spoken);
    stage.ui.addChild(this.container);
    this.#unsubscribe = stage.onResize(() => this.#layout());
  }

  show(time: GameTime): void {
    const minute = Math.floor(time.minute / STEP) * STEP;
    const text = t('clock.time', {
      day: String(time.day % 1000),
      time: `${String(time.hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    });
    if (text === this.#shown) return;
    this.#shown = text;
    this.#label.setText(text);
    this.#label.position.set(
      Math.round((WIDTH - this.#label.textWidth) / 2),
      Math.round((HEIGHT - this.#label.textHeight) / 2),
    );
    if (time.hour !== this.#hour) {
      this.#hour = time.hour;
      this.#spoken.textContent = text;
    }
  }

  set visible(visible: boolean) {
    this.container.visible = visible;
  }

  #layout(): void {
    const { uiScale } = this.#stage.metrics;
    this.container.scale.set(uiScale);
    this.container.position.set(MARGIN * uiScale, MARGIN * uiScale);
  }

  destroy(): void {
    this.#unsubscribe();
    this.#spoken.remove();
    this.container.destroy({ children: true });
  }
}
