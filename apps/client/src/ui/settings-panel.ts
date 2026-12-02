// The settings (lot 3.8), in the game's design system: volumes per bus, interface size and visual effects
// on one page, key bindings on another. Each value has its "-" and "+" (or "Changer" for a key), named for
// assistive technologies, and is said aloud when it changes. Everything applies at once and is kept
// (settings.ts). A key is changed by pressing it: one already used by another action is swapped with it,
// and Escape, Tab and Enter stay with the interface.
import { Container, Graphics } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import { t } from '../i18n/index.ts';
import { type Action, DEFAULT_BINDINGS, effectiveBindings } from '../input/keyboard.ts';
import { keyName } from '../input/key-names.ts';
import { uiScaleMax } from '../scales.ts';
import { type MotionSetting, MOTION_SETTINGS, type SettingsStore, VOLUME_KEYS, type VolumeKey } from '../settings.ts';
import type { GameStage } from '../stage.ts';
import { Button, panel, semanticLayer } from './kit.ts';
import { COLOURS, FONTS, Label } from './text.ts';

const WIDTH = 280;
const PADDING = 10;
const TOP = PADDING + 18; // below the title
const ROW = 29;
const SMALL = 24;
const BUTTON_HEIGHT = 27;
/** Where the value column starts, and how wide it is (between the name and the "-" "+" buttons). */
const VALUE_X = 140;
const VALUE_WIDTH = WIDTH - PADDING - 2 * SMALL - 6 - VALUE_X;
/**
 * The keys page lays its actions out in two columns (lot 4.5): ten rows in one would not fit the smallest
 * window (360 interface pixels high); two columns stay within the 480 pixels of width every scale keeps.
 */
const KEY_COLUMN = 220;
const KEY_COLUMN_GAP = 12;
const KEYS_WIDTH = 2 * PADDING + 2 * KEY_COLUMN + KEY_COLUMN_GAP;
/** Actions the player may bind to other keys (the toolbar keys and Escape stay as they are). */
const REBINDABLE = [
  'up',
  'down',
  'left',
  'right',
  'run',
  'use',
  'bag',
  'build',
  'take',
  'turn',
] as const satisfies readonly Action[];
type Rebindable = (typeof REBINDABLE)[number];
/** Keys that belong to the interface: never bound to an action. */
const RESERVED = new Set(['Escape', 'Tab', 'Enter', 'NumpadEnter']);

type Page = 'main' | 'keys';

interface Row {
  readonly name: string;
  readonly value: string;
  /** A volume, drawn as a gauge of ten notches (the font has no "%"; the value is still said aloud). */
  readonly gauge?: number;
  readonly less: () => void;
  readonly more: () => void;
}

export class SettingsPanel {
  readonly container = new Container();
  readonly #assets: GameAssets;
  readonly #stage: GameStage;
  readonly #sounds: Sounds;
  readonly #store: SettingsStore;
  readonly #onClose: () => void;
  readonly #spoken: HTMLElement;
  readonly #listeners: (() => void)[] = [];
  #page: Page = 'main';
  #height = 0;
  #width = WIDTH;
  #capturing: Rebindable | undefined;
  /** The key pressed to bind, whose release must not reach the interface (Space would press a button). */
  #swallowUp: string | undefined;
  #message = '';

  constructor(assets: GameAssets, stage: GameStage, sounds: Sounds, store: SettingsStore, onClose: () => void) {
    this.#assets = assets;
    this.#stage = stage;
    this.#sounds = sounds;
    this.#store = store;
    this.#onClose = onClose;
    this.#spoken = document.createElement('p');
    this.#spoken.setAttribute('role', 'status');
    this.#spoken.setAttribute('aria-live', 'polite');
    this.container.visible = false;
    stage.ui.addChild(this.container);
    this.#listeners.push(stage.onResize(() => this.#layout()));
    // Before anything else hears the key (capture on the window): binding, or Escape going back a page.
    const down = (event: KeyboardEvent): void => this.#keyDown(event);
    const up = (event: KeyboardEvent): void => {
      if (event.code !== this.#swallowUp) return;
      this.#swallowUp = undefined;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    this.#listeners.push(() => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
    });
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  open(): void {
    if (this.isOpen) return;
    this.container.visible = true;
    this.#message = '';
    semanticLayer().append(this.#spoken);
    this.#show('main');
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.7 });
  }

