// A centred menu panel: title, text, optional fields, a message line and buttons. Laid out in interface
// source pixels, then scaled by the integer interface scale, so it stays pixel-perfect at every size.
import { Container, type NineSliceSprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { GameStage, StageMetrics } from '../stage.ts';
import { Button, panel, semanticLayer, TextField } from './kit.ts';
import { COLOURS, FONTS, Label } from './text.ts';

export interface MenuSpec {
  readonly title: string;
  readonly body: string;
  readonly fields?: readonly { readonly type: 'email' | 'text'; readonly label: string; readonly maxLength?: number }[];
  readonly buttons: readonly MenuButton[];
}

export interface MenuButton {
  readonly label: string;
  readonly action: () => void;
  /** A toggle (lot 4.7): pressed while on, said by `aria-pressed`. */
  readonly selected?: boolean;
  /** Shown, but not pressable (the reason is in the panel's text). */
  readonly disabled?: boolean;
}

const WIDTH = 180;
const PADDING = 12;
const GAP = 8;
const FIELD_HEIGHT = 16;
const BUTTON_HEIGHT = 27;

export class MenuPanel {
  readonly root = new Container();
  /** Native fields, top to bottom; Enter in the last one presses the first button. */
  readonly fields: TextField[];
  readonly buttons: Button[];
  readonly #message: Label;
  readonly #text: HTMLElement;
  readonly #spoken: HTMLElement;
  readonly #background: NineSliceSprite;
  readonly #unsubscribe: () => void;
  readonly #fieldTops: number[] = [];
  readonly #contentTop: number;
  #height = 0;
  #metrics: StageMetrics | undefined;

  constructor(assets: GameAssets, stage: GameStage, spec: MenuSpec) {
    // What the canvas shows, readable by assistive technologies too: a heading, the text, and the message
    // line announced as it changes. Placed before the fields and buttons, in reading order.
    this.#text = document.createElement('section');
    const heading = document.createElement('h2');
    heading.textContent = spec.title;
    const paragraph = document.createElement('p');
    paragraph.textContent = spec.body;
    this.#spoken = document.createElement('p');
    this.#spoken.setAttribute('role', 'status');
    this.#spoken.setAttribute('aria-live', 'polite');
    this.#text.append(heading, paragraph, this.#spoken);
    semanticLayer().append(this.#text);
    const inner = WIDTH - 2 * PADDING;
    const title = new Label(assets, spec.title, FONTS.title, COLOURS.ink, inner);
    const body = new Label(assets, spec.body, FONTS.body, COLOURS.ink, inner);
    this.#message = new Label(assets, '', FONTS.body, COLOURS.error, inner);
    this.buttons = spec.buttons.map((b) => {
      const button = new Button(assets, b.label, inner, b.action);
      if (b.selected !== undefined) button.selected = b.selected;
      if (b.disabled) button.disabled = true;
      return button;
    });
    this.fields = (spec.fields ?? []).map((f, i, all) => {
      const field = new TextField(f.type, f.label, () =>
        i === all.length - 1 ? spec.buttons[0]?.action() : this.fields[i + 1]?.element.focus(),
      );
      if (f.maxLength) field.element.maxLength = f.maxLength;
      return field;
    });

    let y = PADDING;
    title.position.set(PADDING + Math.floor((inner - title.textWidth) / 2), y);
    y += title.textHeight + GAP;
    body.position.set(PADDING, y);
    y += body.textHeight + GAP;
    for (let i = 0; i < this.fields.length; i++) {
      this.#fieldTops.push(y);
      y += FIELD_HEIGHT + GAP;
    }
    this.#contentTop = y;
    this.#background = panel(assets, WIDTH, 1);
    this.root.addChild(this.#background, title, body, this.#message, ...this.buttons);
    this.#arrange();
    stage.ui.addChild(this.root);
    this.#unsubscribe = stage.onResize((m) => this.#layout(m));
  }

  /** Shows a message above the buttons (empty hides it); the panel grows to hold every line. */
  setMessage(text: string): void {
    this.#message.setText(text);
    this.#spoken.textContent = text;
    this.#arrange();
    if (this.#metrics) this.#layout(this.#metrics);
  }

  #arrange(): void {
    let y = this.#contentTop;
    const hasMessage = this.#message.textWidth > 0;
    this.#message.visible = hasMessage;
    if (hasMessage) {
      this.#message.position.set(PADDING, y);
      y += this.#message.textHeight + GAP;
    }
    for (const button of this.buttons) {
      button.position.set(PADDING, y);
      y += BUTTON_HEIGHT + 4;
    }
    this.#height = y - 4 + PADDING;
    this.#background.height = this.#height;
  }

  #layout(m: StageMetrics): void {
    this.#metrics = m;
    this.root.scale.set(m.uiScale);
    const width = WIDTH * m.uiScale;
    const height = this.#height * m.uiScale;
    this.root.position.set(Math.floor((m.width - width) / 2), Math.floor((m.height - height) / 2));
    this.fields.forEach((field, i) =>
      field.place(
        this.root.x + PADDING * m.uiScale,
        this.root.y + (this.#fieldTops[i] ?? 0) * m.uiScale,
        (WIDTH - 2 * PADDING) * m.uiScale,
        FIELD_HEIGHT * m.uiScale,
        m.dpr,
      ),
    );
  }

  destroy(): void {
    this.#text.remove();
    this.#unsubscribe();
    this.fields.forEach((f) => f.destroy());
    this.buttons.forEach((b) => b.destroy());
    this.root.destroy({ children: true });
  }
}
