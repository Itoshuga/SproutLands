// What every screen shares (lot 3.8): the game's parts and the menu shown over the island. A menu replaces
// the previous one; the first field, or else the first button, takes the focus.
import type { Content } from '@cozy/content';
import type { IslandDocument } from '@cozy/shared';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import type { GameStage } from '../stage.ts';
import type { MenuPanel } from '../ui/menu-panel.ts';
import { type IslandView, mountIsland } from '../world/island-view.ts';

export interface Game {
  readonly assets: GameAssets;
  readonly stage: GameStage;
  readonly content: Content;
  readonly sounds: Sounds;
  world: IslandView;
}

let current: MenuPanel | undefined;
export function show(next: MenuPanel): void {
  current?.destroy();
  current = next;
  const [field] = next.fields;
  if (field) field.element.focus();
  else next.buttons[0]?.focus();
}
export function hideMenu(): void {
  current?.destroy();
  current = undefined;
}

export function showIsland(game: Game, island: IslandDocument): void {
  game.world.destroy();
  game.world = mountIsland(game.assets, game.content, game.stage, island);
}
