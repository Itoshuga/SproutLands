// Names chosen by players (character, island). They are drawn with the game's bitmap fonts, so their
// alphabet is limited to what every font can draw (a client test checks it), and normalized so that two
// names that look the same are the same. Moderation of the words themselves comes with phase 8.

export const NAME_LIMITS = {
  character: { min: 2, max: 16 },
  island: { min: 2, max: 24 },
} as const;
export type NameKind = keyof typeof NAME_LIMITS;

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸàâäçéèêëîïôöùûüÿŒœÆæ';
const PUNCTUATION = "' -";
/** Every character a name may hold. */
export const NAME_ALPHABET = `${LETTERS}0123456789${PUNCTUATION}`;

export type NameProblem = 'too-short' | 'too-long' | 'characters' | 'format';

/** NFC, typographic apostrophe → ', any run of whitespace → one space, trimmed. */
export function normalizeName(raw: string): string {
  return raw.normalize('NFC').replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();
}

/** The first problem of a name (after normalization), or null when it is acceptable. */
export function nameProblem(kind: NameKind, raw: string): NameProblem | null {
  const name = normalizeName(raw);
  const length = [...name].length;
  if (length < NAME_LIMITS[kind].min) return 'too-short';
  if (length > NAME_LIMITS[kind].max) return 'too-long';
  if ([...name].some((ch) => !NAME_ALPHABET.includes(ch))) return 'characters';
  // At least one letter; no punctuation at either end; no repeated punctuation ("--", "''", "- ").
  if (![...name].some((ch) => LETTERS.includes(ch))) return 'format';
  if (/^['-]|['-]$/.test(name) || /['-][' -]|[' ]['-]/.test(name)) return 'format';
  return null;
}
