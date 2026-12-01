// What every screen shares (lot 3.8): the game's parts and the menu shown over the island. A menu replaces
// the previous one; the first field, or else the first button, takes the focus.
import type { Content } from '@cozy/content';
import type { IslandDocument } from '@cozy/shared';
import type { GameAssets } from '../assets.ts';
import type { Sounds } from '../audio/sound-board.ts';
import type { SettingsStore } from '../settings.ts';
import type { GameStage } from '../stage.ts';
import { t } from '../i18n/index.ts';
import { MenuPanel } from '../ui/menu-panel.ts';
import { SettingsPanel } from '../ui/settings-panel.ts';
import { type IslandView, mountIsland } from '../world/island-view.ts';

export interface Game {
  readonly assets: GameAssets;
  readonly stage: GameStage;
  readonly content: Content;
  readonly sounds: Sounds;
  readonly settings: SettingsStore;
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
/** The menu shown now, if any. */
export const currentMenu = (): MenuPanel | undefined => current;

/** The settings over the current screen (lot 3.8); `back` is called once they are closed. */
export function openSettings(game: Game, back: () => void): SettingsPanel {
  hideMenu();
  const panel: SettingsPanel = new SettingsPanel(game.assets, game.stage, game.sounds, game.settings, () => {
    panel.destroy();
    back();
  });
  panel.open();
  return panel;
}

/**
 * A question before an action that cannot be undone (lot 3.8): what will happen, then "Annuler" first, so
 * that the focus and Enter land on the harmless answer.
 */
export function confirmMenu(
  game: Game,
  spec: { readonly title: string; readonly body: string; readonly confirm: string },
  onConfirm: () => void,
  onCancel: () => void,
): MenuPanel {
  return new MenuPanel(game.assets, game.stage, {
    title: spec.title,
    body: spec.body,
    buttons: [
      { label: t('confirm.cancel'), action: onCancel },
      { label: spec.confirm, action: onConfirm },
    ],
  });
}

export function showIsland(game: Game, island: IslandDocument): void {
  game.world.destroy();
  game.world = mountIsland(game.assets, game.content, game.stage, island);
}
