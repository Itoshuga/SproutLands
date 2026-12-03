// The Solins of the HUD (lot 6.3): the character's balance under the clock, with the pack's small coin. A
// sale sends a few coins flying from where it happened to the counter, each landing with a soft tick, and the
// number counts up as they land; with reduced effects the number simply changes. Read aloud politely.
import { Container, Sprite, type Ticker } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import { t } from '../i18n/index.ts';
import { motionReduced } from '../settings.ts';
import type { GameStage } from '../stage.ts';
import { panel, semanticLayer } from './kit.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const WIDTH = 92;
const HEIGHT = 20;
const MARGIN = 8;
/** Below the clock (24 high) with a small gap. */
const TOP = MARGIN + 24 + 3;
const COINS_MAX = 8;
const FLIGHT_MS = 520;
const STAGGER_MS = 70;

interface Flight {
  readonly sprite: Sprite;
  readonly from: { x: number; y: number };
  readonly lift: number;
  age: number;
  readonly delay: number;
  readonly worth: number;
}

export class SolinsHud {
  readonly container = new Container();
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  readonly #assets: GameAssets;
  readonly #label: Label;
  readonly #coin: Sprite;
  readonly #spoken: HTMLElement;
  readonly #unsubscribe: () => void;
  readonly #flights: Flight[] = [];
  readonly #tick = (ticker: Ticker): void => this.#update(ticker.deltaMS);
  /** The balance the server gave, and the one shown (behind it while coins are in flight). */
  #balance: number | undefined;
  #shown = 0;
  #bump = 0;

  constructor(assets: GameAssets, stage: GameStage, sounds: Sounds) {
    this.#assets = assets;
    this.#stage = stage;
    this.#sounds = sounds;
    this.#coin = new Sprite(assets.texture('ui.coins/small'));
    this.#coin.anchor.set(0.5);
    this.#coin.position.set(12, HEIGHT / 2);
    this.#label = new Label(assets, '', FONTS.body, COLOURS.ink);
    this.container.addChild(panel(assets, WIDTH, HEIGHT), this.#coin, this.#label);
    this.#spoken = document.createElement('p');
    this.#spoken.setAttribute('aria-live', 'polite');
    semanticLayer().append(this.#spoken);
    stage.ui.addChild(this.container);
    stage.app.ticker.add(this.#tick);
    this.#unsubscribe = stage.onResize(() => this.#layout());
    this.#render();
  }

  /** The balance the server holds. The first one is shown as it is; later ones wait for the coins. */
  show(balance: number): void {
    const first = this.#balance === undefined;
    this.#balance = balance;
    if (first || this.#flights.length === 0 || motionReduced()) this.#setShown(balance);
  }

  /** A sale of `earned` Solins: coins fly from a point of the screen (in screen pixels) to the counter. */
  celebrate(earned: number, from: { x: number; y: number }): void {
    if (earned <= 0) return;
    this.#sounds.play('sfx.bing.2', { bus: 'ui', volume: 0.6, vary: 60 });
    if (motionReduced()) {
      if (this.#balance !== undefined) this.#setShown(this.#balance);
      return;
    }
    const count = Math.min(COINS_MAX, Math.max(1, Math.ceil(Math.sqrt(earned))));
    for (let i = 0; i < count; i++) {
      const sprite = new Sprite(this.#assets.texture('ui.coins/small'));
      sprite.anchor.set(0.5);
      sprite.scale.set(this.#stage.metrics.uiScale);
      sprite.visible = false;
      this.#stage.ui.addChild(sprite);
      // Spread a little around the start, each rising a different height before it heads home.
      const spread = (i - (count - 1) / 2) * 6 * this.#stage.metrics.uiScale;
      this.#flights.push({
        sprite,
        from: { x: from.x + spread, y: from.y },
        lift: (18 + (i % 3) * 8) * this.#stage.metrics.uiScale,
        age: 0,
        delay: i * STAGGER_MS,
        // The value lands with the coins; the last one carries what is left.
        worth: i === count - 1 ? earned - Math.floor(earned / count) * (count - 1) : Math.floor(earned / count),
      });
    }
  }

  set visible(visible: boolean) {
    this.container.visible = visible;
  }

  #update(ms: number): void {
    if (this.#bump > 0) {
      this.#bump = Math.max(0, this.#bump - ms / 180);
      this.#coin.scale.set(1 + 0.35 * this.#bump);
    }
    if (this.#flights.length === 0) return;
    const { uiScale } = this.#stage.metrics;
    const target = {
      x: this.container.x + 12 * uiScale,
      y: this.container.y + (HEIGHT / 2) * uiScale,
    };
    for (const flight of [...this.#flights]) {
      flight.age += ms;
      const k = (flight.age - flight.delay) / FLIGHT_MS;
      if (k < 0) continue;
      if (k >= 1) {
        flight.sprite.destroy();
        this.#flights.splice(this.#flights.indexOf(flight), 1);
        this.#setShown(
          this.#flights.length === 0 && this.#balance !== undefined ? this.#balance : this.#shown + flight.worth,
        );
        this.#bump = 1;
        this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.25, vary: 300 + 40 * this.#flights.length });
        continue;
      }
      // Ease in towards the counter, along an arc that first rises.
      const e = k * k * (3 - 2 * k);
      flight.sprite.visible = true;
      flight.sprite.position.set(
        Math.round(flight.from.x + (target.x - flight.from.x) * e),
        Math.round(flight.from.y + (target.y - flight.from.y) * e - flight.lift * Math.sin(Math.PI * k)),
      );
    }
  }

  #setShown(value: number): void {
    this.#shown = value;
    this.#render();
  }

  #render(): void {
    const text = String(this.#shown);
    this.#label.setText(text);
    this.#label.position.set(WIDTH - 8 - this.#label.textWidth, Math.round((HEIGHT - this.#label.textHeight) / 2));
    this.#spoken.textContent = t('solins.balance', { n: text });
  }

  #layout(): void {
    const { uiScale } = this.#stage.metrics;
    this.container.scale.set(uiScale);
    this.container.position.set(MARGIN * uiScale, TOP * uiScale);
  }

  destroy(): void {
    this.#unsubscribe();
    this.#stage.app.ticker.remove(this.#tick);
    for (const flight of this.#flights) flight.sprite.destroy();
    this.#spoken.remove();
    this.container.destroy({ children: true });
  }
}
