// The player's settings (lot 3.8): volumes per bus, interface size, visual effects and key bindings, kept
// in this browser (settings of a device, not of an account). What is stored is validated on reading: a
// missing, broken or older value falls back to its default, never breaks the game. Storage may be
// unavailable (private window, blocked site data): the settings then last for the session only.
import type { Action } from './input/keyboard.ts';

export type VolumeKey = 'master' | 'music' | 'sfx' | 'ambience' | 'ui';
export const VOLUME_KEYS: readonly VolumeKey[] = ['master', 'music', 'sfx', 'ambience', 'ui'];

/** Visual effects: as the system asks (prefers-reduced-motion), reduced, or full. */
export type MotionSetting = 'system' | 'reduced' | 'full';
export const MOTION_SETTINGS: readonly MotionSetting[] = ['system', 'reduced', 'full'];

export interface Settings {
  readonly v: 1;
  /** Linear volumes, 0 to 1 in tenths. */
  readonly volumes: Readonly<Record<VolumeKey, number>>;
  /** The interface's integer scale, or chosen from the window ('auto'). */
  readonly uiScale: number | 'auto';
  readonly motion: MotionSetting;
  /** Keys chosen by the player, per action (physical codes); actions not listed keep their defaults. */
  readonly bindings: Readonly<Partial<Record<Action, readonly string[]>>>;
}

export const DEFAULT_SETTINGS: Settings = {
  v: 1,
  volumes: { master: 0.8, music: 0.5, sfx: 0.8, ambience: 0.6, ui: 0.6 },
  uiScale: 'auto',
  motion: 'system',
  bindings: {},
};

const STORAGE_KEY = 'thelessia.settings';
const CODE = /^[A-Za-z0-9]{1,24}$/;

/** A stored value, made safe: each part checked, anything wrong replaced by its default. */
export function parseSettings(raw: unknown, actions: readonly Action[]): Settings {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_SETTINGS;
  const value = raw as Record<string, unknown>;
  const volumes = { ...DEFAULT_SETTINGS.volumes };
  const stored = typeof value['volumes'] === 'object' && value['volumes'] !== null ? value['volumes'] : {};
  for (const key of VOLUME_KEYS) {
    const v = (stored as Record<string, unknown>)[key];
    if (typeof v === 'number' && Number.isFinite(v)) volumes[key] = Math.round(Math.min(1, Math.max(0, v)) * 10) / 10;
  }
  const uiScale = value['uiScale'];
  const motion = value['motion'];
  const bindings: Partial<Record<Action, readonly string[]>> = {};
  const storedBindings = typeof value['bindings'] === 'object' && value['bindings'] !== null ? value['bindings'] : {};
  for (const action of actions) {
    const codes = (storedBindings as Record<string, unknown>)[action];
    if (
      Array.isArray(codes) &&
      codes.length > 0 &&
      codes.length <= 3 &&
      codes.every((c) => typeof c === 'string' && CODE.test(c))
    )
      bindings[action] = codes as string[];
  }
  return {
    v: 1,
    volumes,
    uiScale:
      typeof uiScale === 'number' && Number.isInteger(uiScale) && uiScale >= 1 && uiScale <= 8 ? uiScale : 'auto',
    motion: MOTION_SETTINGS.includes(motion as MotionSetting) ? (motion as MotionSetting) : 'system',
    bindings,
  };
}

type Listener = (settings: Settings) => void;

/** The settings of this browser: read once, saved on every change, listened to by whoever applies them. */
export class SettingsStore {
  #current: Settings;
  readonly #listeners = new Set<Listener>();
  readonly #storage: Storage | undefined;

  constructor(actions: readonly Action[], storage: Storage | undefined = safeStorage()) {
    this.#storage = storage;
    let stored: unknown;
    try {
      const text = storage?.getItem(STORAGE_KEY);
      stored = text ? JSON.parse(text) : null;
    } catch {
      stored = null; // unreadable: the defaults
    }
    this.#current = parseSettings(stored, actions);
  }

  get current(): Settings {
    return this.#current;
  }

  update(change: Partial<Omit<Settings, 'v'>>): void {
    this.#current = { ...this.#current, ...change };
    try {
      this.#storage?.setItem(STORAGE_KEY, JSON.stringify(this.#current));
    } catch {
      // storage full or blocked: kept for this session
    }
    for (const listener of this.#listeners) listener(this.#current);
  }

  /** Called now and on every change. Returns a function that stops listening. */
  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    listener(this.#current);
    return () => this.#listeners.delete(listener);
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

let shared: SettingsStore | undefined;
const systemReduced = typeof window === 'undefined' ? undefined : window.matchMedia('(prefers-reduced-motion: reduce)');

/** The settings of the game, shared by every part of the client (created at start, main.ts). */
export function useSettings(store?: SettingsStore): SettingsStore | undefined {
  if (store) shared = store;
  return shared;
}

/** Whether visual effects are reduced now: the player's choice, or the system's when left to it. */
export function motionReduced(): boolean {
  const choice = shared?.current.motion ?? 'system';
  return choice === 'reduced' || (choice === 'system' && (systemReduced?.matches ?? false));
}
