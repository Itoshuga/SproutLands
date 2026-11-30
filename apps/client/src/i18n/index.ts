// Interface strings (French first). Game content names live in @cozy/content; these are the menus'.
import fr from './fr.json' with { type: 'json' };

export type MessageKey = keyof typeof fr;
export const MESSAGES: Readonly<Record<MessageKey, string>> = fr;

/** The message, with `{name}` placeholders replaced. */
export function t(key: MessageKey, params: Readonly<Record<string, string>> = {}): string {
  return MESSAGES[key].replace(/\{(\w+)\}/g, (match, name: string) => params[name] ?? match);
}
