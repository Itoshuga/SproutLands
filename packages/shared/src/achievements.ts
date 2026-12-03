// Achievements and titles (phase 5, lot 5.6). An achievement is read from the progression the server keeps
// (skill levels, things found, pages completed, letters done): nothing new is counted, so nothing can count
// twice, and none asks to pay or to come back at a set hour. Each gives a free title the character may wear,
// seen by everyone above their name. The achievements are content (achievements.json).
import { type CollectionRule, levelOf, type Progress, type SkillRule } from './progress.ts';

export type AchievementNeed =
  | { readonly skill: string; readonly level: number }
  | { readonly found: number }
  | { readonly collection: string }
  | { readonly letters: number };

export interface AchievementRule {
  readonly id: string;
  readonly needs: AchievementNeed;
}

/** Whether a character's progression reaches an achievement. */
export function isAchieved(
  need: AchievementNeed,
  progress: Progress,
  skills: readonly SkillRule[],
  pages: readonly CollectionRule[],
): boolean {
  if ('skill' in need) {
    const skill = skills.find((s) => s.id === need.skill);
    return skill !== undefined && levelOf(progress.xp[skill.id] ?? 0, skill.levels) >= need.level;
  }
  if ('found' in need) return progress.found.length >= need.found;
  if ('letters' in need) return (progress.quests?.done.length ?? 0) >= need.letters;
  const page = pages.find((p) => p.id === need.collection);
  const found = new Set(progress.found);
  return page !== undefined && page.items.every((item) => found.has(item));
}

/** The achievements a character has reached, in the order of the content. */
export const achieved = (
  progress: Progress,
  rules: readonly AchievementRule[],
  skills: readonly SkillRule[],
  pages: readonly CollectionRule[],
): string[] => rules.filter((rule) => isAchieved(rule.needs, progress, skills, pages)).map((rule) => rule.id);

/** Client → server: wear the title of an achievement reached, or none. */
export interface TitleRequest {
  readonly title: string | null;
}

/** Parses a title request sent by a client; undefined when malformed. */
export function parseTitleRequest(raw: unknown): TitleRequest | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { title } = raw as Record<string, unknown>;
  if (title === null) return { title: null };
  return typeof title === 'string' && /^achievement\.[a-z0-9.-]{1,60}$/.test(title) ? { title } : undefined;
}
