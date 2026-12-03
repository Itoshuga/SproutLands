// The skills (lot 5.3): each skill of the content on a row, its level, a bar to the next one, and the bonus
// it brings next. Experience comes from the server only (lot 5.1); this panel shows it. Opened with K,
// closed with K, Escape or its button. Each row is also a real element of the semantic layer (ADR 0008),
// read aloud with its level and its experience; the bar never carries meaning alone (its numbers are written).
import type { Skill } from '@cozy/content';
import { levelOf, type Progress } from '@cozy/shared';
import { Container, Graphics } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { Button, panel, semanticLayer } from './kit.ts';
import { itemName } from './slot-view.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const PADDING = 10;
const TITLE_HEIGHT = 16;
const ROW_HEIGHT = 38;
const WIDTH = 250;
const BAR_WIDTH = 110;
const BAR_HEIGHT = 5;
const CLOSE_WIDTH = 60;
/** The bar: its well and its fill, in the colours of the interface. */
const BAR_WELL = 0xc9a77c;
const BAR_FILL = 0x7fa35a;

/** What a skill shows: its level, the experience gathered towards the next one, and its next bonus. */
export interface SkillStanding {
  readonly level: number;
  readonly max: number;
  /** Experience since the level reached, and needed for the next one (both 0 at the last level). */
  readonly into: number;
  readonly span: number;
  /** The level of the next bonus not reached yet, and its chance. */
  readonly nextPerk?: { readonly level: number; readonly chance: number };
}

export function standing(skill: Skill, xp: number): SkillStanding {
  const level = levelOf(xp, skill.levels);
  const max = skill.levels.length;
  const from = level === 0 ? 0 : (skill.levels[level - 1] ?? 0);
  const to = skill.levels[level];
  const perk = (skill.perks ?? []).filter((p) => p.level > level).sort((a, b) => a.level - b.level)[0];
  return {
    level,
    max,
    into: to === undefined ? 0 : xp - from,
    span: to === undefined ? 0 : to - from,
    ...(perk ? { nextPerk: { level: perk.level, chance: perk.chance } } : {}),
  };
}

interface Row {
  readonly level: Label;
  readonly detail: Label;
  readonly bar: Graphics;
  readonly element: HTMLElement;
}

export class SkillsPanel {
  readonly container = new Container();
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  readonly #skills: readonly Skill[];
  readonly #rows: Row[] = [];
  readonly #close: Button;
  readonly #onClose: () => void;
  readonly #unsubscribe: () => void;
  readonly #height: number;
  #xp: Readonly<Record<string, number>> = {};

  constructor(assets: GameAssets, stage: GameStage, sounds: Sounds, skills: readonly Skill[], onClose: () => void) {
    this.#stage = stage;
    this.#sounds = sounds;
    this.#skills = skills;
    this.#onClose = onClose;
    const closeY = PADDING + TITLE_HEIGHT + skills.length * ROW_HEIGHT + 4;
    this.#height = closeY + 27 + PADDING;
    const frame = panel(assets, WIDTH, this.#height);
    const title = new Label(assets, t('skills.title'), FONTS.title, COLOURS.ink);
    title.position.set(Math.round((WIDTH - title.textWidth) / 2), PADDING - 2);
    this.container.addChild(frame, title);
    const layer = semanticLayer();
    skills.forEach((skill, i) => {
      const y = PADDING + TITLE_HEIGHT + i * ROW_HEIGHT;
      const name = new Label(assets, itemName(skill.id), FONTS.title, COLOURS.ink);
      name.position.set(PADDING + 4, y + 2);
      const level = new Label(assets, '', FONTS.body, COLOURS.ink);
      level.position.set(WIDTH - PADDING - 4 - BAR_WIDTH, y + 3);
      const bar = new Graphics();
      bar.position.set(WIDTH - PADDING - 4 - BAR_WIDTH, y + 12);
      const detail = new Label(assets, '', FONTS.body, COLOURS.ink, WIDTH - 2 * PADDING - 8);
      detail.position.set(PADDING + 4, y + 20);
      this.container.addChild(name, level, bar, detail);
      // A row the keyboard reaches and a screen reader reads (its text is set with the numbers).
      const element = document.createElement('p');
      element.tabIndex = 0;
      layer.append(element);
      this.#rows.push({ level, detail, bar, element });
    });
    this.#close = new Button(assets, t('journal.close'), CLOSE_WIDTH, () => this.close());
    this.#close.position.set(Math.round((WIDTH - CLOSE_WIDTH) / 2), closeY);
    this.container.addChild(this.#close);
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
    this.#rows[0]?.element.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.isOpen) return;
    this.container.visible = false;
    this.#setElementsVisible(false);
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
    this.#onClose();
  }

  show(progress: Progress): void {
    this.#xp = progress.xp;
    if (this.isOpen) this.#render();
  }

  #render(): void {
    this.#skills.forEach((skill, i) => {
      const row = this.#rows[i];
      if (!row) return;
      const s = standing(skill, this.#xp[skill.id] ?? 0);
      const levelText = t('skills.level', { level: String(s.level), max: String(s.max) });
      const xpText = s.span > 0 ? t('skills.xp', { into: String(s.into), span: String(s.span) }) : t('skills.top');
      row.level.setText(`${levelText}   ${xpText}`);
      const filled = s.span > 0 ? Math.floor((BAR_WIDTH * s.into) / s.span) : BAR_WIDTH;
      row.bar.clear().rect(0, 0, BAR_WIDTH, BAR_HEIGHT).fill(BAR_WELL);
      if (filled > 0) row.bar.rect(0, 0, filled, BAR_HEIGHT).fill(BAR_FILL);
      const perk = s.nextPerk
        ? t(skill.perks?.some((p) => p.on === 'crafted') ? 'skills.perk.crafted' : 'skills.perk.gathered', {
            level: String(s.nextPerk.level),
            in: String(Math.round(1 / s.nextPerk.chance)), // the font has no "%": "1 chance sur 10"
          })
        : (skill.perks?.length ?? 0) > 0
          ? t('skills.perk.all')
          : t('skills.perk.none');
      row.detail.setText(perk);
      row.element.textContent = `${itemName(skill.id)} : ${levelText}, ${xpText}. ${perk}`;
    });
  }

  #setElementsVisible(visible: boolean): void {
    for (const row of this.#rows) row.element.hidden = !visible;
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
    for (const row of this.#rows) row.element.remove();
    this.container.destroy({ children: true });
  }
}