  /** Back one step: the key being bound, then the keys page, then closed. */
  back(): void {
    if (!this.isOpen) return;
    if (this.#capturing) return this.#stopCapture();
    if (this.#page === 'keys') return this.#show('main', t('settings.keys'));
    this.container.visible = false;
    this.#clear();
    this.#spoken.remove();
    this.#sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
    this.#onClose();
  }

  #show(page: Page, focus?: string): void {
    this.#page = page;
    this.#clear();
    if (page === 'main') this.#buildMain();
    else this.#buildKeys();
    this.#layout();
    const buttons = [...semanticLayer().querySelectorAll<HTMLButtonElement>('button[data-settings]')];
    const target = buttons.find((b) => b.getAttribute('aria-label') === focus) ?? buttons[0];
    // After the event that rebuilt the page: a focus given during a mousedown would be taken back.
    setTimeout(() => target?.focus({ preventScroll: true }), 0);
  }

  #clear(): void {
    for (const child of this.container.removeChildren()) child.destroy({ children: true });
  }

  #buildMain(): void {
    const settings = this.#store.current;
    const rows: Row[] = [
      ...VOLUME_KEYS.map((key) => ({
        name: t(`settings.volume.${key}`),
        value: `${Math.round(settings.volumes[key] * 100)} %`,
        gauge: settings.volumes[key],
        less: () => this.#volume(key, -0.1),
        more: () => this.#volume(key, 0.1),
      })),
      {
        name: t('settings.ui-size'),
        value: this.#uiSizeText(),
        less: () => this.#uiSize(-1),
        more: () => this.#uiSize(1),
      },
      {
        name: t('settings.motion'),
        value: t(`settings.motion.${settings.motion}`),
        less: () => this.#motion(-1),
        more: () => this.#motion(1),
      },
    ];
    const bottom = TOP + rows.length * ROW + 6;
    this.#frame(t('settings.title'), bottom + BUTTON_HEIGHT + PADDING);
    rows.forEach((row, i) => {
      const y = TOP + i * ROW;
      this.#text(row.name, PADDING, y + 10, VALUE_X - PADDING - 4);
      if (row.gauge === undefined) this.#text(row.value, VALUE_X, y + 10, VALUE_WIDTH);
      else this.#gauge(row.gauge, VALUE_X, y + 9);
      this.#button('-', SMALL, WIDTH - PADDING - 2 * SMALL - 4, y, t('settings.less', { name: row.name }), row.less);
      this.#button('+', SMALL, WIDTH - PADDING - SMALL, y, t('settings.more', { name: row.name }), row.more);
    });
    const half = (WIDTH - 2 * PADDING - 8) / 2;
    this.#button(t('settings.keys'), half, PADDING, bottom, t('settings.keys'), () => this.#show('keys'));
    this.#button(t('settings.back'), half, WIDTH - PADDING - half, bottom, t('settings.back'), () => this.back());
  }

  #buildKeys(): void {
    const bindings = effectiveBindings(this.#store.current.bindings);
    // Down the first column, then the second: the order of Tab.
    const perColumn = Math.ceil(REBINDABLE.length / 2);
    let bottom = TOP + perColumn * ROW + 6;
    const message = this.#message
      ? new Label(this.#assets, this.#message, FONTS.body, COLOURS.error, KEYS_WIDTH - 2 * PADDING)
      : undefined;
    if (message) bottom += message.textHeight + 6;
    this.#frame(t('settings.keys'), bottom + BUTTON_HEIGHT + PADDING, KEYS_WIDTH);
    const change = 64;
    REBINDABLE.forEach((action, i) => {
      const left = PADDING + Math.floor(i / perColumn) * (KEY_COLUMN + KEY_COLUMN_GAP);
      const y = TOP + (i % perColumn) * ROW;
      const name = t(`settings.action.${action}`);
      const keys =
        this.#capturing === action
          ? t('settings.keys.press')
          : bindings[action].map((code) => keyName(code)).join(', ');
      this.#text(name, left, y + 10, 60);
      this.#text(keys, left + 62, y + 10, KEY_COLUMN - 62 - change - 6);
      this.#button(
        t('settings.keys.change-short'),
        change,
        left + KEY_COLUMN - change,
        y,
        t('settings.keys.change', { action: name }),
        () => this.#startCapture(action),
      );
    });
    if (message) {
      message.position.set(PADDING, TOP + perColumn * ROW + 4);
      this.container.addChild(message);
    }
    const wide = 140;
    this.#button(t('settings.keys.reset'), wide, PADDING, bottom, t('settings.keys.reset'), () => {
      this.#store.update({ bindings: {} });
      this.#message = '';
      this.#say(t('settings.keys.reset-done'));
      this.#show('keys', t('settings.keys.reset'));
    });
    this.#button(t('settings.back'), wide, KEYS_WIDTH - PADDING - wide, bottom, t('settings.back'), () =>
      this.#show('main', t('settings.keys')),
    );
  }

  #frame(title: string, height: number, width = WIDTH): void {
    this.#height = height;
    this.#width = width;
    const frame = panel(this.#assets, width, height);
    const heading = new Label(this.#assets, title, FONTS.title, COLOURS.ink);
    heading.position.set(Math.round((width - heading.textWidth) / 2), PADDING - 1);
    this.container.addChild(frame, heading);
  }

  #text(text: string, x: number, y: number, maxWidth: number): void {
    const label = new Label(this.#assets, text, FONTS.body, COLOURS.ink, maxWidth);
    // Two lines centred on the row as well as one.
    label.position.set(x, Math.round(y + 3 - label.textHeight / 2));
    this.container.addChild(label);
  }

  /** Ten notches, filled up to the volume; the empty ones stay visible, lighter (not colour alone: shape). */
  #gauge(value: number, x: number, y: number): void {
    const notches = new Graphics();
    const filled = Math.round(value * 10);
    for (let i = 0; i < 10; i++) {
      if (i < filled) notches.rect(x + i * 6, y, 5, 8).fill(COLOURS.ink);
      else notches.rect(x + i * 6, y + 6, 5, 2).fill({ color: COLOURS.ink, alpha: 0.35 });
    }
    this.container.addChild(notches);
  }

  #button(text: string, width: number, x: number, y: number, name: string, action: () => void): void {
    const button = new Button(this.#assets, text, width, action);
    button.element.setAttribute('aria-label', name);
    button.element.dataset['settings'] = '';
    button.position.set(x, y);
    this.container.addChild(button);
  }

  #volume(key: VolumeKey, step: number): void {
    const volumes = this.#store.current.volumes;
    const next = Math.round(Math.min(1, Math.max(0, volumes[key] + step)) * 10) / 10;
    this.#store.update({ volumes: { ...volumes, [key]: next } });
    // Heard at its new level, after the button's sound: a sample on its own bus (the general volume on the
    // effects); the ambience is heard as it is, the surf playing all along.
    const sample = {
      master: 'sfx.blup.1',
      sfx: 'sfx.blup.1',
      ui: 'sfx.blup.1',
      music: 'sfx.flute.1',
      ambience: undefined,
    }[key];
    if (sample) setTimeout(() => this.#sounds.play(sample, { bus: key === 'master' ? 'sfx' : key }), 140);
    const name = t(`settings.volume.${key}`);
    this.#say(`${name} : ${Math.round(next * 100)} %`);
    this.#show('main', t(step < 0 ? 'settings.less' : 'settings.more', { name }));
  }

  /** Automatic, then each scale the window can hold. */
  #uiSize(step: number): void {
    const { width, height } = this.#stage.metrics;
    const choices: (number | 'auto')[] = [
      'auto',
      ...Array.from({ length: uiScaleMax(width, height) }, (_, i) => i + 1),
    ];
    const at = Math.max(0, choices.indexOf(this.#store.current.uiScale));
    const next = choices[Math.min(choices.length - 1, Math.max(0, at + step))] ?? 'auto';
    this.#store.update({ uiScale: next });
    this.#stage.refresh();
    const name = t('settings.ui-size');
    this.#say(`${name} : ${this.#uiSizeText()}`);
    this.#show('main', t(step < 0 ? 'settings.less' : 'settings.more', { name }));
  }

  #uiSizeText(): string {
    const now = String(this.#stage.metrics.uiScale);
    return this.#store.current.uiScale === 'auto' ? t('settings.ui-size.auto', { scale: now }) : `x${now}`;
  }

  #motion(step: number): void {
    const at = MOTION_SETTINGS.indexOf(this.#store.current.motion);
    const next: MotionSetting =
      MOTION_SETTINGS[Math.min(MOTION_SETTINGS.length - 1, Math.max(0, at + step))] ?? 'system';
    this.#store.update({ motion: next });
    const name = t('settings.motion');
    this.#say(`${name} : ${t(`settings.motion.${next}`)}`);
    this.#show('main', t(step < 0 ? 'settings.less' : 'settings.more', { name }));
  }

  #startCapture(action: Rebindable): void {
    this.#capturing = action;
    this.#message = '';
    this.#say(t('settings.keys.press'));
    this.#show('keys', t('settings.keys.change', { action: t(`settings.action.${action}`) }));
  }

  #stopCapture(): void {
    const action = this.#capturing;
    this.#capturing = undefined;
    this.#show('keys', action ? t('settings.keys.change', { action: t(`settings.action.${action}`) }) : undefined);
  }

  #keyDown(event: KeyboardEvent): void {
    if (!this.isOpen) return;
    const action = this.#capturing;
    if (!action) {
      // Escape goes back a page here, and nothing behind the panel hears it.
      if (event.code !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      this.back();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    this.#swallowUp = event.code;
    if (event.code === 'Escape') return this.#stopCapture();
    if (RESERVED.has(event.code)) {
      this.#message = t('settings.keys.reserved', { key: keyName(event.code) });
      this.#say(this.#message);
      return this.#stopCapture();
    }
    this.#bind(action, event.code);
  }

  /** The key becomes the action's first; another action that had it gets the key it replaces (a swap). */
  #bind(action: Rebindable, code: string): void {
    const bindings: Record<Action, readonly string[]> = { ...effectiveBindings(this.#store.current.bindings) };
    const current = bindings[action];
    const replaced = current[0];
    this.#message = '';
    for (const other of REBINDABLE) {
      if (other === action || !bindings[other].includes(code)) continue;
      bindings[other] = bindings[other].map((c) => (c === code ? (replaced ?? c) : c));
      this.#message = t('settings.keys.swapped', { key: keyName(code), other: t(`settings.action.${other}`) });
    }
    bindings[action] = [code, ...current.slice(1).filter((c) => c !== code)];
    // Only what differs from the defaults is kept.
    const chosen: Partial<Record<Action, readonly string[]>> = {};
    for (const a of REBINDABLE) {
      if (bindings[a].join() !== DEFAULT_BINDINGS[a].join()) chosen[a] = bindings[a];
    }
    this.#store.update({ bindings: chosen });
    this.#say(this.#message || `${t(`settings.action.${action}`)} : ${keyName(code)}`);
    this.#sounds.play('sfx.squick.2', { bus: 'ui', vary: 60 });
    this.#stopCapture();
  }

  #say(text: string): void {
    this.#spoken.textContent = text;
  }

  #layout(): void {
    const { width, height, uiScale } = this.#stage.metrics;
    this.container.scale.set(uiScale);
    this.container.position.set(
      Math.round((width - this.#width * uiScale) / 2),
      Math.round((height - this.#height * uiScale) / 2),
    );
  }

  destroy(): void {
    for (const stop of this.#listeners) stop();
    this.#spoken.remove();
    this.container.destroy({ children: true });
  }
}
