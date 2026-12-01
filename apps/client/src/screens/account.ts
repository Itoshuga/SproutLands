// The account screens (lots 2.3, 3.7): signing in by link, creating the unique island, the home screen with
// the islands the player may enter, joining one with an invitation code.
import { NAME_LIMITS, type NameKind, type NameProblem, nameProblem } from '@cozy/shared';
import {
  createIsland,
  fetchMe,
  looksLikeEmail,
  type Player,
  redeemCode,
  requestMagicLink,
  signOut,
  type VisitableIsland,
} from '../api.ts';
import { type MessageKey, t } from '../i18n/index.ts';
import { MenuPanel } from '../ui/menu-panel.ts';
import { enterIsland, type VisitExits } from './island-visit.ts';
import { type Game, openSettings, show } from './screen.ts';

export function signInMenu(game: Game): MenuPanel {
  const menu = new MenuPanel(game.assets, game.stage, {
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
    const messages: Record<Exclude<typeof result, 'sent'>, MessageKey> = {
      invalid: 'signin.invalid',
      'rate-limited': 'error.rate',
      'not-sent': 'signin.error.send',
      unavailable: 'error.network',
    };
    if (result === 'sent') show(sentMenu(game));
    else menu.setMessage(t(messages[result]));
  }
  return menu;
}

function sentMenu(game: Game): MenuPanel {
  return new MenuPanel(game.assets, game.stage, {
    title: t('signin.sent.title'),
    body: t('signin.sent.body'),
    buttons: [{ label: t('signin.sent.back'), action: () => show(signInMenu(game)) }],
  });
}

const FIELD_LABELS: Readonly<Record<NameKind, MessageKey>> = { character: 'create.character', island: 'create.island' };

function nameMessage(kind: NameKind, problem: NameProblem): string {
  const limits = NAME_LIMITS[kind];
  return t(`name.${problem}`, { field: t(FIELD_LABELS[kind]), min: String(limits.min), max: String(limits.max) });
}

function createMenu(game: Game): MenuPanel {
  const menu = new MenuPanel(game.assets, game.stage, {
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
    if (result.ok) void showHome(game);
    else if (result.reason === 'signed-out') show(signInMenu(game));
    else if (result.reason === 'invalid') {
      const [field, problem] = Object.entries(result.fields)[0] ?? [];
      const kind: NameKind = field === 'islandName' ? 'island' : 'character';
      menu.setMessage(problem ? nameMessage(kind, problem as NameProblem) : t('error.network'));
    } else menu.setMessage(t('error.network'));
  }
  return menu;
}

/** The home screen, with the islands the player may enter, as the server says now. */
export async function showHome(game: Game, message?: string): Promise<void> {
  const me = await fetchMe().catch(() => null);
  if (!me) return show(signInMenu(game));
  if (!me.player) return show(createMenu(game));
  show(homeMenu(game, me.player, me.islands, message));
}

/** At most this many islands of friends on the home screen (the panel stays on screen). */
const FRIEND_ISLANDS = 4;

function homeMenu(game: Game, player: Player, islands: readonly VisitableIsland[], message?: string): MenuPanel {
  const friends = islands.filter((i) => i.role !== 'owner').slice(0, FRIEND_ISLANDS);
  const menu = new MenuPanel(game.assets, game.stage, {
    title: t('home.title', { island: player.islandName }),
    body: t('home.body', { character: player.characterName }),
    buttons: [
      { label: t('home.enter'), action: () => void enterIsland(game, player, player, exits(game)) },
      ...friends.map((island) => ({
        label: t('home.visit', { island: island.islandName, owner: island.ownerName }),
        action: () => void enterIsland(game, player, island, exits(game)),
      })),
      { label: t('home.join'), action: () => show(joinMenu(game)) },
      {
        label: t('settings.button'),
        action: () => openSettings(game, () => show(homeMenu(game, player, islands))),
      },
      {
        label: t('home.signout'),
        action: () =>
          void signOut()
            .catch(() => undefined)
            .then(() => show(signInMenu(game))),
      },
    ],
  });
  if (message) menu.setMessage(message);
  return menu;
}

/** Joins an island with an invitation code (lot 3.7). */
function joinMenu(game: Game): MenuPanel {
  let pending = false;
  const menu: MenuPanel = new MenuPanel(game.assets, game.stage, {
    title: t('join.title'),
    body: t('join.body'),
    fields: [{ type: 'text', label: t('join.code'), maxLength: 16 }],
    buttons: [
      {
        label: t('join.submit'),
        action: () => {
          const code = menu.fields[0]?.value.trim() ?? '';
          if (pending || code.length === 0) return;
          pending = true;
          void redeemCode(code).then(async (result) => {
            pending = false;
            if (!result.ok) {
              menu.setMessage(t(result.reason === 'unavailable' ? 'error.network' : `join.error.${result.reason}`));
              return;
            }
            const me = await fetchMe().catch(() => null);
            const name = me?.islands.find((i) => i.islandId === result.islandId)?.islandName ?? '';
            await showHome(game, t('home.joined', { island: name }));
          });
        },
      },
      { label: t('join.back'), action: () => void showHome(game) },
    ],
  });
  return menu;
}

/** Where an island visit goes when it ends: home (with a message), or signing in again. */
const exits = (game: Game): VisitExits => ({
  home: (message) => void showHome(game, message),
  signIn: () => show(signInMenu(game)),
});
