// Achievements and titles (lot 5.6): every achievement of the content, reached or not, in two columns; the one
// chosen below with how it is reached and the title it gives, and a button to wear that title (or take it off).
// Reached ones show "!" before their name (never colour alone). Opened with U, closed with U, Escape or its
// button. Achievements are read from the progression the server sent; the title is worn by the server.
import { type Achievement, LOCALES } from '@cozy/content';
import { type CollectionRule, isAchieved, type Progress, type SkillRule } from '@cozy/shared';
import { Container } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { Button, panel } from './kit.ts';
import { itemName } from './slot-view.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const PADDING = 10;
const TITLE_HEIGHT = 16;
const COLUMNS = 2;
const CELL_WIDTH = 130;
const CELL_GAP = 4;
const ROW_HEIGHT = 27;
const WIDTH = PADDING * 2 + COLUMNS * CELL_WIDTH + (COLUMNS - 1) * CELL_GAP;
const WEAR_WIDTH = 110;

/** The title an achievement gives, in the player's language. */
export const titleOf = (achievement: string): string => LOCALES['fr']?.[`${achievement}.title`] ?? achievement;

export class AchievementsPanel {
  readonly container = new Container();
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  readonly #achievements: readonly Achievement[];
  readonly #skills: readonly SkillRule[];
  readonly #pages: readonly CollectionRule[];
  readonly #wear: (title: string | null) => void;
  readonly #onClose: () => void;
  readonly #unsubscribe: () => void;
  readonly #cells: Button[] = [];
  readonly #name: Label;
  readonly #how: Label;
  readonly #wearButton: Button;
  readonly #close: Button;
  readonly #height: number;
  #progress: Progress | undefined;
  #chosen = 0;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    sounds: Sounds,
    achievements: readonly Achievement[],
    skills: readonly SkillRule[],
    pages: readonly CollectionRule[],
    wear: (title: string | null) => void,
    onClose: () => void,
  ) {
    this.#stage = stage;
    this.#sounds = sounds;
    this.#achievements = achievements;
    this.#skills = skills;
    this.#pages = pages;
    this.#wear = wear;
    this.#onClose = onClose;
    const rows = Math.ceil(achievements.length / COLUMNS);
    const top = PADDING + TITLE_HEIGHT;
    const detailY = top + rows * (ROW_HEIGHT + 3) + 4;
    const buttonsY = detailY + 34;
    this.#height = buttonsY + 27 + PADDING;
    const frame = panel(assets, WIDTH, this.#height);
    const title = new Label(assets, t('achievements.title'), FONTS.title, COLOURS.ink);
    title.position.set(Math.round((WIDTH - title.textWidth) / 2), PADDING - 2);
    this.#name = new Label(assets, '', FONTS.title, COLOURS.ink, WIDTH - 2 * PADDING);
    this.#name.position.set(PADDING, detailY);
    this.#how = new Label(assets, '', FONTS.body, COLOURS.ink, WIDTH - 2 * PADDING, 2);
    this.#how.position.set(PADDING, detailY + 14);
    this.container.addChild(frame, title, this.#name, this.#how);
    achievements.forEach((_, i) => {
      const cell = new Button(assets, '', CELL_WIDTH, () => this.#choose(i));
      cell.position.set(
        PADDING + (i % COLUMNS) * (CELL_WIDTH + CELL_GAP),
        top + Math.floor(i / COLUMNS) * (ROW_HEIGHT + 3),
      );
      this.container.addChild(cell);
      this.#cells.push(cell);
    });
    this.#wearButton = new Button(assets, t('achievements.wear'), WEAR_WIDTH, () => this.#toggleWear());
    this.#wearButton.position.set(PADDING, buttonsY);
    this.#close = new Button(assets, t('journal.close'), 60, () => this.close());
    this.#close.position.set(WIDTH - PADDING - 60, buttonsY);
    this.container.addChild(this.#wearButton, this.#close);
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
    this.#setElementsVisible(true);
    this.#render();
    this.#layout();
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.7 });
    this.#cells[this.#chosen]?.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.container.visible = false;
    this.#setElementsVisible(false);
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
    this.#onClose();
  }

  show(progress: Progress): void {
    this.#progress = progress;
    if (this.isOpen) this.#render();
  }

  /** The achievements reached by a progression, in order. */
  reached(progress: Progress | undefined): string[] {
    return progress
      ? this.#achievements.filter((a) => isAchieved(a.needs, progress, this.#skills, this.#pages)).map((a) => a.id)
      : [];
  }

  #choose(i: number): void {
    if (i === this.#chosen) return;
    this.#chosen = i;
    this.#sounds.play('sfx.squick.1', { bus: 'ui', vary: 60, volume: 0.6 });
    this.#render();
  }

  #toggleWear(): void {
    const chosen = this.#achievements[this.#chosen];
    if (!chosen || !this.reached(this.#progress).includes(chosen.id)) return;
    this.#wear(this.#progress?.title === chosen.id ? null : chosen.id);
    this.#sounds.play('sfx.squick-squick.2', { bus: 'ui', volume: 0.6 });
  }

  /** How an achievement is reached, in words. */
  #how_(a: Achievement): string {
    const needs = a.needs;
    if ('skill' in needs)
      return t('achievements.needs.skill', { skill: itemName(needs.skill), level: String(needs.level) });
    if ('found' in needs) return t('achievements.needs.found', { n: String(needs.found) });
    if ('letters' in needs) return t('achievements.needs.letters', { n: String(needs.letters) });
    return t('achievements.needs.collection', { page: itemName(needs.collection) });
  }

  #render(): void {
    const reached = new Set(this.reached(this.#progress));
    this.#achievements.forEach((a, i) => {
      const cell = this.#cells[i];
      if (!cell) return;
      cell.setText(`${reached.has(a.id) ? '! ' : ''}${itemName(a.id)}`);
      cell.element.setAttribute(
        'aria-label',
        `${itemName(a.id)}, ${reached.has(a.id) ? t('achievements.reached') : t('achievements.not-reached')}`,
      );
      cell.selected = i === this.#chosen;
    });
    const chosen = this.#achievements[this.#chosen];
    if (!chosen) return;
    const worn = this.#progress?.title === chosen.id;
    this.#name.setText(itemName(chosen.id));
    this.#how.setText(`${this.#how_(chosen)} ${t('achievements.gives', { title: titleOf(chosen.id) })}`);
    this.#wearButton.setText(worn ? t('achievements.take-off') : t('achievements.wear'));
    this.#wearButton.disabled = !reached.has(chosen.id);
  }

  #setElementsVisible(visible: boolean): void {
    for (const cell of this.#cells) cell.element.hidden = !visible;
    this.#wearButton.element.hidden = !visible;
    this.#close.element.hidden = !visible;
  }

  #layout(): void {
    const { width, height, uiScale } = this.#stage.metrics;
    this.container.scale.set(uiScale);
    this.container.position.set(
      Math.round((width - WIDTH * uiScale) / 2),
      Math.round((height - this.#height * uiScale) / 2),
    );
  }

  destroy(): void {
    this.#unsubscribe();
    this.container.destroy({ children: true });
  }
}
