// The letters (phase 5, lot 5.5): short chains of optional goals that guide the first sessions (CLAUDE.md §6),
// without any delay, daily task or obligation. Pure: the server counts what it applied itself (the same events
// as experience, lot 5.1), in the same step as the request, so nothing counts twice; the reward is received
// once, by a request of its own. The quests are content (quests.json).
import { addItem, type CharacterDocument, roomFor, type Slot, type Stack } from './inventory.ts';
import { balanceAfter } from './ledger.ts';
import { covers, type Progress, type ProgressEvent, type ProgressKind, type QuestState } from './progress.ts';

export interface QuestRule {
  readonly id: string;
  /** The letter that comes before it: this one arrives once that one's reward is received. */
  readonly after?: string | undefined;
  readonly goal: { readonly on: ProgressKind; readonly of?: string | undefined; readonly count: number };
  readonly reward: readonly Stack[];
  /** Solins given with the reward (lot 6.5). */
  readonly solins?: number | undefined;
}

export const emptyQuests = (): QuestState => ({ done: [], counts: {} });

/** The letters a character has open: not done, and whatever comes before them done. */
export function openQuests<Q extends QuestRule>(state: QuestState | undefined, quests: readonly Q[]): Q[] {
  const done = new Set(state?.done ?? []);
  return quests.filter((q) => !done.has(q.id) && (q.after === undefined || done.has(q.after)));
}

/** Whether an open letter's goal is reached: its reward may be received. */
export const isReady = (state: QuestState | undefined, quest: QuestRule): boolean =>
  (state?.counts[quest.id] ?? 0) >= quest.goal.count;

/** Counts events towards the open letters; says which ones this made ready. */
export function advanceQuests(
  progress: Progress,
  events: readonly ProgressEvent[],
  quests: readonly QuestRule[],
): { progress: Progress; ready: string[] } {
  const state = progress.quests ?? emptyQuests();
  const counts = { ...state.counts };
  const ready: string[] = [];
  for (const quest of openQuests(state, quests)) {
    const before = counts[quest.id] ?? 0;
    if (before >= quest.goal.count) continue;
    let gained = 0;
    for (const event of events)
      if (event.on === quest.goal.on && covers(quest.goal.of, event.of))
        gained += Math.max(1, Math.floor(event.times ?? 1));
    if (gained === 0) continue;
    const after = Math.min(quest.goal.count, before + gained);
    counts[quest.id] = after;
    if (after >= quest.goal.count) ready.push(quest.id);
  }
  return changed(progress, state, counts)
    ? { progress: { ...progress, quests: { ...state, counts } }, ready }
    : { progress, ready };
}

const changed = (progress: Progress, state: QuestState, counts: Record<string, number>): boolean =>
  progress.quests === undefined
    ? Object.keys(counts).length > 0
    : Object.entries(counts).some(([id, n]) => state.counts[id] !== n);

export type ClaimOutcome = 'claimed' | 'not-ready' | 'inventory-full' | 'too-rich' | 'invalid';

/** Client → server: receive the reward of a letter whose goal is reached. */
export interface ClaimRequest {
  readonly id: string;
  readonly quest: string;
}

/** Receives a letter's reward: whole into the bag, or not at all; the letter is then done, never twice. */
export function claimQuest(
  character: CharacterDocument,
  quest: QuestRule | undefined,
  quests: readonly QuestRule[],
  stackSize: (item: string) => number | undefined,
): { outcome: ClaimOutcome; slots?: Slot[]; progress?: Progress; gained?: readonly Stack[]; solins?: number } {
  const state = character.progress.quests;
  if (!quest || !openQuests(state, quests).some((q) => q.id === quest.id)) return { outcome: 'invalid' };
  if (!isReady(state, quest)) return { outcome: 'not-ready' };
  let slots: Slot[] = [...character.slots];
  for (const stack of quest.reward) {
    const size = stackSize(stack.item) ?? 1;
    if (roomFor(slots, stack.item, size) < stack.qty) return { outcome: 'inventory-full' };
    slots = addItem(slots, stack.item, stack.qty, size).slots;
  }
  // Its Solins (lot 6.5) arrive with the items, or nothing does.
  if (quest.solins && balanceAfter(character.solins ?? 0, quest.solins) === undefined) return { outcome: 'too-rich' };
  const { [quest.id]: _counted, ...counts } = state?.counts ?? {};
  return {
    outcome: 'claimed',
    ...(quest.solins ? { solins: quest.solins } : {}),
    slots,
    gained: quest.reward,
    progress: { ...character.progress, quests: { done: [...(state?.done ?? []), quest.id], counts } },
  };
}

/** Parses a claim request sent by a client; undefined when malformed. */
export function parseClaimRequest(raw: unknown): ClaimRequest | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { id, quest } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || id.length < 8 || id.length > 64) return undefined;
  if (typeof quest !== 'string' || !/^quest\.[a-z0-9.-]{1,60}$/.test(quest)) return undefined;
  return { id, quest };
}
