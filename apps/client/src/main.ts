// Client entry point: loads the assets, shows the island behind the menus, then the screens take over
// (screens/): signing in, the home screen, the island visits.
import { loadContent } from '@cozy/content';
import { createIslandDocument } from '@cozy/shared';
import { loadAssets } from './assets.ts';
import { addProceduralSounds } from './audio/procedural.ts';
import { SILENT, SoundBoard } from './audio/sound-board.ts';
import { ACTIONS } from './input/keyboard.ts';
import { t } from './i18n/index.ts';
import { showHome } from './screens/account.ts';
import { loadingBar } from './screens/loading.ts';
import type { Game } from './screens/screen.ts';
import { showTitle } from './screens/title.ts';
import { SettingsStore, useSettings, VOLUME_KEYS } from './settings.ts';
import { GameStage } from './stage.ts';
import { setButtonSound } from './ui/kit.ts';
import { mountIsland } from './world/island-view.ts';

async function main(): Promise<void> {
  // The settings first: the stage reads the interface size from them.
  const settings = new SettingsStore(ACTIONS);
  useSettings(settings);
  const stage = await GameStage.create(document.body);
  if (import.meta.env.DEV) void import('./dev/frame-probe.ts').then((probe) => probe.installFrameProbe(stage.app));
  const bar = loadingBar(stage);
  const assets = await loadAssets((ratio) => bar.set(ratio));
  bar.destroy();
  // Until the player's own island arrives from the server, the starting module is shown behind the menus.
  const content = loadContent();
  const start = content.modules.get('module.start');
  if (!start) throw new Error('content lacks module.start');
  let preview = 0;
  const island = createIslandDocument(start, content.contentVersion, () => `preview-${++preview}`);
  const board = SoundBoard.create();
  // Volumes as the settings say, now and whenever they change.
  if (board) settings.subscribe(({ volumes }) => VOLUME_KEYS.forEach((key) => board.setVolume(key, volumes[key])));
  const sounds = board ?? SILENT;
  setButtonSound(() => sounds.play('ui.press', { bus: 'ui', volume: 0.5, vary: 40 }));
  // The game's own sounds, made after the first frame; the surf starts with the player's first gesture.
  if (board)
    setTimeout(
      () => void addProceduralSounds(board).then(() => board.loop('ambience.surf', { bus: 'ambience', volume: 0.55 })),
      0,
    );
  const game: Game = { assets, stage, content, sounds, settings, world: mountIsland(assets, content, stage, island) };
  document.title = t('game.name');
  const sandbox = import.meta.env.DEV ? new URLSearchParams(location.search).get('sandbox') : null;
  if (sandbox) {
    // A development sandbox: one interface panel alone (dev/sandbox.ts, never in the production bundle).
    void import('./dev/sandbox.ts').then((dev) => dev.mountSandbox(game, sandbox));
    return;
  }
  showTitle(game, () => void showHome(game));
}

main().catch((error: unknown) => {
  const message = document.createElement('p');
  message.style.cssText = 'color:#f5e6c8;font:16px system-ui;padding:2em';
  message.textContent = `Le jeu n’a pas pu démarrer : ${error instanceof Error ? error.message : String(error)}`;
  document.body.append(message);
  console.error(error);
});
