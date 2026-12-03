// A character's own progression (phase 5, lot 5.1): experience in each skill and what they have found.
// Pure: the server alone applies it, from the actions it applied itself (never from what a client declares),
// in the same step that records the request, so that an action sent again never counts twice. The skills
// and what feeds them are content (skills.json); a skill's level is read from its experience.
import { isLook, type Look } from './looks.ts';

/** What happened that may give experience: an outcome the server applied, and what it was applied to. */
export interface ProgressEvent {
  readonly on: ProgressKind;
  /** The content id acted on (a resource, a crop, a recipe), when there is one. */
  readonly of?: string | undefined;
  /** How many times at once (a craft made several times); 1 by default. */
  readonly times?: number | undefined;
}

export const PROGRESS_KINDS = ['gathered', 'hit', 'tilled', 'planted', 'watered', 'crafted', 'placed'] as const;
export type ProgressKind = (typeof PROGRESS_KINDS)[number];

/** A skill as the content describes it. */
export interface SkillRule {
  readonly id: string;
  /** The experience needed to reach each level, from level 1, rising. */
  readonly levels: readonly number[];
  /** What gives experience: an event, only for subjects matching `of` when given (an id, or a prefix ending "*"). */
  readonly sources: readonly { readonly on: ProgressKind; readonly of?: string | undefined; readonly xp: number }[];
  /**
   * Bonuses earned by playing (lot 5.3), every 5 levels: from `level` on, a `chance` in [0, 1] of one more of
   * what an event of this kind gives (a harvest, a craft). Never sold (CLAUDE.md §7).
   */
  readonly perks?: readonly SkillPerk[] | undefined;
}

export interface SkillPerk {
  readonly level: number;
  readonly on: 'gathered' | 'crafted';
  readonly of?: string | undefined;
  readonly chance: number;
}

/**
 * The chance of one more for an event, from the bonuses the character has reached: the best one of each
 * skill, and the skills together never past 1.
 */
export function bonusChance(progress: Progress, skills: readonly SkillRule[], event: ProgressEvent): number {
  let chance = 0;
  for (const skill of skills) {
    const level = levelOf(progress.xp[skill.id] ?? 0, skill.levels);
    let best = 0;
    for (const perk of skill.perks ?? [])
      if (perk.level <= level && perk.on === event.on && covers(perk.of, event.of)) best = Math.max(best, perk.chance);
    chance += best;
  }
  return Math.min(1, chance);
}

export interface Progress {
  /** Experience by skill; a skill never practised is absent. */
  readonly xp: Readonly<Record<string, number>>;
  /** Items the character has held at least once, in the order found (the collection, lot 5.2). */
  readonly found: readonly string[];
  /** The letters (quests, lot 5.5); none yet in a document from before them. */
  readonly quests?: QuestState | undefined;
  /** The achievement whose title the character wears (lot 5.6); none when absent. */
  readonly title?: string | undefined;
  /** The look the character chose in the wardrobe (lot 5.8b); the first look when absent. */
  readonly look?: Look | undefined;
}

/** Where a character stands in the quests: those done (reward received), and the count of each open one. */
export interface QuestState {
  readonly done: readonly string[];
  readonly counts: Readonly<Record<string, number>>;
}

/** At most this many things found: far above the content, so that nothing can grow a document without end. */
export const MAX_FOUND = 2_000;

export const emptyProgress = (): Progress => ({ xp: {}, found: [] });

/** The level of a skill from its experience: how many levels it has reached (0 to levels.length). */
export const levelOf = (xp: number, levels: readonly number[]): number => levels.filter((need) => xp >= need).length;

/** Whether a source's `of` covers a subject: the same id, or a prefix ending "*". */
export const covers = (of: string | undefined, subject: string | undefined): boolean =>
  of === undefined ||
  (subject !== undefined && (of.endsWith('*') ? subject.startsWith(of.slice(0, -1)) : of === subject));

