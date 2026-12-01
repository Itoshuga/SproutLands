// What a key is called, for the player (lot 3.8): the letter printed on their key where the browser exposes
// the layout (Chromium), otherwise a name from its physical position. Bindings are physical codes
// (keyboard.ts): KeyW is Z on an AZERTY keyboard, and says so.
interface LayoutMap {
  get(code: string): string | undefined;
}
interface KeyboardApi {
  getLayoutMap(): Promise<LayoutMap>;
}

let layout: LayoutMap | undefined;

/** Reads the keyboard layout once (where the browser allows it); names are right once it resolves. */
export function loadKeyboardLayout(): Promise<void> {
  const api = (navigator as { keyboard?: KeyboardApi }).keyboard;
  return (api?.getLayoutMap() ?? Promise.resolve(undefined))
    .then((map) => {
      layout = map;
    })
    .catch(() => undefined);
}

const NAMES: Readonly<Record<string, string>> = {
  ArrowUp: 'Flèche haut',
  ArrowDown: 'Flèche bas',
  ArrowLeft: 'Flèche gauche',
  ArrowRight: 'Flèche droite',
  ShiftLeft: 'Maj gauche',
  ShiftRight: 'Maj droite',
  ControlLeft: 'Ctrl gauche',
  ControlRight: 'Ctrl droite',
  AltLeft: 'Alt',
  Space: 'Espace',
  Escape: 'Échap',
  Enter: 'Entrée',
  Backspace: 'Retour arrière',
  Tab: 'Tab',
  CapsLock: 'Verr. maj',
};

export function keyName(code: string): string {
  const printed = layout?.get(code);
  if (printed && printed.trim()) return printed.toUpperCase();
  if (NAMES[code]) return NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Pavé ${code.slice(6)}`;
  return code;
}
