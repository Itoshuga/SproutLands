// The wardrobe (lot 5.8b): fur, collar and hat, each family a row of its cosmetics; the character drawn in
// the look being tried, even with parts not earned yet (trying costs nothing), and a button to wear it once
// every part is earned. Parts not earned show "?" before their name (never colour alone) and how to earn
// them. Opened with O, closed with O, Escape or its button. The server alone accepts a look.
import type { Cosmetic } from '@cozy/content';
import {
  type CollectionRule,
  DEFAULT_LOOK,
  type Look,
  LOOK_FAMILIES,
  type LookFamily,
  mayWear,
  type Progress,
  type SkillRule,
  wornLook,
} from '@cozy/shared';
import { Container, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { Looks } from '../world/looks.ts';
import { Button, panel } from './kit.ts';
import { itemName } from './slot-view.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const PADDING = 10;
const TITLE_HEIGHT = 16;
const PORTRAIT = 96;
const PORTRAIT_FRAME = 'character.player/idle.down/0';
const CELL_WIDTH = 72;
const CELL_GAP = 4;
const PER_ROW = 4;
const ROW_HEIGHT = 40;
const ROWS_X = PADDING + PORTRAIT + 8;
const WIDTH = ROWS_X + PER_ROW * CELL_WIDTH + (PER_ROW - 1) * CELL_GAP + PADDING;
const WEAR_WIDTH = 120;

export class WardrobePanel {
  readonly container = new Container();
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  readonly #cosmetics: readonly Cosmetic[];
  readonly #skills: readonly SkillRule[];
  readonly #pages: readonly CollectionRule[];
  readonly #wear: (look: Look) => void;
  readonly #onClose: () => void;
  readonly #unsubscribe: () => void;
  readonly #looks: Looks;
  readonly #body = new Sprite();
  readonly #hat = new Sprite();
  readonly #cells = new Map<string, Button>();
  readonly #how: Label;
  readonly #wearButton: Button;
  readonly #close: Button;
  readonly #height: number;
  #progress: Progress | undefined;
  /** The look being tried, and the cosmetic chosen last (whose name and condition show). */
  #trying: Look = DEFAULT_LOOK;
  #chosen: Cosmetic | undefined;

  constructor(
    assets: GameAssets,
    stage: GameStage,
    sounds: Sounds,
    cosmetics: readonly Cosmetic[],
    skills: readonly SkillRule[],
    pages: readonly CollectionRule[],
    wear: (look: Look) => void,
    onClose: () => void,
  ) {
    this.#stage = stage;
    this.#sounds = sounds;
    this.#cosmetics = cosmetics;
    this.#skills = skills;
    this.#pages = pages;
    this.#wear = wear;
    this.#onClose = onClose;
    this.#looks = new Looks(assets);
    const top = PADDING + TITLE_HEIGHT;
    const detailY = top + LOOK_FAMILIES.length * ROW_HEIGHT + 2;
    const buttonsY = detailY + 24;
    this.#height = buttonsY + 27 + PADDING;
    const frame = panel(assets, WIDTH, this.#height);
    const title = new Label(assets, t('wardrobe.title'), FONTS.title, COLOURS.ink);
    title.position.set(Math.round((WIDTH - title.textWidth) / 2), PADDING - 2);
    // The character at three times its size, its body (about (24, 28) in the cat's frame) centred in its place.
    const portrait = new Container();
    portrait.addChild(this.#body, this.#hat);
    portrait.scale.set(3);
    portrait.position.set(PADDING + PORTRAIT / 2 - 24 * 3, top + (LOOK_FAMILIES.length * ROW_HEIGHT) / 2 - 28 * 3);
    this.#how = new Label(assets, '', FONTS.body, COLOURS.ink, WIDTH - 2 * PADDING, 2);
    this.#how.position.set(PADDING, detailY);
    this.container.addChild(frame, title, portrait, this.#how);
    LOOK_FAMILIES.forEach((family, row) => {
      const name = new Label(assets, t(`wardrobe.family.${family}`), FONTS.body, COLOURS.ink);
      name.position.set(ROWS_X, top + row * ROW_HEIGHT);
      this.container.addChild(name);
      cosmetics
        .filter((c) => c.family === family)
        .slice(0, PER_ROW)
        .forEach((cosmetic, i) => {
          const cell = new Button(assets, '', CELL_WIDTH, () => this.#try(cosmetic));
          cell.position.set(ROWS_X + i * (CELL_WIDTH + CELL_GAP), top + row * ROW_HEIGHT + 10);
          this.container.addChild(cell);
          this.#cells.set(cosmetic.id, cell);
        });
    });
    this.#wearButton = new Button(assets, t('wardrobe.wear'), WEAR_WIDTH, () => this.#wearTried());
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

  /** The look worn now, as the server will show it. */
  get worn(): Look {
    return this.#progress ? wornLook(this.#progress, this.#cosmetics, this.#skills, this.#pages) : DEFAULT_LOOK;
  }

  open(): void {
    if (this.isOpen) return;
    this.#trying = this.worn;
    this.#chosen = undefined;
    this.container.visible = true;
    this.#setElementsVisible(true);
    this.#render();
    this.#layout();
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.7 });
    this.#cells.get(`cosmetic.fur.${this.#trying.fur}`)?.focus();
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

  /** The cosmetics a progression has earned (those needing nothing included), in order. */
  earned(progress: Progress | undefined): string[] {
    return progress
      ? this.#cosmetics
          .filter((c) => mayWear(c.family, c.value, progress, this.#cosmetics, this.#skills, this.#pages))
          .map((c) => c.id)
      : [];
  }

  #mayWear(family: LookFamily, value: string): boolean {
    return (
      this.#progress !== undefined && mayWear(family, value, this.#progress, this.#cosmetics, this.#skills, this.#pages)
    );
  }

  #try(cosmetic: Cosmetic): void {
    this.#chosen = cosmetic;
    this.#trying = { ...this.#trying, [cosmetic.family]: cosmetic.value };
    this.#sounds.play('sfx.squick.1', { bus: 'ui', vary: 60, volume: 0.6 });
    this.#render();
  }

  #wearTried(): void {
    if (!LOOK_FAMILIES.every((f) => this.#mayWear(f, this.#trying[f]))) return;
    this.#wear(this.#trying);
    this.#sounds.play('sfx.squick-squick.2', { bus: 'ui', volume: 0.6 });
  }

  /** How a cosmetic is earned, in words. */
  #how_(c: Cosmetic): string {
    const needs = c.needs;
    if (!needs) return t('wardrobe.free');
    if ('skill' in needs)
      return t('achievements.needs.skill', { skill: itemName(needs.skill), level: String(needs.level) });
    if ('found' in needs) return t('achievements.needs.found', { n: String(needs.found) });
    if ('letters' in needs) return t('achievements.needs.letters', { n: String(needs.letters) });
    return t('achievements.needs.collection', { page: itemName(needs.collection) });
  }

  #render(): void {
    for (const c of this.#cosmetics) {
      const cell = this.#cells.get(c.id);
      if (!cell) continue;
      const earned = this.#mayWear(c.family, c.value);
      cell.setText(`${earned ? '' : '? '}${itemName(c.id)}`);
      cell.element.setAttribute(
        'aria-label',
        `${itemName(c.id)}, ${earned ? t('wardrobe.earned') : t('wardrobe.not-earned')}`,
      );
      cell.selected = this.#trying[c.family] === c.value;
    }
    const worn = this.worn;
    const same = LOOK_FAMILIES.every((f) => worn[f] === this.#trying[f]);
    const wearable = LOOK_FAMILIES.every((f) => this.#mayWear(f, this.#trying[f]));
    this.#wearButton.disabled = same || !wearable;
    this.#wearButton.setText(same ? t('wardrobe.worn') : t('wardrobe.wear'));
    const chosen = this.#chosen;
    this.#how.setText(chosen ? `${itemName(chosen.id)} : ${this.#how_(chosen)}` : t('wardrobe.hint'));
    this.#body.texture = this.#looks.frame(PORTRAIT_FRAME, this.#trying);
    const hat = this.#looks.hat(this.#trying, 'down', PORTRAIT_FRAME);
    this.#hat.visible = hat !== undefined;
    if (hat) {
      this.#hat.texture = hat.texture;
      this.#hat.position.set(hat.x, hat.y);
    }
  }

  #setElementsVisible(visible: boolean): void {
    for (const cell of this.#cells.values()) cell.element.hidden = !visible;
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
