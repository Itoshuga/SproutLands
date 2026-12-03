// A synthetic solo player (lot 5.9): what one player alone can reach with the real content, and how many
// actions it takes. Pure and deterministic: it reads the rules (resources that grow back, crops, recipes,
// letters, skills), never the world's luck: a drop that may come (max > 0) comes once repeated; bonuses never count.
// Development only: the content check and its tests run it; nothing of the game depends on it.
import {
  type AchievementNeed,
  covers,
  isAchieved,
  type Progress,
  type ProgressEvent,
  type ProgressKind,
} from '@cozy/shared';
import type { Content } from './validate.ts';

/** Something a player can do again and again: its events, and the items it yields (at their minimum). */
interface Activity {
  readonly name: string;
  readonly events: readonly ProgressEvent[];
  /** Items it needs held (consumed) and items it gives. */
  readonly takes: readonly string[];
  readonly gives: readonly string[];
  /** Items it needs held, not consumed (a tool). */
  readonly uses: readonly string[];
  /** Its unlock, for a recipe. */
  readonly unlock?: { skill: string; level: number } | { collection: string } | undefined;
  /** How many player actions it takes (hits, taps), for the counts. */
  readonly actions: number;
}

const TOOL_OF = { axe: 'item.axe', pickaxe: 'item.pickaxe', hand: undefined } as const;

/** Every repeatable activity of the content: resources that grow back, crops, recipes, placing. */
export function activities(content: Content): Activity[] {
  const found: Activity[] = [];
  const onIsland = new Set(
    [...content.modules.values(), ...content.extensions.values()].flatMap((m) => m.resources.map((r) => r.def)),
  );
  for (const resource of content.resources.values()) {
    const harvest = resource.harvest;
    if (!harvest || !onIsland.has(resource.id) || harvest.regrowMs === undefined) continue;
    const tool = TOOL_OF[harvest.tool];
    const hits = Array.from({ length: harvest.hits - 1 }, () => ({ on: 'hit' as const, of: resource.id }));
    found.push({
      name: resource.id,
      events: [...hits, { on: 'gathered', of: resource.id }],
      takes: [],
      gives: [...harvest.drops.map((d) => d.item), ...(harvest.fruit ? [harvest.fruit.item] : [])],
      uses: tool ? [tool] : [],
      actions: harvest.hits,
    });
  }
  for (const crop of content.crops.values())
    found.push({
      name: crop.id,
      events: [
        { on: 'tilled' },
        { on: 'planted', of: crop.id },
        ...(crop.needsWater ? [{ on: 'watered' as const }] : []),
        { on: 'gathered', of: crop.id },
      ],
      takes: [crop.seedItem],
      gives: [crop.produce.item],
      uses: ['item.hoe', ...(crop.needsWater ? ['item.watering-can'] : [])],
      actions: crop.needsWater ? 4 : 3,
    });
  for (const recipe of content.recipes.values())
    found.push({
      name: recipe.id,
      events: [{ on: 'crafted', of: recipe.id }],
      takes: recipe.inputs.map((s) => s.item),
      gives: recipe.outputs.map((s) => s.item),
      uses: [],
      unlock: recipe.unlock,
      actions: 1,
    });
  for (const object of content.objects.values())
    found.push({
      name: object.id,
      events: [{ on: 'placed', of: object.id }],
      takes: [],
      gives: [],
      uses: [object.item],
      actions: 1,
    });
  return found;
}

export interface SoloReach {
  /** Items the player can come to hold. */
  readonly items: ReadonlySet<string>;
  /** Kinds of event (with their subject) the player can bring about. */
  readonly events: readonly ProgressEvent[];
  /** The highest level of each skill the player can reach (all of them when a source is repeatable). */
  readonly levels: ReadonlyMap<string, number>;
  readonly pages: ReadonlySet<string>;
  readonly letters: ReadonlySet<string>;
}

/**
 * What a solo player starting with `held` can reach, by repeating activities: a fixed point. The letters
 * give their rewards once, so they count only when `letters` is true.
 */
