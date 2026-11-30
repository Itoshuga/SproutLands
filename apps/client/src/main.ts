// Client entry point: loads the assets, shows the starting island behind the sign-in or home menu.
// The player's own island (lot 2.3), the island room (2.4) and the character (2.5) come next.
import { Graphics } from 'pixi.js';
import { createIsland, fetchMe, looksLikeEmail, type Player, requestMagicLink, signOut } from './api.ts';
import { type GameAssets, loadAssets } from './assets.ts';
import { type MessageKey, t } from './i18n/index.ts';
import { loadContent } from '@cozy/content';
import { createIslandDocument, NAME_LIMITS, type NameKind, type NameProblem, nameProblem } from '@cozy/shared';
import { mountIsland } from './world/island-view.ts';
import { GameStage } from './stage.ts';
import { MenuPanel } from './ui/menu-panel.ts';

let current: MenuPanel | undefined;
function show(next: MenuPanel): void {
  current?.destroy();
  current = next;
  const [field] = next.fields;
  if (field) field.element.focus();
  else next.buttons[0]?.focus();
}

function signInMenu(assets: GameAssets, stage: GameStage): MenuPanel {
  const menu = new MenuPanel(assets, stage, {
    title: t('signin.title'),
    body: t('signin.prompt'),
    fields: [{ type: 'email', label: t('signin.email') }],
    buttons: [{ label: t('signin.submit'), action: () => void submit() }],
  });
  const [button] = menu.buttons;
  async function submit(): Promise<void> {
    const email = menu.fields[0]?.value ?? '';
    if (!looksLikeEmail(email)) {
      menu.setMessage(t('signin.invalid'));
      return;
    }
    if (button) button.disabled = true;
    menu.setMessage('');
    const result = await requestMagicLink(email);
    if (button) button.disabled = false;
    if (result === 'sent') show(sentMenu(assets, stage));
    else
      menu.setMessage(
        t(
          result === 'invalid'
            ? 'signin.invalid'
            : result === 'rate-limited'
              ? 'error.rate'
              : result === 'not-sent'
                ? 'signin.error.send'
                : 'error.network',
        ),
      );
  }
  return menu;
}

function sentMenu(assets: GameAssets, stage: GameStage): MenuPanel {
  return new MenuPanel(assets, stage, {
    title: t('signin.sent.title'),
    body: t('signin.sent.body'),
    buttons: [{ label: t('signin.sent.back'), action: () => show(signInMenu(assets, stage)) }],
  });
}

const FIELD_LABELS: Readonly<Record<NameKind, MessageKey>> = { character: 'create.character', island: 'create.island' };

function nameMessage(kind: NameKind, problem: NameProblem): string {
  const limits = NAME_LIMITS[kind];
  return t(`name.${problem}`, { field: t(FIELD_LABELS[kind]), min: String(limits.min), max: String(limits.max) });
}

function createMenu(assets: GameAssets, stage: GameStage): MenuPanel {
  const menu = new MenuPanel(assets, stage, {
    title: t('create.title'),
    body: t('create.prompt'),
    fields: [
      { type: 'text', label: t('create.character'), maxLength: NAME_LIMITS.character.max + 8 },
      { type: 'text', label: t('create.island'), maxLength: NAME_LIMITS.island.max + 8 },
    ],
    buttons: [{ label: t('create.submit'), action: () => void submit() }],
  });
  const [button] = menu.buttons;
  let pending = false;
  async function submit(): Promise<void> {
    if (pending) return; // a double click sends one request (the server would answer with the same island anyway)
    const [character = '', island = ''] = menu.fields.map((f) => f.value);
    for (const [kind, value] of [
      ['character', character],
      ['island', island],
    ] as const) {
      const problem = nameProblem(kind, value);
      if (problem) {
        menu.setMessage(nameMessage(kind, problem));
        return;
      }
    }
    pending = true;
    if (button) button.disabled = true;
    menu.setMessage('');
    const result = await createIsland(character, island);
    pending = false;
    if (button) button.disabled = false;
    if (result.ok) show(homeMenu(assets, stage, result.player));
    else if (result.reason === 'signed-out') show(signInMenu(assets, stage));
    else if (result.reason === 'invalid') {
      const [field, problem] = Object.entries(result.fields)[0] ?? [];
      const kind: NameKind = field === 'islandName' ? 'island' : 'character';
      menu.setMessage(problem ? nameMessage(kind, problem as NameProblem) : t('error.network'));
    } else menu.setMessage(t('error.network'));
  }
  return menu;
}

function homeMenu(assets: GameAssets, stage: GameStage, player: Player): MenuPanel {
  return new MenuPanel(assets, stage, {
    title: t('home.title', { island: player.islandName }),
    body: t('home.body', { character: player.characterName }),
    buttons: [
      {
        label: t('home.signout'),
        action: () =>
          void signOut()
            .catch(() => undefined)
            .then(() => show(signInMenu(assets, stage))),
      },
    ],
  });
}

function loadingBar(stage: GameStage): { set(ratio: number): void; destroy(): void } {
  const bar = new Graphics();
  stage.ui.addChild(bar);
  let ratio = 0;
  const draw = (): void => {
    const { width, height, uiScale } = stage.metrics;
    const w = 120 * uiScale;
    const h = 4 * uiScale;
    const x = Math.floor((width - w) / 2);
    const y = Math.floor((height - h) / 2);
    bar
      .clear()
      .rect(x, y, w, h)
      .fill(0x2c3d52)
      .rect(x, y, Math.round(w * ratio), h)
      .fill(0xf5e6c8);
  };
  const unsubscribe = stage.onResize(draw);
  return {
    set(r) {
      ratio = r;
      draw();
    },
    destroy() {
      unsubscribe();
      bar.destroy();
    },
  };
}

async function main(): Promise<void> {
  const stage = await GameStage.create(document.body);
  const bar = loadingBar(stage);
  const assets = await loadAssets((ratio) => bar.set(ratio));
  bar.destroy();
  // Until the player's own island is loaded, the starting module is shown as a preview behind the menus.
  const content = loadContent();
  const start = content.modules.get('module.start');
  if (!start) throw new Error('content lacks module.start');
  let preview = 0;
  mountIsland(
    assets,
    content,
    stage,
    createIslandDocument(start, content.contentVersion, () => `preview-${++preview}`),
  );
  const me = await fetchMe().catch(() => null);
  if (!me) show(signInMenu(assets, stage));
  else show(me.player ? homeMenu(assets, stage, me.player) : createMenu(assets, stage));
}

main().catch((error: unknown) => {
  const message = document.createElement('p');
  message.style.cssText = 'color:#f5e6c8;font:16px system-ui;padding:2em';
  message.textContent = `Le jeu n’a pas pu démarrer : ${error instanceof Error ? error.message : String(error)}`;
  document.body.append(message);
  console.error(error);
});
