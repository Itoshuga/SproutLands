// Development builds only (lot 3.8): an interface panel alone over the island, with made-up contents, for
// the screens tool (scripts/screens.ts) to photograph it at every window size and to drive it with the
// mouse. Opened with ?sandbox=chest (or bag, workbench); main.ts imports it behind import.meta.env.DEV, so
// the production bundle never contains it. Moves are applied locally with the game's own rule (moveStack)
// and recorded in window.__sandboxMoves.
import { INVENTORY_SLOTS, moveStack, type Slot } from '@cozy/shared';
import type { Game } from '../screens/screen.ts';
import { BagPanel } from '../ui/bag-panel.ts';
import { ChestPanel } from '../ui/chest-panel.ts';
import { itemName } from '../ui/slot-view.ts';
import { WorkbenchPanel } from '../ui/workbench-panel.ts';

interface Recorded {
  readonly from: number;
  readonly to: number;
  readonly qty: number;
}

const bag = (): Slot[] => {
  const slots: Slot[] = Array.from({ length: INVENTORY_SLOTS }, () => null);
  const stacks: Slot[] = [
    { item: 'item.hoe', qty: 1 },
    { item: 'item.watering-can', qty: 1 },
    { item: 'item.axe', qty: 1 },
    { item: 'item.pickaxe', qty: 1 },
    { item: 'item.carrot.seeds', qty: 12 },
    { item: 'item.log', qty: 7 },
    { item: 'item.plank', qty: 20 },
    { item: 'item.stone', qty: 5 },
  ];
  stacks.forEach((stack, i) => (slots[i] = stack));
  slots[10] = { item: 'item.flower.pink', qty: 3 };
  return slots;
};

export function mountSandbox(game: Game, which: string): void {
  const moves: Recorded[] = [];
  (window as unknown as { __sandboxMoves: Recorded[] }).__sandboxMoves = moves;
  const iconOf = (item: string): string | undefined => game.content.items.get(item)?.icon;
  const stackSize = (item: string): number | undefined => game.content.items.get(item)?.stackSize;
  const nothing = (): void => undefined;
  if (which === 'chest') {
    const storage = game.content.objects.get('object.chest')?.storage ?? 24;
    let slots: Slot[] = [...bag(), ...Array.from({ length: storage }, (): Slot => null)];
    slots[INVENTORY_SLOTS + 2] = { item: 'item.stone', qty: 30 };
    const panel: ChestPanel = new ChestPanel(
      game.assets,
      game.stage,
      game.sounds,
      itemName('item.chest'),
      storage,
      iconOf,
      (from, to, qty) => {
        moves.push({ from, to, qty });
        slots = moveStack(slots, from, to, qty, stackSize) ?? slots;
        panel.show(slots.slice(0, INVENTORY_SLOTS), slots.slice(INVENTORY_SLOTS));
      },
      nothing,
    );
    panel.open('sandbox');
    panel.show(slots.slice(0, INVENTORY_SLOTS), slots.slice(INVENTORY_SLOTS));
    (window as unknown as { __sandboxSlot: (i: number) => unknown }).__sandboxSlot = (i) => panel.slotCentre(i);
  } else if (which === 'bag') {
    let slots = bag();
    const panel: BagPanel = new BagPanel(
      game.assets,
      game.stage,
      game.sounds,
      iconOf,
      (from, to, qty) => {
        moves.push({ from, to, qty });
        slots = moveStack(slots, from, to, qty, stackSize) ?? slots;
        panel.show(slots);
      },
      nothing,
    );
    panel.open();
    panel.show(slots);
  } else if (which === 'workbench') {
    const recipes = [...game.content.recipes.values()].filter((recipe) => recipe.station === 'station.workbench');
    const panel = new WorkbenchPanel(
      game.assets,
      game.stage,
      game.sounds,
      itemName('station.workbench'),
      recipes,
      iconOf,
      nothing,
      nothing,
    );
    panel.open('sandbox');
    panel.show(bag());
  }
}