export function soloReach(content: Content, held: readonly string[], letters: boolean): SoloReach {
  const all = activities(content);
  const items = new Set(held);
  const events: ProgressEvent[] = [];
  const levels = new Map<string, number>();
  const pages = new Set<string>();
  const done = new Set<string>();
  const can = (kind: ProgressKind, of: string | undefined): boolean =>
    events.some((e) => e.on === kind && covers(of, e.of));
  for (let changed = true; changed;) {
    changed = false;
    for (const activity of all) {
      if (![...activity.takes, ...activity.uses].every((item) => items.has(item))) continue;
      if (activity.unlock) {
        const unlock = activity.unlock;
        const ok = 'skill' in unlock ? (levels.get(unlock.skill) ?? 0) >= unlock.level : pages.has(unlock.collection);
        if (!ok) continue;
      }
      for (const event of activity.events)
        if (!events.some((e) => e.on === event.on && e.of === event.of)) {
          events.push(event);
          changed = true;
        }
      for (const item of activity.gives)
        if (!items.has(item)) {
          items.add(item);
          changed = true;
        }
    }
    // A skill with a repeatable source reaches every level.
    for (const skill of content.skills.values())
      if (!levels.has(skill.id) && skill.sources.some((s) => can(s.on, s.of))) {
        levels.set(skill.id, skill.levels.length);
        changed = true;
      }
    for (const page of content.collections.values())
      if (!pages.has(page.id) && page.items.every((item) => items.has(item))) {
        pages.add(page.id);
        changed = true;
      }
    for (const quest of content.quests.values()) {
      if (done.has(quest.id) || (quest.after && !done.has(quest.after))) continue;
      if (!can(quest.goal.on, quest.goal.of)) continue;
      done.add(quest.id);
      changed = true;
      if (letters) for (const { item } of quest.reward) if (!items.has(item)) items.add(item);
    }
  }
  return { items, events, levels, pages, letters: done };
}

/** Whether a need of an achievement or a cosmetic is within a solo player's reach. */
export function needReached(content: Content, reach: SoloReach, need: AchievementNeed): boolean {
  const progress: Progress = {
    xp: Object.fromEntries(
      [...reach.levels].map(([id, level]) => [id, content.skills.get(id)?.levels[level - 1] ?? 0]),
    ),
    found: [...reach.items],
    quests: { done: [...reach.letters], counts: {} },
  };
  return isAchieved(need, progress, [...content.skills.values()], [...content.collections.values()]);
}

/** The best repeatable way to train a skill: experience per action, and actions to each milestone. */
export interface SkillPace {
  readonly skill: string;
  readonly best: string | undefined;
  readonly xpPerAction: number;
  /** Actions to reach level 1, 5 and the last level (Infinity when it has no repeatable source). */
  readonly actionsTo: Readonly<Record<'first' | 'fifth' | 'last', number>>;
}

export function skillPaces(content: Content, reach: SoloReach): SkillPace[] {
  const doable = activities(content).filter((a) =>
    a.events.every((e) => reach.events.some((r) => r.on === e.on && r.of === e.of)),
  );
  return [...content.skills.values()].map((skill) => {
    let best: { name: string; rate: number } | undefined;
    for (const activity of doable) {
      let xp = 0;
      for (const event of activity.events)
        for (const source of skill.sources) if (source.on === event.on && covers(source.of, event.of)) xp += source.xp;
      const rate = xp / activity.actions;
      if (xp > 0 && (!best || rate > best.rate)) best = { name: activity.name, rate };
    }
    const to = (level: number): number => {
      const need = skill.levels[level - 1];
      return best && need !== undefined ? Math.ceil(need / best.rate) : Number.POSITIVE_INFINITY;
    };
    return {
      skill: skill.id,
      best: best?.name,
      xpPerAction: best ? Math.round(best.rate * 100) / 100 : 0,
      actionsTo: { first: to(1), fifth: to(5), last: to(skill.levels.length) },
    };
  });
}
