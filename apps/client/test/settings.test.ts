import { describe, expect, it } from 'vitest';
import { ACTIONS, DEFAULT_BINDINGS, effectiveBindings } from '../src/input/keyboard.ts';
import { keyName } from '../src/input/key-names.ts';
import { uiScaleFor, uiScaleMax } from '../src/scales.ts';
import { DEFAULT_SETTINGS, parseSettings, SettingsStore } from '../src/settings.ts';

/** A Storage of a few lines, which may refuse to be read or written (private window, quota). */
function memoryStorage(initial: Record<string, string> = {}, broken: 'read' | 'write' | 'none' = 'none'): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => {
      if (broken === 'read') throw new Error('SecurityError');
      return data.get(k) ?? null;
    },
    setItem: (k, v) => {
      if (broken === 'write') throw new Error('QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k) => void data.delete(k),
  };
}

describe('parseSettings', () => {
  it('gives the defaults for nothing, or for something that is not settings', () => {
    for (const raw of [null, undefined, 3, 'x', []]) expect(parseSettings(raw, ACTIONS)).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values and replaces each wrong one by its default', () => {
    const parsed = parseSettings(
      {
        volumes: { master: 0.33, music: 7, sfx: -1, ambience: 'loud', ui: Number.NaN },
        uiScale: 3,
        motion: 'reduced',
        bindings: {
          up: ['KeyZ'],
          use: [],
          bag: ['<script>'],
          run: ['ShiftLeft', 'KeyA', 'KeyB', 'KeyC'],
          nope: ['KeyQ'],
        },
      },
      ACTIONS,
    );
    expect(parsed.volumes).toEqual({ master: 0.3, music: 1, sfx: 0, ambience: 0.6, ui: 0.6 });
    expect(parsed.uiScale).toBe(3);
    expect(parsed.motion).toBe('reduced');
    // Only "up" is a valid choice: empty, odd or too many keys, and unknown actions are dropped.
    expect(parsed.bindings).toEqual({ up: ['KeyZ'] });
  });

  it('refuses interface scales that are not small whole numbers', () => {
    for (const uiScale of [0, 2.5, 9, '2', -1]) expect(parseSettings({ uiScale }, ACTIONS).uiScale).toBe('auto');
    expect(parseSettings({ motion: 'wild' }, ACTIONS).motion).toBe('system');
  });
});

describe('SettingsStore', () => {
  it('saves every change and reads it back in a later session', () => {
    const storage = memoryStorage();
    const store = new SettingsStore(ACTIONS, storage);
    store.update({ uiScale: 2, volumes: { ...store.current.volumes, music: 0 } });
    const later = new SettingsStore(ACTIONS, storage);
    expect(later.current.uiScale).toBe(2);
    expect(later.current.volumes.music).toBe(0);
  });

  it('starts from the defaults when what is stored cannot be read or parsed', () => {
    expect(new SettingsStore(ACTIONS, memoryStorage({ 'thelessia.settings': '{not json' })).current).toEqual(
      DEFAULT_SETTINGS,
    );
    expect(new SettingsStore(ACTIONS, memoryStorage({}, 'read')).current).toEqual(DEFAULT_SETTINGS);
    expect(new SettingsStore(ACTIONS, undefined).current).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps a change for the session when storage refuses it, and tells its listeners', () => {
    const store = new SettingsStore(ACTIONS, memoryStorage({}, 'write'));
    const heard: unknown[] = [];
    const stop = store.subscribe((s) => heard.push(s.motion));
    store.update({ motion: 'full' });
    stop();
    store.update({ motion: 'reduced' });
    expect(store.current.motion).toBe('reduced');
    expect(heard).toEqual(['system', 'full']); // now, then the change; nothing after unsubscribing
  });
});

describe('key bindings', () => {
  it('replace the defaults only for the actions the player chose', () => {
    const bindings = effectiveBindings({ use: ['KeyF'] });
    expect(bindings.use).toEqual(['KeyF']);
    expect(bindings.up).toEqual(DEFAULT_BINDINGS.up);
  });

  it('are named from the key position when the layout is unknown', () => {
    expect(keyName('KeyW')).toBe('W');
    expect(keyName('Digit3')).toBe('3');
    expect(keyName('Space')).toBe('Espace');
    expect(keyName('ShiftLeft')).toBe('Maj gauche');
    expect(keyName('Numpad4')).toBe('Pavé 4');
  });
});

describe('interface size', () => {
  it('follows the window when automatic, and never exceeds what the window holds', () => {
    expect(uiScaleFor('auto', 1920, 1080)).toBe(3);
    expect(uiScaleFor(2, 1920, 1080)).toBe(2);
    expect(uiScaleMax(1920, 1080)).toBe(3); // 360 interface pixels of height: 1080 / 360
    expect(uiScaleFor(6, 1920, 1080)).toBe(3);
    expect(uiScaleFor(4, 2560, 1440)).toBe(4);
    expect(uiScaleFor(1, 800, 600)).toBe(1);
  });
});
