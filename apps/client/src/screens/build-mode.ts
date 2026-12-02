// Build mode (phase 4, lot 4.4), opened with C or from the game menu by who may build. The player keeps
// walking; "use" (E, Space or a click) places the chosen item of the bag on the selected tile, or lifts the
// object there to carry it, then sets it down elsewhere in one request; X, Delete or a right click take an
// object back into the bag, without a tool. The pointer reaches farther than in play (the build reach); the
// keyboard acts on the faced tile, as everywhere. Escape puts back what is carried, then leaves; so does C.
import { BUILD_REACH, can, REACH } from '@cozy/shared';
import { keyName } from '../input/key-names.ts';
import { effectiveBindings } from '../input/keyboard.ts';
import { useSettings } from '../settings.ts';
import { BUILD_ENTRIES, type BuildEntry, BuildPanel } from '../ui/build-panel.ts';
import { itemName } from '../ui/slot-view.ts';
import type { ActionController } from '../world/actions.ts';
import type { Presence } from '../world/presence.ts';
import type { Game } from './screen.ts';

export class BuildMode {
  readonly #game: Game;
  readonly #presence: Presence;
  readonly #actions: ActionController;
  readonly #permissions: () => number;
  readonly #extend: () => void;
  readonly #onClose: () => void;
  #panel: BuildPanel | undefined;
  #entries: BuildEntry[] = [];
  /** The item chosen, kept by name while counts change and entries come and go. */
  #item: string | undefined;
  /** Nothing chosen on purpose (the chosen entry chosen again): a rug is then lifted, not built over. */
  #none = false;

  constructor(
    game: Game,
    presence: Presence,
    actions: ActionController,
    permissions: () => number,
    extend: () => void,
    onClose: () => void,
  ) {
    this.#game = game;
    this.#presence = presence;
    this.#actions = actions;
    this.#permissions = permissions;
    this.#extend = extend;
    this.#onClose = onClose;
  }

  get isOpen(): boolean {
    return this.#panel !== undefined;
  }

  open(): void {
    if (this.#panel) return;
    if (!can(this.#permissions(), 'build')) {
      this.#actions.onRefusal('not-allowed');
      return;
    }
    this.#actions.setBuildMode(true);
    this.#presence.pointerReach = BUILD_REACH;
    this.#panel = new BuildPanel(
      this.#game.assets,
      this.#game.stage,
      (item) => this.#game.content.items.get(item)?.icon,
      {
        choose: (index) => this.choose(index),
        extend: () => {
          this.close();
          this.#extend();
        },
        close: () => this.close(),
      },
    );
    this.#game.sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.7 });
    this.refresh();
  }

  close(): void {
    if (!this.#panel) return;
    this.#actions.setBuildMode(false);
    this.#presence.pointerReach = REACH;
    this.#panel.destroy();
    this.#panel = undefined;
    this.#game.sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
    this.#onClose();
  }

  toggle(): void {
    if (this.#panel) this.close();
    else this.open();
  }

  /** Escape: what is carried goes back to its place; with nothing carried, build mode closes. */
  cancel(): void {
    if (this.#actions.carrying) this.#actions.cancelCarry();
    else this.close();
  }

  choose(index: number): void {
    const entry = this.#entries[index];
    if (!entry || !this.#panel) return;
    if (this.#actions.carrying) this.#actions.cancelCarry(); // choosing an item puts back what was carried
    // The chosen entry chosen again: nothing chosen (to lift a rug rather than build over it).
    this.#none = entry.item === this.#item;
    this.#game.sounds.play('sfx.squick.1', { bus: 'ui', vary: this.#none ? -150 : 40 });
    this.#item = this.#none ? undefined : entry.item;
    this.refresh();
  }

  /** The next or previous entry (mouse wheel), wrapping around. */
  cycle(step: 1 | -1): void {
    if (this.#entries.length === 0) return;
    const at = Math.max(
      0,
      this.#entries.findIndex((e) => e.item === this.#item),
    );
    this.choose((at + step + this.#entries.length) % this.#entries.length);
  }

  /** The bag, what is carried or the permissions changed: the entries and the words. */
  refresh(): void {
    if (!this.#panel) return;
    if (!can(this.#permissions(), 'build')) {
      this.close(); // no longer allowed (a role changed while building)
      return;
    }
    // The placeable items of the bag, in the order of the bag, counted over every slot.
    const counts = new Map<string, number>();
    for (const slot of this.#actions.slots) {
      if (!slot || !this.#game.content.items.get(slot.item) || !this.#placeable(slot.item)) continue;
      counts.set(slot.item, (counts.get(slot.item) ?? 0) + slot.qty);
    }
    this.#entries = [...counts].slice(0, BUILD_ENTRIES).map(([item, qty]) => ({ item, qty }));
    // The item chosen stays chosen while the bag holds some; otherwise the first one (unless none on purpose).
    if (!this.#entries.some((e) => e.item === this.#item)) this.#item = this.#none ? undefined : this.#entries[0]?.item;
    this.#actions.setBuildItem(this.#item);
    const carried = this.#actions.carrying;
    const carriedItem = carried ? (this.#game.content.objects.get(carried.def)?.item ?? carried.def) : undefined;
    this.#panel.show({
      entries: this.#entries,
      noneChosen: this.#none && this.#entries.length > 0,
      chosen: this.#entries.findIndex((e) => e.item === this.#item),
      carrying: carriedItem ? itemName(carriedItem) : undefined,
      manage: can(this.#permissions(), 'manage'),
      turnable: this.#actions.turnable,
      keys: BuildMode.#keys(),
    });
  }

  /** The first key of each action the hint names, as the player chose them. */
  static #keys(): { use: string; take: string; build: string; turn: string } {
    const bindings = effectiveBindings(useSettings()?.current.bindings ?? {});
    const first = (action: 'use' | 'take' | 'build' | 'turn'): string => keyName(bindings[action][0] ?? '');
    return { use: first('use'), take: first('take'), build: first('build'), turn: first('turn') };
  }

  #placeable(item: string): boolean {
    return [...this.#game.content.objects.values()].some((o) => o.item === item);
  }

  destroy(): void {
    if (!this.#panel) return;
    this.#actions.setBuildMode(false);
    this.#presence.pointerReach = REACH;
    this.#panel.destroy();
    this.#panel = undefined;
  }
}