export interface SkillChange {
  readonly skill: string;
  readonly xp: number;
  /** The level now, and whether this change reached it. */
  readonly level: number;
  readonly levelled: boolean;
}

/** Experience from events, every matching source of every skill once per event. */
export function awardProgress(
  progress: Progress,
  events: readonly ProgressEvent[],
  skills: readonly SkillRule[],
): { progress: Progress; changes: SkillChange[] } {
  const xp = { ...progress.xp };
  const changes: SkillChange[] = [];
  for (const skill of skills) {
    let gained = 0;
    for (const event of events) {
      const times = Math.max(1, Math.floor(event.times ?? 1));
      for (const source of skill.sources)
        if (source.on === event.on && covers(source.of, event.of)) gained += source.xp * times;
    }
    if (gained === 0) continue;
    const before = xp[skill.id] ?? 0;
    const after = before + gained;
    xp[skill.id] = after;
    const level = levelOf(after, skill.levels);
    changes.push({ skill: skill.id, xp: gained, level, levelled: level > levelOf(before, skill.levels) });
  }
  return { progress: changes.length > 0 ? { ...progress, xp } : progress, changes };
}

/** Items held for the first time: added to what the character has found. */
export function discover(progress: Progress, items: readonly string[]): { progress: Progress; found: string[] } {
  const known = new Set(progress.found);
  const found: string[] = [];
  for (const item of items) {
    if (known.has(item) || progress.found.length + found.length >= MAX_FOUND) continue;
    known.add(item);
    found.push(item);
  }
  return { progress: found.length > 0 ? { ...progress, found: [...progress.found, ...found] } : progress, found };
}

/** What is wrong with a stored progression (empty when valid). */
export function validateProgress(progress: Progress): string[] {
  const problems: string[] = [];
  if (typeof progress !== 'object' || progress === null) return ['invalid progress'];
  if (typeof progress.xp !== 'object' || progress.xp === null || Array.isArray(progress.xp))
    problems.push('invalid experience');
  else
    for (const [skill, xp] of Object.entries(progress.xp))
      if (!(Number.isSafeInteger(xp) && xp >= 0)) problems.push(`invalid experience in ${skill}`);
  if (progress.title !== undefined && (typeof progress.title !== 'string' || progress.title.length > 80))
    problems.push('invalid title');
  if (progress.look !== undefined && !isLook(progress.look)) problems.push('invalid look');
  if (progress.quests !== undefined) {
    const q = progress.quests;
    if (
      typeof q !== 'object' ||
      q === null ||
      !Array.isArray(q.done) ||
      typeof q.counts !== 'object' ||
      q.counts === null
    )
      problems.push('invalid quests');
    else if (
      Object.values(q.counts).some((n) => !(Number.isSafeInteger(n) && n >= 0)) ||
      new Set(q.done).size !== q.done.length
    )
      problems.push('invalid quest counts');
  }
  if (!Array.isArray(progress.found) || progress.found.length > MAX_FOUND) problems.push('invalid things found');
  else if (new Set(progress.found).size !== progress.found.length || progress.found.some((f) => typeof f !== 'string'))
    problems.push('things found twice or not named');
  return problems;
}

/** A page of the collection as the rules need it. */
export interface CollectionRule {
  readonly id: string;
  readonly items: readonly string[];
}

/** Whether a character has unlocked a recipe's condition (lot 5.4): a skill level reached, a page completed. */
export function isUnlocked(
  unlock: { readonly skill: string; readonly level: number } | { readonly collection: string },
  progress: Progress,
  skills: readonly SkillRule[],
  pages: readonly CollectionRule[],
): boolean {
  if ('skill' in unlock) {
    const skill = skills.find((s) => s.id === unlock.skill);
    return skill !== undefined && levelOf(progress.xp[skill.id] ?? 0, skill.levels) >= unlock.level;
  }
  const page = pages.find((p) => p.id === unlock.collection);
  const found = new Set(progress.found);
  return page !== undefined && page.items.every((item) => found.has(item));
}
