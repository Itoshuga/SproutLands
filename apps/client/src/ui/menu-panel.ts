// A centred menu panel: title, text, an optional field, a message line and buttons. Laid out in interface
// source pixels, then scaled by the integer interface scale, so it stays pixel-perfect at every size.
import { Container } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { GameStage, StageMetrics } from '../stage.ts';
import { Button, panel, TextField } from './kit.ts';
import { COLOURS, FONTS, Label } from './text.ts';

export interface MenuSpec {
  readonly title: string;
  readonly body: string;
  readonly field?: { readonly type: 'email' | 'text'; readonly label: string };
  readonly buttons: readonly { readonly label: string; readonly action: () => void }[];
}

const WIDTH = 180;
const PADDING = 12;
const GAP = 8;
const FIELD_HEIGHT = 16;

export class MenuPanel {
  readonly root = new Container();
  readonly field: TextField | undefined;
  readonly buttons: Button[];
  readonly #message: Label;
  readonly #unsubscribe: () => void;
  #fieldRect = { x: 0, y: 0 };

  constructor(assets: GameAssets, stage: GameStage, spec: MenuSpec) {
    const inner = WIDTH - 2 * PADDING;
    const title = new Label(assets, spec.title, FONTS.title, COLOURS.ink, inner);
    const body = new Label(assets, spec.body, FONTS.body, COLOURS.ink, inner);
    this.#message = new Label(assets, '', FONTS.body, COLOURS.error, inner);
    this.buttons = spec.buttons.map((b) => new Button(assets, b.label, inner, b.action));
    this.field = spec.field
      ? new TextField(spec.field.type, spec.field.label, () => spec.buttons[0]?.action())
      : undefined;

    let y = PADDING;
    title.position.set(PADDING + Math.floor((inner - title.textWidth) / 2), y);
    y += title.textHeight + GAP;
    body.position.set(PADDING, y);
    y += body.textHeight + GAP;
    if (this.field) {
      this.#fieldRect = { x: PADDING, y };
      y += FIELD_HEIGHT + GAP;
    }
    this.#message.position.set(PADDING, y);
    y += 14; // room for one or two lines of message
    for (const button of this.buttons) {
      button.position.set(PADDING, y);
      y += 27 + 4;
    }
    const background = panel(assets, WIDTH, y - 4 + PADDING);
    this.root.addChild(background, title, body, this.#message, ...this.buttons);
    stage.ui.addChild(this.root);
    this.#unsubscribe = stage.onResize((m) => this.#layout(m));
  }

  setMessage(text: string): void {
    this.#message.setText(text);
  }

  #layout(m: StageMetrics): void {
    this.root.scale.set(m.uiScale);
    const width = WIDTH * m.uiScale;
    const height = this.root.height;
    this.root.position.set(Math.floor((m.width - width) / 2), Math.floor((m.height - height) / 2));
    this.field?.place(
      this.root.x + this.#fieldRect.x * m.uiScale,
      this.root.y + this.#fieldRect.y * m.uiScale,
      (WIDTH - 2 * PADDING) * m.uiScale,
      FIELD_HEIGHT * m.uiScale,
      m.dpr,
    );
  }

  destroy(): void {
    this.#unsubscribe();
    this.field?.destroy();
    this.buttons.forEach((b) => b.destroy());
    this.root.destroy({ children: true });
  }
}
