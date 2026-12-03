// Extending the island (phase 4): the rules of extension.ts, plus the cost, taken from the bag of the
// character who extends, and its share in Solins (lot 6.5). Applied whole or not at all: the module and the
// payment go together.
import { extendIsland, type ExtensionRefusal, extensionRefusal, type ExtensionTemplate } from '../island/extension.ts';
import type { IslandDocument } from '../island/document.ts';
import { type CharacterDocument, countItem, removeItem, type Slot, type Stack } from '../inventory.ts';

export interface ExtendRequest {
  /** Unique per request, chosen by the client: a request sent again is recognised. */
  readonly id: string;
  readonly mx: number;
  readonly my: number;
}

export type ExtendOutcome = 'extended' | ExtensionRefusal | 'missing-inputs' | 'too-poor';

export interface ExtendContext {
  readonly island: IslandDocument;
  readonly character: CharacterDocument;
  /** What this extension costs (the content's price of the n-th module). */
  readonly cost: readonly Stack[];
  /** Its share in Solins (lot 6.5); none when absent. */
  readonly solins?: number | undefined;
  /** The template this place grows (templateFor). */
  readonly template: ExtensionTemplate;
  readonly newId: () => string;
}

export interface ExtendResult {
  readonly outcome: ExtendOutcome;
  readonly island?: IslandDocument;
  readonly slots?: Slot[];
  readonly spent?: readonly Stack[];
}

export function extend(context: ExtendContext, request: ExtendRequest): ExtendResult {
  const refusal = extensionRefusal(context.island, request.mx, request.my);
  if (refusal) return { outcome: refusal };
  if (context.cost.some((stack) => countItem(context.character.slots, stack.item) < stack.qty))
    return { outcome: 'missing-inputs' };
  if ((context.solins ?? 0) > (context.character.solins ?? 0)) return { outcome: 'too-poor' };
  let slots: Slot[] = [...context.character.slots];
  for (const stack of context.cost) {
    const next = removeItem(slots, stack.item, stack.qty);
    if (!next) return { outcome: 'missing-inputs' };
    slots = next;
  }
  const island = extendIsland(context.island, request.mx, request.my, context.template, context.newId);
  return { outcome: 'extended', island, slots, spent: context.cost };
}
