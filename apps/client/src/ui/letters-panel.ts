// The letters (lot 5.5): the open quests as letters, each with its title, its text, its count and, once its
// goal is reached, a button to receive its reward (sent to the server, which alone gives it). Optional and
// without delay: no letter expires. Opened with L, closed with L, Escape or its button; the list on the left,
// the letter chosen on the right. Every row and the reward button are real controls (ADR 0008).
import { LOCALES, type Quest } from '@cozy/content';
import { openQuests, type QuestState } from '@cozy/shared';
import { Container, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { Button, panel } from './kit.ts';
import { itemName } from './slot-view.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const PADDING = 10;
const TITLE_HEIGHT = 16;
const LIST_WIDTH = 120;
const ROW_HEIGHT = 27;
const ROWS = 6;
const LETTER_WIDTH = 180;
const WIDTH = PADDING * 3 + LIST_WIDTH + LETTER_WIDTH;
const BUTTON_WIDTH = 80;
const HEIGHT = PADDING * 2 + TITLE_HEIGHT + ROWS * (ROW_HEIGHT + 3) + 27 + 6;

export class LettersPanel {
  readonly container = new Container();
  readonly #assets: GameAssets;
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  readonly #quests: readonly Quest[];
  readonly #iconOf: (item: string) => string | undefined;
  readonly #claim: (quest: string) => void;
  readonly #onClose: () => void;
  readonly #unsubscribe: () => void;
  readonly #rows: Button[] = [];
  readonly #name: Label;
  readonly #text: Label;
  readonly #count: Label;
  readonly #reward = new Container();
  readonly #receive: Button;
  readonly #close: Button;
  readonly #empty: Label;
  #state: QuestState | undefined;
  #open: Quest[] = [];
  #chosen = 0;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    sounds: Sounds,
    quests: readonly Quest[],
    iconOf: (item: string) => string | undefined,
    claim: (quest: string) => void,
    onClose: () => void,
  ) {
    this.#assets = assets;
    this.#stage = stage;
    this.#sounds = sounds;
    this.#quests = quests;
    this.#iconOf = iconOf;
    this.#claim = claim;
    this.#onClose = onClose;
    const frame = panel(assets, WIDTH, HEIGHT);
    const title = new Label(assets, t('letters.title'), FONTS.title, COLOURS.ink);
    title.position.set(Math.round((WIDTH - title.textWidth) / 2), PADDING - 2);
    const right = PADDING * 2 + LIST_WIDTH;
    const top = PADDING + TITLE_HEIGHT;
    this.#name = new Label(assets, '', FONTS.title, COLOURS.ink, LETTER_WIDTH);
    this.#name.position.set(right, top + 2);
    this.#text = new Label(assets, '', FONTS.body, COLOURS.ink, LETTER_WIDTH, 7);
    this.#text.position.set(right, top + 16);
    this.#count = new Label(assets, '', FONTS.body, COLOURS.ink, LETTER_WIDTH);
    this.#count.position.set(right, top + 92);
    this.#reward.position.set(right, top + 106);
    this.#empty = new Label(assets, t('letters.none'), FONTS.body, COLOURS.ink, LETTER_WIDTH, 3);
    this.#empty.position.set(right, top + 2);
    this.container.addChild(frame, title, this.#name, this.#text, this.#count, this.#reward, this.#empty);
    for (let i = 0; i < ROWS; i++) {
      const row = new Button(assets, '', LIST_WIDTH, () => this.#choose(i));
      row.position.set(PADDING, top + i * (ROW_HEIGHT + 3));
      this.container.addChild(row);
      this.#rows.push(row);
    }
    const buttonsY = HEIGHT - PADDING - 27;
    this.#receive = new Button(assets, t('letters.receive'), BUTTON_WIDTH, () => this.#receiveChosen());
    this.#receive.position.set(right, buttonsY);
    this.#close = new Button(assets, t('journal.close'), 60, () => this.close());
    this.#close.position.set(WIDTH - PADDING - 60, buttonsY);
    this.container.addChild(this.#receive, this.#close);
    this.container.visible = false;
    this.#setElementsVisible(false);
    stage.ui.addChild(this.container);
    this.#unsubscribe = stage.onResize(() => this.#layout());
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  open(): void {
    if (this.isOpen) return;
    this.container.visible = true;
    this.#render();
    this.#layout();
    this.#sounds.play('sfx.squick-squick.1', { bus: 'ui', volume: 0.6 }); // paper unfolded
    (this.#open.length > 0 ? this.#rows[this.#chosen] : this.#close)?.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.container.visible = false;
    this.#setElementsVisible(false);
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
    this.#onClose();
  }

  show(state: QuestState | undefined): void {
    this.#state = state;
    if (this.isOpen) this.#render();
  }

  /** The letters ready to be received: how many, for the hint on the screen. */
  readyCount(): number {
    return openQuests(this.#state, this.#quests).filter((q) => this.#isReady(q)).length;
  }

  #isReady(quest: Quest): boolean {
    return (this.#state?.counts[quest.id] ?? 0) >= quest.goal.count;
  }

  #choose(i: number): void {
    if (i === this.#chosen || !this.#open[i]) return;
    this.#chosen = i;
    this.#sounds.play('sfx.squick.1', { bus: 'ui', vary: 60, volume: 0.6 });
    this.#render();
  }

  #receiveChosen(): void {
    const quest = this.#open[this.#chosen];
    if (quest && this.#isReady(quest)) this.#claim(quest.id);
  }

  #render(): void {
    this.#open = openQuests(this.#state, this.#quests).slice(0, ROWS);
    this.#chosen = Math.min(this.#chosen, Math.max(0, this.#open.length - 1));
    this.#rows.forEach((row, i) => {
      const quest = this.#open[i];
      row.visible = quest !== undefined;
      if (!quest) return;
      // A letter ready shows "!" before its title (and says so aloud): never colour alone.
      const ready = this.#isReady(quest);
      row.setText(`${ready ? '! ' : ''}${itemName(quest.id)}`);
      row.element.setAttribute(
        'aria-label',
        ready ? t('letters.ready-row', { name: itemName(quest.id) }) : itemName(quest.id),
      );
      row.selected = i === this.#chosen;
    });
    const quest = this.#open[this.#chosen];
    this.#empty.visible = quest === undefined;
    for (const part of [this.#name, this.#text, this.#count, this.#reward, this.#receive])
      part.visible = quest !== undefined;
    this.#reward.removeChildren().forEach((child) => child.destroy());
    if (quest) {
      const count = Math.min(this.#state?.counts[quest.id] ?? 0, quest.goal.count);
      this.#name.setText(itemName(quest.id));
      this.#text.setText(LOCALES['fr']?.[`${quest.id}.text`] ?? '');
      this.#count.setText(
        this.#isReady(quest)
          ? t('letters.done')
          : t('letters.count', { count: String(count), of: String(quest.goal.count) }),
      );
      const label = new Label(this.#assets, t('letters.reward'), FONTS.body, COLOURS.ink);
      label.position.set(0, 5);
      this.#reward.addChild(label);
      let x = label.textWidth + 6;
      for (const stack of quest.reward) {
        const icon = this.#iconOf(stack.item);
        if (icon) {
          const sprite = new Sprite(this.#assets.texture(icon));
          sprite.position.set(x, 0);
          this.#reward.addChild(sprite);
        }
        const qty = new Label(this.#assets, `x${stack.qty}`, FONTS.body, COLOURS.ink);
        qty.position.set(x + 17, 5);
        this.#reward.addChild(qty);
        x += 17 + qty.textWidth + 8;
      }
      this.#receive.disabled = !this.#isReady(quest);
      this.#receive.element.setAttribute(
        'aria-label',
        t('letters.receive-what', { what: quest.reward.map((s) => `${s.qty} ${itemName(s.item)}`).join(', ') }),
      );
    }
    this.#setElementsVisible(true);
  }

  #setElementsVisible(visible: boolean): void {
    this.#rows.forEach((row, i) => (row.element.hidden = !visible || !this.#open[i]));
    this.#receive.element.hidden = !visible || this.#open.length === 0;
    this.#close.element.hidden = !visible;
  }

  #layout(): void {
    const { width, height, uiScale } = this.#stage.metrics;
    this.container.scale.set(uiScale);
    this.container.position.set(Math.round((width - WIDTH * uiScale) / 2), Math.round((height - HEIGHT * uiScale) / 2));
  }

  destroy(): void {
    this.#unsubscribe();
    this.container.destroy({ children: true });
  }
}
