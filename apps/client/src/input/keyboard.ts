// Abstract game actions read from the keyboard (lot 2.5). Keys are bound by their PHYSICAL position
// (KeyboardEvent.code), so the same keys sit under the left hand on every layout: ZQSD on AZERTY, WASD on
// QWERTY, and the arrows everywhere. Bindings are data, ready for remapping and for a gamepad source.
import type { MoveInput } from '@cozy/shared';

export type Action =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'run'
  | 'use'
  | 'bag'
  | 'journal'
  | 'skills'
  | 'letters'
  | 'achievements'
  | 'wardrobe'
  | 'build'
  | 'take'
  | 'turn'
  | 'cancel'
  | 'slot1'
  | 'slot2'
  | 'slot3'
  | 'slot4'
  | 'slot5'
  | 'slot6'
  | 'slot7'
  | 'slot8';

/** The toolbar slot actions, in order. */
export const SLOT_ACTIONS = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6', 'slot7', 'slot8'] as const;

export type Bindings = Readonly<Record<Action, readonly string[]>>;

export const DEFAULT_BINDINGS: Bindings = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  run: ['ShiftLeft', 'ShiftRight'],
  use: ['KeyE', 'Space'],
  // I and B: the same keys on AZERTY and QWERTY; Tab stays with keyboard navigation.
  bag: ['KeyI', 'KeyB'],
  // The collection journal (lot 5.2): J, at the same place on AZERTY and QWERTY.
  journal: ['KeyJ'],
  // The skills (lot 5.3): K, at the same place on AZERTY and QWERTY.
  skills: ['KeyK'],
  // The letters (lot 5.5): L, at the same place on AZERTY and QWERTY.
  letters: ['KeyL'],
  // Achievements and titles (lot 5.6): U, at the same place on AZERTY and QWERTY.
  achievements: ['KeyU'],
  // The wardrobe (lot 5.8b): O, at the same place on AZERTY and QWERTY.
  wardrobe: ['KeyO'],
  // Build mode (lot 4.4): C ("construire") and X sit at the same place on AZERTY and QWERTY.
  build: ['KeyC'],
  take: ['KeyX', 'Delete'],
  // Turning (lot 4.5): R, at the same place on AZERTY and QWERTY.
  turn: ['KeyR'],
  cancel: ['Escape'],
  slot1: ['Digit1', 'Numpad1'],
  slot2: ['Digit2', 'Numpad2'],
  slot3: ['Digit3', 'Numpad3'],
  slot4: ['Digit4', 'Numpad4'],
  slot5: ['Digit5', 'Numpad5'],
  slot6: ['Digit6', 'Numpad6'],
  slot7: ['Digit7', 'Numpad7'],
  slot8: ['Digit8', 'Numpad8'],
};

/** Every action, in the order the settings list them. */
export const ACTIONS = Object.keys(DEFAULT_BINDINGS) as Action[];

/** The defaults, with the keys the player chose instead (lot 3.8). */
export function effectiveBindings(chosen: Readonly<Partial<Record<Action, readonly string[]>>>): Bindings {
  return { ...DEFAULT_BINDINGS, ...chosen };
}

/** Whether keys typed in this element belong to it (a name field) rather than to the game. */
const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

export class Keyboard {
  readonly #held = new Set<string>();
  readonly #presses = new Map<Action, Set<() => void>>();
  #bindings: Bindings;
  #codes: ReadonlySet<string>;
  readonly #down = (event: KeyboardEvent): void => {
    if (isTyping(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
    // A focused interface button keeps Space and Enter: they activate it (keyboard accessibility).
    if (event.target instanceof HTMLButtonElement && (event.code === 'Space' || event.code === 'Enter')) return;
    if (!this.#codes.has(event.code)) return;
    this.#held.add(event.code);
    event.preventDefault(); // the arrows and Space must not scroll the page
    if (event.repeat) return;
    for (const [action, listeners] of this.#presses) {
      if (this.#bindings[action].includes(event.code)) for (const listener of listeners) listener();
    }
  };
  readonly #up = (event: KeyboardEvent): void => {
    this.#held.delete(event.code);
  };
  /** A key released while the window had no focus never sends keyup: forget everything on blur. */
  readonly #release = (): void => this.#held.clear();

  constructor(bindings: Bindings = DEFAULT_BINDINGS) {
    this.#bindings = bindings;
    this.#codes = new Set(Object.values(bindings).flat());
    window.addEventListener('keydown', this.#down);
    window.addEventListener('keyup', this.#up);
    window.addEventListener('blur', this.#release);
    document.addEventListener('visibilitychange', this.#release);
  }

  /** New bindings (the settings changed): keys held are let go. */
  setBindings(bindings: Bindings): void {
    this.#bindings = bindings;
    this.#codes = new Set(Object.values(bindings).flat());
    this.#held.clear();
  }

  /** Calls `listener` each time a key bound to `action` goes down (not on key repeat). */
  onPress(action: Action, listener: () => void): () => void {
    const listeners = this.#presses.get(action) ?? new Set();
    listeners.add(listener);
    this.#presses.set(action, listeners);
    return () => listeners.delete(listener);
  }

  pressed(action: Action): boolean {
    return this.#bindings[action].some((code) => this.#held.has(code));
  }

  /** The movement asked for now; opposite directions cancel out. */
  moveInput(): MoveInput {
    const axis = (minus: Action, plus: Action): -1 | 0 | 1 =>
      ((this.pressed(plus) ? 1 : 0) - (this.pressed(minus) ? 1 : 0)) as -1 | 0 | 1;
    return { dx: axis('left', 'right'), dy: axis('up', 'down'), run: this.pressed('run') };
  }

  destroy(): void {
    window.removeEventListener('keydown', this.#down);
    window.removeEventListener('keyup', this.#up);
    window.removeEventListener('blur', this.#release);
    document.removeEventListener('visibilitychange', this.#release);
    this.#held.clear();
  }
}
