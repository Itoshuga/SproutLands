// Interface components drawn in the canvas (ADR 0008). Each interactive component has a real DOM
// control in the semantic layer: the browser then handles keyboard focus, activation and screen readers
// natively, and the canvas mirrors that control's state.
import { Container, Graphics, NineSliceSprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { COLOURS, FONTS, Label } from './text.ts';

/** Nine-slice insets of the UI pack elements, in source pixels (measured on the sprites). */
const PANEL_INSETS = { leftWidth: 8, topWidth: 8, rightWidth: 8, bottomWidth: 8 };
const BUTTON_INSETS = {
  normal: { leftWidth: 6, topWidth: 6, rightWidth: 6, bottomWidth: 9 },
  pressed: { leftWidth: 6, topWidth: 6, rightWidth: 6, bottomWidth: 7 },
};
const BUTTON_HEIGHT = 27;
const PRESS_DEPTH = 2; // the pressed sprite is 2 px shorter with the same bottom edge

export function panel(assets: GameAssets, width: number, height: number): NineSliceSprite {
  return new NineSliceSprite({ texture: assets.texture('ui.panel/blank'), ...PANEL_INSETS, width, height });
}

/** The DOM layer of real controls mirrored by the canvas (ADR 0008). */
export const semanticLayer = (): HTMLElement => {
  const layer = document.getElementById('a11y');
  if (!layer) throw new Error('index.html lacks the #a11y semantic layer');
  return layer;
};

/** The sound of a button pressed (lot 3.8), set once by the game: the interface makes no sound before. */
let pressSound: (() => void) | undefined;
export function setButtonSound(sound: () => void): void {
  pressSound = sound;
}

export class Button extends Container {
  readonly element: HTMLButtonElement;
  readonly #face: NineSliceSprite;
  readonly #pressedFace: NineSliceSprite;
  readonly #label: Label;
  readonly #focusRing = new Graphics();
  #hover = false;
  #down = false;
  #focused = false;
  #disabled = false;
  #selected = false;

  readonly buttonWidth: number;
  readonly #action: () => void;

  constructor(assets: GameAssets, text: string, buttonWidth: number, action: () => void) {
    super();
    this.buttonWidth = buttonWidth;
    this.#action = action;
    this.#face = new NineSliceSprite({
      texture: assets.texture('ui.button/normal'),
      ...BUTTON_INSETS.normal,
      width: buttonWidth,
      height: BUTTON_HEIGHT,
    });
    this.#pressedFace = new NineSliceSprite({
      texture: assets.texture('ui.button/pressed'),
      ...BUTTON_INSETS.pressed,
      width: buttonWidth,
      height: BUTTON_HEIGHT - PRESS_DEPTH,
    });
    this.#pressedFace.y = PRESS_DEPTH;
    this.#label = new Label(assets, text, FONTS.body, COLOURS.ink, buttonWidth - 12);
    this.#focusRing
      .rect(-2, -2, buttonWidth + 4, BUTTON_HEIGHT + 4)
      .stroke({ width: 1, color: COLOURS.ink, alignment: 1 });
    this.addChild(this.#face, this.#pressedFace, this.#label, this.#focusRing);

    this.eventMode = 'static';
    this.cursor = 'pointer';
    this.on('pointerover', () => this.#set({ hover: true }));
    this.on('pointerout', () => this.#set({ hover: false, down: false }));
    this.on('pointerdown', () => this.#set({ down: true }));
    this.on('pointerup', () => this.#set({ down: false }));
    this.on('pointerupoutside', () => this.#set({ down: false }));
    this.on('pointertap', () => {
      this.element.focus({ preventScroll: true });
      this.#activate();
    });

    this.element = document.createElement('button');
    this.element.type = 'button';
    this.element.textContent = text;
    this.element.addEventListener('click', (event) => {
      if (event.detail === 0) this.#activate(); // keyboard activation; pointer taps come from the canvas
    });
    this.element.addEventListener('focus', () => this.#set({ focused: true }));
    this.element.addEventListener('blur', () => this.#set({ focused: false, down: false }));
    this.element.addEventListener('keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter') this.#set({ down: true });
    });
    this.element.addEventListener('keyup', () => this.#set({ down: false }));
    semanticLayer().append(this.element);
    this.#render();
  }

  set disabled(value: boolean) {
    this.element.disabled = value;
    this.#set({ disabled: value });
  }

  /** A toggle that stays pressed while chosen (a tab, lot 4.5); said by `aria-pressed`. */
  set selected(value: boolean) {
    this.element.setAttribute('aria-pressed', String(value));
    this.#set({ selected: value });
  }

  setText(text: string): void {
    this.element.textContent = text;
    this.#label.setText(text);
    this.#render();
  }

  focus(): void {
    this.element.focus({ preventScroll: true });
  }

  #activate(): void {
    if (this.#disabled) return;
    pressSound?.();
    this.#action();
  }

  #set(
    state: Partial<{ hover: boolean; down: boolean; focused: boolean; disabled: boolean; selected: boolean }>,
  ): void {
    this.#selected = state.selected ?? this.#selected;
    this.#hover = state.hover ?? this.#hover;
    this.#down = state.down ?? this.#down;
    this.#focused = state.focused ?? this.#focused;
    this.#disabled = state.disabled ?? this.#disabled;
    this.#render();
  }

  #render(): void {
    const pressed = (this.#down || this.#selected) && !this.#disabled;
    this.#face.visible = !pressed;
    this.#pressedFace.visible = pressed;
    // Hover lightens the face; disabled fades the whole button (never colour alone: also no pointer).
    const tint = this.#hover && !this.#disabled ? 0xfff8ee : 0xffffff;
    this.#face.tint = tint;
    this.#pressedFace.tint = tint;
    this.alpha = this.#disabled ? 0.5 : 1;
    this.cursor = this.#disabled ? 'default' : 'pointer';
    this.#focusRing.visible = this.#focused;
    const labelTop = Math.floor((BUTTON_HEIGHT - 3 - this.#label.textHeight) / 2);
    this.#label.position.set(
      Math.floor((this.buttonWidth - this.#label.textWidth) / 2),
      labelTop + (pressed ? PRESS_DEPTH : 0),
    );
  }

  override destroy(): void {
    this.element.remove();
    super.destroy({ children: true });
  }
}

/** Native text field over the canvas (ADR 0008): real typing, IME, autofill and accessibility. */
export class TextField {
  readonly element: HTMLInputElement;

  constructor(type: 'email' | 'text', label: string, onSubmit: () => void) {
    this.element = document.createElement('input');
    Object.assign(this.element, {
      type,
      className: 'field',
      autocomplete: type === 'email' ? 'email' : 'off',
      spellcheck: false,
    });
    this.element.setAttribute('aria-label', label);
    this.element.placeholder = label;
    this.element.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') onSubmit();
    });
    document.body.append(this.element);
  }

  get value(): string {
    return this.element.value.trim();
  }

  /** Places the field over a canvas rectangle given in device pixels. */
  place(x: number, y: number, width: number, height: number, dpr: number): void {
    Object.assign(this.element.style, {
      left: `${x / dpr}px`,
      top: `${y / dpr}px`,
      width: `${width / dpr}px`,
      height: `${height / dpr}px`,
      fontSize: `${Math.round((height / dpr) * 0.5)}px`,
    });
  }

  destroy(): void {
    this.element.remove();
  }
}
