// The title screen (lot 3.8): the game's name over the island and the ocean, then "Jouer", the settings
// and the credits (Cup Nooble is credited as both licences ask, register §1.4). Its first press is also the
// gesture browsers wait for before playing sound: the ambience starts with it.
import { Container } from 'pixi.js';
import { t } from '../i18n/index.ts';
import { motionReduced } from '../settings.ts';
import { Button, panel, semanticLayer } from '../ui/kit.ts';
import { MenuPanel } from '../ui/menu-panel.ts';
import { COLOURS, FONTS, Label } from '../ui/text.ts';
import { type Game, hideMenu, openSettings, show } from './screen.ts';

const LOGO_SCALE = 3;
const BUTTON_WIDTH = 120;
const PADDING = 10;
const GAP = 4;
const BUTTON_HEIGHT = 27;
/** A slow rise and fall of the name, one pixel either way (still when effects are reduced). */
const BOB_MS = 3200;

/** The game's name, outlined in ink, with a drop shadow: readable over water, sand and grass alike. */
function logo(game: Game): Container {
  const name = t('game.name');
  const logo = new Container();
  const layer = (dx: number, dy: number, colour: number): void => {
    const label = new Label(game.assets, name, FONTS.title, colour);
    label.position.set(dx + 1, dy + 1);
    logo.addChild(label);
  };
  layer(1, 2, COLOURS.ink); // shadow
  for (const [dx, dy] of [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const)
    layer(dx, dy, COLOURS.ink);
  layer(0, 0, COLOURS.light);
  return logo;
}

export class TitleScreen {
  readonly #game: Game;
  readonly #root = new Container();
  readonly #logo: Container;
  readonly #tagline: Label;
  readonly #taglineShadow: Label;
  readonly #build: Label;
  readonly #panel: Container;
  readonly #buttons: Button[];
  readonly #heading: HTMLElement;
  readonly #stopLayout: () => void;
  #elapsed = 0;
  /** Where the camera stood (the centre of the land): it goes back there with the title. */
  readonly #cameraX: number;
  readonly #tick = (ticker: { deltaMS: number }): void => {
    this.#elapsed += ticker.deltaMS;
    const lift = motionReduced() ? 0 : Math.round(Math.sin((this.#elapsed / BOB_MS) * 2 * Math.PI));
    this.#logo.pivot.y = lift;
  };

  constructor(game: Game, onPlay: () => void) {
    this.#game = game;
    this.#cameraX = game.world.camera.x;
    this.#logo = logo(game);
    this.#taglineShadow = new Label(game.assets, t('title.tagline'), FONTS.body, COLOURS.ink);
    this.#tagline = new Label(game.assets, t('title.tagline'), FONTS.body, COLOURS.light);
    this.#build = new Label(game.assets, t('title.build'), FONTS.body, COLOURS.light);
    const actions: [string, () => void][] = [
      [t('title.play'), onPlay],
      [t('settings.button'), () => this.#settings()],
      [t('title.credits'), () => this.#credits()],
    ];
    this.#buttons = actions.map(([label, action]) => new Button(game.assets, label, BUTTON_WIDTH, action));
    const height = 2 * PADDING + actions.length * BUTTON_HEIGHT + (actions.length - 1) * GAP;
    this.#panel = new Container();
    this.#panel.addChild(panel(game.assets, BUTTON_WIDTH + 2 * PADDING, height));
    this.#buttons.forEach((button, i) => {
      button.position.set(PADDING, PADDING + i * (BUTTON_HEIGHT + GAP));
      this.#panel.addChild(button);
    });
    this.#root.addChild(this.#logo, this.#taglineShadow, this.#tagline, this.#panel, this.#build);
    game.stage.ui.addChild(this.#root);
    // The name, for assistive technologies, before the buttons.
    this.#heading = document.createElement('h1');
    this.#heading.textContent = t('game.name');
    semanticLayer().prepend(this.#heading);
    this.#stopLayout = game.stage.onResize(() => this.#layout());
    game.stage.app.ticker.add(this.#tick);
    this.#focus();
  }

  #focus(): void {
    setTimeout(() => this.#buttons[0]?.focus(), 0);
  }

  #layout(): void {
    const { width, height, uiScale, worldWidth } = this.#game.stage.metrics;
    // The island to the right, the name and the buttons on the ocean to the left (a composed screen rather
    // than a menu over the land). The camera is put back when the title goes.
    this.#game.world.camera.x = this.#cameraX - Math.round(worldWidth * 0.2);
    const column = Math.round(width * 0.28);
    const logoScale = uiScale * LOGO_SCALE;
    const bounds = this.#logo.getLocalBounds();
    this.#logo.scale.set(logoScale);
    const top = Math.round(height * 0.2);
    this.#logo.position.set(Math.round(column - (bounds.width * logoScale) / 2), top);
    const below = top + bounds.height * logoScale + 10 * uiScale;
    for (const [label, offset] of [
      [this.#taglineShadow, 1],
      [this.#tagline, 0],
    ] as const) {
      label.scale.set(uiScale);
      label.position.set(
        Math.round(column - (label.textWidth * uiScale) / 2) + offset * uiScale,
        Math.round(below) + offset * uiScale,
      );
    }
    this.#panel.scale.set(uiScale);
    const panelWidth = (BUTTON_WIDTH + 2 * PADDING) * uiScale;
    this.#panel.position.set(Math.round(column - panelWidth / 2), Math.round(below + 24 * uiScale));
    this.#build.scale.set(uiScale);
    this.#build.position.set(8 * uiScale, height - (this.#build.textHeight + 8) * uiScale);
  }

  /** Hides the title while a screen opened from it is shown, then brings it back. */
  #away(open: (back: () => void) => void): void {
    this.#root.visible = false;
    this.#game.world.camera.x = this.#cameraX;
    for (const button of this.#buttons) button.element.hidden = true;
    open(() => {
      hideMenu();
      this.#root.visible = true;
      this.#layout();
      for (const button of this.#buttons) button.element.hidden = false;
      this.#focus();
    });
  }

  #settings(): void {
    this.#away((back) => openSettings(this.#game, back));
  }

  #credits(): void {
    this.#away((back) =>
      show(
        new MenuPanel(this.#game.assets, this.#game.stage, {
          title: t('credits.title'),
          body: t('credits.body'),
          buttons: [{ label: t('credits.back'), action: back }],
        }),
      ),
    );
  }

  destroy(): void {
    this.#game.world.camera.x = this.#cameraX;
    this.#game.stage.app.ticker.remove(this.#tick);
    this.#stopLayout();
    this.#heading.remove();
    this.#root.destroy({ children: true });
  }
}

/** Shows the title screen; "Jouer" takes it away and goes on. */
export function showTitle(game: Game, onPlay: () => void): void {
  const title: TitleScreen = new TitleScreen(game, () => {
    title.destroy();
    onPlay();
  });
}
