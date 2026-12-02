// First steps on the island (lot 2.5): which keys move the character, under the island, with the letters
// of the player's own keyboard layout when the browser can tell them (ZQSD on AZERTY, WASD on QWERTY), and
// the keys they chose to run, use and open the bag (lot 4.5: these were written in, whatever the bindings).
// It fades out once the player has walked a little, and never comes back during the visit.
import type { GameAssets } from '../assets.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { COLOURS, FONTS, Label } from './text.ts';
import { type Bindings, effectiveBindings } from '../input/keyboard.ts';
import { keyName, loadKeyboardLayout } from '../input/key-names.ts';
import { useSettings } from '../settings.ts';
import { TOOLBAR_HEIGHT } from './toolbar.ts';

/** Walking time after which the player obviously knows the keys (ms), then the fade duration. */
const LEARNT_MS = 1500;
const FADE_MS = 600;

export class ControlsHint {
  readonly #stage: GameStage;
  readonly #label: Label;
  readonly #shadow: Label;
  readonly #unsubscribe: () => void;
  #walked = 0;
  #fading = 0;
  #done = false;

  constructor(assets: GameAssets, stage: GameStage) {
    this.#stage = stage;
    const text = ControlsHint.#text();
    this.#shadow = new Label(assets, text, FONTS.body, COLOURS.ink);
    this.#label = new Label(assets, text, FONTS.body, COLOURS.light);
    stage.ui.addChild(this.#shadow, this.#label);
    this.#unsubscribe = stage.onResize(() => this.#layout());
    // The letters actually printed on the player's keys, once the layout is known; the keys they chose.
    void loadKeyboardLayout().then(() => {
      if (this.#done) return;
      const updated = ControlsHint.#text();
      this.#label.setText(updated);
      this.#shadow.setText(updated);
      this.#layout();
    });
  }

  /** The first key of each direction, in the order up, left, down, right ("ZQSD" on AZERTY). */
  static #letters(bindings: Bindings): string {
    const names = (['up', 'left', 'down', 'right'] as const).map((action) => keyName(bindings[action][0] ?? ''));
    const letters = names.every((n) => n.length === 1) ? names.join('') : names.join(', ');
    // The arrows too, while each direction still has its own.
    const ARROWS = { up: 'ArrowUp', left: 'ArrowLeft', down: 'ArrowDown', right: 'ArrowRight' } as const;
    const arrows = (['up', 'left', 'down', 'right'] as const).every((a) => bindings[a].includes(ARROWS[a]));
    return arrows ? t('controls.arrows', { keys: letters }) : letters;
  }

  /** The key of an action: its first, or "Maj" when it is either Shift (both are bound). */
  static #key(codes: readonly string[]): string {
    if (codes.includes('ShiftLeft') && codes.includes('ShiftRight')) return t('controls.shift');
    return keyName(codes[0] ?? '');
  }

  static #text(): string {
    const bindings = effectiveBindings(useSettings()?.current.bindings ?? {});
    return t('controls.move', {
      keys: ControlsHint.#letters(bindings),
      run: ControlsHint.#key(bindings.run),
      use: ControlsHint.#key(bindings.use),
      bag: ControlsHint.#key(bindings.bag),
    });
  }

  #layout(): void {
    const { width, height, uiScale } = this.#stage.metrics;
    const x = Math.round((width - this.#label.textWidth * uiScale) / 2);
    // Above the toolbar and the name of its selected slot (same font, shown just above the slots).
    const nameSpace = this.#label.textHeight + 4;
    const y = Math.round(height - (this.#label.textHeight + 6 + nameSpace + TOOLBAR_HEIGHT) * uiScale);
    for (const label of [this.#label, this.#shadow]) label.scale.set(uiScale);
    this.#label.position.set(x, y);
    this.#shadow.position.set(x, y + uiScale);
  }

  /** Called every frame with whether the player is walking. */
  update(frameMs: number, walking: boolean): void {
    if (this.#done) return;
    if (walking) this.#walked += frameMs;
    if (this.#walked < LEARNT_MS) return;
    this.#fading += frameMs;
    const alpha = Math.max(0, 1 - this.#fading / FADE_MS);
    this.#label.alpha = alpha;
    this.#shadow.alpha = alpha;
    if (alpha === 0) this.destroy();
  }

  destroy(): void {
    if (this.#done) return;
    this.#done = true;
    this.#unsubscribe();
    this.#label.destroy();
    this.#shadow.destroy();
  }
}
