// The letters (lot 5.5): goals counted from what the server applied, chains that open one letter after another,
// a reward received whole and once.
import { describe, expect, it } from 'vitest';
import {
  advanceQuests,
  type CharacterDocument,
  claimQuest,
  emptyProgress,
  emptySlots,
  INVENTORY_SLOTS,
  openQuests,
  parseClaimRequest,
  type QuestRule,
  validateProgress,
} from '../src/index.ts';

const QUESTS: QuestRule[] = [
  { id: 'quest.a', goal: { on: 'tilled', count: 2 }, reward: [{ item: 'item.seed', qty: 3 }] },
  {
    id: 'quest.b',
    after: 'quest.a',
    goal: { on: 'gathered', of: 'crop.*', count: 1 },
    reward: [{ item: 'item.seed', qty: 1 }],
  },
  { id: 'quest.c', goal: { on: 'crafted', of: 'recipe.planks', count: 3 }, reward: [{ item: 'item.box', qty: 1 }] },
];
const size = (item: string) => (item === 'item.box' ? 1 : 99);
const character = (progress = emptyProgress(), slots = emptySlots()): CharacterDocument => ({
  v: 3,
  slots,
  recent: [],
  progress,
});

describe('letters', () => {
  it('opens the first letter of each chain, the next one only once the one before is done', () => {
    expect(openQuests(undefined, QUESTS).map((q) => q.id)).toEqual(['quest.a', 'quest.c']);
    expect(openQuests({ done: ['quest.a'], counts: {} }, QUESTS).map((q) => q.id)).toEqual(['quest.b', 'quest.c']);
  });

  it('counts only matching events of open letters, never past the goal, and says when one is ready', () => {
    const first = advanceQuests(emptyProgress(), [{ on: 'tilled' }, { on: 'gathered', of: 'crop.wheat' }], QUESTS);
    expect(first.progress.quests).toEqual({ done: [], counts: { 'quest.a': 1 } });
    expect(first.ready).toEqual([]);
    const second = advanceQuests(
      first.progress,
      [{ on: 'tilled' }, { on: 'tilled' }, { on: 'crafted', of: 'recipe.planks', times: 5 }],
      QUESTS,
    );
    expect(second.progress.quests?.counts).toEqual({ 'quest.a': 2, 'quest.c': 3 });
    expect(second.ready).toEqual(['quest.a', 'quest.c']);
    expect(advanceQuests(emptyProgress(), [{ on: 'watered' }], QUESTS)).toEqual({
      progress: emptyProgress(),
      ready: [],
    });
  });

  it('gives the reward whole and once, then opens the next letter', () => {
    const ready = { ...emptyProgress(), quests: { done: [], counts: { 'quest.a': 2, 'quest.c': 1 } } };
    expect(claimQuest(character(ready), QUESTS[2], QUESTS, size)).toEqual({ outcome: 'not-ready' });
    const claimed = claimQuest(character(ready), QUESTS[0], QUESTS, size);
    expect(claimed).toMatchObject({ outcome: 'claimed', gained: [{ item: 'item.seed', qty: 3 }] });
    expect(claimed.progress?.quests).toEqual({ done: ['quest.a'], counts: { 'quest.c': 1 } });
    expect(validateProgress(claimed.progress!)).toEqual([]);
    const after = character(claimed.progress, claimed.slots);
    expect(claimQuest(after, QUESTS[0], QUESTS, size)).toEqual({ outcome: 'invalid' }); // done already
    expect(openQuests(after.progress.quests, QUESTS).map((q) => q.id)).toEqual(['quest.b', 'quest.c']);
  });

  it('keeps the letter open when its reward does not fit, taking nothing', () => {
    const full = emptySlots().map(() => ({ item: 'item.box', qty: 1 }));
    expect(full).toHaveLength(INVENTORY_SLOTS);
    const ready = { ...emptyProgress(), quests: { done: [], counts: { 'quest.a': 2 } } };
    expect(claimQuest(character(ready, full), QUESTS[0], QUESTS, size)).toEqual({ outcome: 'inventory-full' });
  });

  it('reads a claim request only when well formed', () => {
    expect(parseClaimRequest({ id: 'request-0001', quest: 'quest.farm.till' })).toEqual({
      id: 'request-0001',
      quest: 'quest.farm.till',
    });
    expect(parseClaimRequest({ id: 'r', quest: 'quest.a' })).toBeUndefined();
    expect(parseClaimRequest({ id: 'request-0001', quest: 'recipe.planks' })).toBeUndefined();
  });
});
