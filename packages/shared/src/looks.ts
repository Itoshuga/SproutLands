// The look of a character (phase 5, lot 5.8b): fur, collar and hat, chosen in the wardrobe among the free
// cosmetics the character has earned by playing. The catalogue is content (cosmetics.json); each cosmetic is
// earned like an achievement (a skill level, a page completed, things found, letters done), read from the
// progression the server keeps. The server alone accepts a look (never what a client declares), and a look
// changes nothing but pixels: no collision, no yield (CLAUDE.md §7). Paid looks, later, will be entitlements
// apart from this (data model §2.5).
import { type AchievementNeed, isAchieved } from './achievements.ts';
import type { CollectionRule, Progress, SkillRule } from './progress.ts';

/** Every value of each family the game can draw, the first being the one every character starts with. */
export const LOOK_VALUES = {
  fur: ['cream', 'peach', 'grey', 'cocoa'],
  collar: ['purple', 'red', 'green', 'blue'],
  hat: ['none', 'straw', 'bow', 'flower'],
} as const;

export type LookFamily = keyof typeof LOOK_VALUES;
export const LOOK_FAMILIES = Object.keys(LOOK_VALUES) as LookFamily[];

export interface Look {
  readonly fur: (typeof LOOK_VALUES.fur)[number];
  readonly collar: (typeof LOOK_VALUES.collar)[number];
  readonly hat: (typeof LOOK_VALUES.hat)[number];
}

export const DEFAULT_LOOK: Look = { fur: 'cream', collar: 'purple', hat: 'none' };

/** A cosmetic of the catalogue: a value of a family, free from the start or earned by playing. */
export interface CosmeticRule {
  readonly id: string;
  readonly family: LookFamily;
  readonly value: string;
  readonly needs?: AchievementNeed | undefined;
}

const isValue = (family: LookFamily, value: unknown): boolean =>
  (LOOK_VALUES[family] as readonly unknown[]).includes(value);

/** Whether a character may wear a value: the first of its family always, another once its cosmetic is earned. */
export function mayWear(
  family: LookFamily,
  value: string,
  progress: Progress,
  catalogue: readonly CosmeticRule[],
  skills: readonly SkillRule[],
  pages: readonly CollectionRule[],
): boolean {
  if (value === DEFAULT_LOOK[family]) return true;
  const rule = catalogue.find((c) => c.family === family && c.value === value);
  return rule !== undefined && (!rule.needs || isAchieved(rule.needs, progress, skills, pages));
}

/** The look a character wears: what it chose, each part it may no longer wear back to the first of its family. */
export function wornLook(
  progress: Progress,
  catalogue: readonly CosmeticRule[],
  skills: readonly SkillRule[],
  pages: readonly CollectionRule[],
): Look {
  const chosen = progress.look ?? DEFAULT_LOOK;
  const part = <F extends LookFamily>(family: F): Look[F] =>
    mayWear(family, chosen[family], progress, catalogue, skills, pages) ? chosen[family] : DEFAULT_LOOK[family];
  return { fur: part('fur'), collar: part('collar'), hat: part('hat') };
}

export const isDefaultLook = (look: Look): boolean => LOOK_FAMILIES.every((f) => look[f] === DEFAULT_LOOK[f]);

/** Whether a stored look is one the game can draw. */
export const isLook = (raw: unknown): raw is Look =>
  typeof raw === 'object' &&
  raw !== null &&
  Object.keys(raw).length === LOOK_FAMILIES.length &&
  LOOK_FAMILIES.every((f) => isValue(f, (raw as Record<string, unknown>)[f]));

/** Client → server: wear a look. */
export const LOOK_MESSAGE = 'look';

/** Parses a look request sent by a client; undefined when malformed (whether it may be worn is the server's). */
export const parseLookRequest = (raw: unknown): Look | undefined =>
  isLook(raw) ? { fur: raw.fur, collar: raw.collar, hat: raw.hat } : undefined;

/** A look in the shared state of the island: "fur.collar.hat", empty for the first look. */
export const encodeLook = (look: Look): string => (isDefaultLook(look) ? '' : `${look.fur}.${look.collar}.${look.hat}`);

export function decodeLook(text: string): Look {
  const [fur, collar, hat] = text.split('.');
  const look = { fur, collar, hat };
  return isLook(look) ? look : DEFAULT_LOOK;
}
