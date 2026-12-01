// Client entry point: loads the assets, shows the island behind the menus, signs in, creates the unique
// island (lot 2.3), then enters it through the island room (lot 2.4) and walks on it (lot 2.5).
import { loadContent, type Content } from '@cozy/content';
import {
  createIslandDocument,
  type IslandDocument,
  NAME_LIMITS,
  type NameKind,
  type NameProblem,
  nameProblem,
} from '@cozy/shared';
import { Graphics } from 'pixi.js';
import {
  createInviteCode,
  createIsland,
  fetchMe,
  listInviteCodes,
  listIslandMembers,
  looksLikeEmail,
  type Player,
  redeemCode,
  removeIslandMember,
  requestMagicLink,
  revokeInviteCode,
  setIslandMemberRole,
  signOut,
  type VisitableIsland,
} from './api.ts';
import { type GameAssets, loadAssets } from './assets.ts';
import { type MessageKey, t } from './i18n/index.ts';
import { joinIsland, type PresentCharacter, type SessionFailure } from './net/island-session.ts';
import {
  can,
  type ChestMoveRequest,
  type CraftRequest,
  type RoleMessage,
  type Slot,
  type UseRequest,
} from '@cozy/shared';
import { GameStage } from './stage.ts';
import { Button } from './ui/kit.ts';
import { MenuPanel } from './ui/menu-panel.ts';
import { COLOURS, FONTS, Label } from './ui/text.ts';
import type { ShownCrop, ShownSoil } from './world/farm.ts';
import type { ShownObject } from './world/objects.ts';
import { type IslandView, mountIsland } from './world/island-view.ts';
import { SILENT, SoundBoard, type Sounds } from './audio/sound-board.ts';
import { SLOT_ACTIONS } from './input/keyboard.ts';
import { BagPanel } from './ui/bag-panel.ts';
import { ChestPanel } from './ui/chest-panel.ts';
import { itemName } from './ui/slot-view.ts';
import { WorkbenchPanel } from './ui/workbench-panel.ts';
import { Toolbar } from './ui/toolbar.ts';
import { ActionController } from './world/actions.ts';
import { Presence } from './world/presence.ts';
import type { ShownResource } from './world/resources.ts';

interface Game {
  readonly assets: GameAssets;
  readonly stage: GameStage;
  readonly content: Content;
  readonly sounds: Sounds;
  world: IslandView;
}

let current: MenuPanel | undefined;
function show(next: MenuPanel): void {
  current?.destroy();
  current = next;
  const [field] = next.fields;
  if (field) field.element.focus();
  else next.buttons[0]?.focus();
}
function hideMenu(): void {
  current?.destroy();
  current = undefined;
}

function showIsland(game: Game, island: IslandDocument): void {
  game.world.destroy();
  game.world = mountIsland(game.assets, game.content, game.stage, island);
}

function signInMenu(game: Game): MenuPanel {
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
async function showHome(game: Game, message?: string): Promise<void> {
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
      { label: t('home.enter'), action: () => void enterIsland(game, player, player) },
      ...friends.map((island) => ({
        label: t('home.visit', { island: island.islandName, owner: island.ownerName }),
        action: () => void enterIsland(game, player, island),
      })),
      { label: t('home.join'), action: () => show(joinMenu(game)) },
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

/** The access screens of an island (lot 3.7): invitation codes and members, as the player's permissions allow. */
function accessMenu(game: Game, islandId: string, permissions: number, close: () => void): MenuPanel {
  const back = (): void => show(accessMenu(game, islandId, permissions, close));
  const invite = (role: 'member' | 'visitor'): void => {
    void createInviteCode(islandId, role).then((made) => {
      if (!made) return back();
      const spaced = `${made.code.slice(0, 5)}-${made.code.slice(5)}`;
      const shown: MenuPanel = new MenuPanel(game.assets, game.stage, {
        title: t('access.code.title'),
        body: t('access.code.body', { code: spaced }),
        buttons: [
          {
            label: t('access.copy'),
            action: () =>
              void navigator.clipboard
                ?.writeText(spaced)
                .then(() => shown.setMessage(t('access.copied')))
                .catch(() => undefined),
          },
          { label: t('access.back'), action: back },
        ],
      });
      show(shown);
    });
  };
  const codes = (): void => {
    void listInviteCodes(islandId).then((list) => {
      show(
        new MenuPanel(game.assets, game.stage, {
          title: t('access.codes'),
          body: t('access.codes.body', { count: String(list.length) }),
          buttons: [
            ...list.slice(0, 5).map((code, i) => ({
              label: t('access.codes.revoke', {
                n: String(i + 1),
                role: t(`role.${code.role}`),
                uses: String(code.uses),
              }),
              action: () => void revokeInviteCode(islandId, code.id).then(codes),
            })),
            { label: t('access.back'), action: back },
          ],
        }),
      );
    });
  };
  const members = (): void => {
    void listIslandMembers(islandId).then((list) => {
      const others = list.filter((m) => m.role !== 'owner');
      const manage = can(permissions, 'manage');
      show(
        new MenuPanel(game.assets, game.stage, {
          title: t('access.members'),
          body: [
            t('access.members.body', { count: String(list.length) }),
            ...list.map((m) => `${m.characterName} : ${t(`role.${m.role}`)}`),
          ].join(' '),
          buttons: [
            ...(manage
              ? others.slice(0, 3).flatMap((m) => [
                  {
                    label: t(m.role === 'member' ? 'access.members.to-visitor' : 'access.members.to-member', {
                      name: m.characterName,
                    }),
                    action: () =>
                      void setIslandMemberRole(islandId, m.accountId, m.role === 'member' ? 'visitor' : 'member').then(
                        members,
                      ),
                  },
                  {
                    label: t('access.members.remove', { name: m.characterName }),
                    action: () => void removeIslandMember(islandId, m.accountId).then(members),
                  },
                ])
              : []),
            { label: t('access.back'), action: back },
          ],
        }),
      );
    });
  };
  return new MenuPanel(game.assets, game.stage, {
    title: t('access.title'),
    body: t('access.body'),
    buttons: [
      ...(can(permissions, 'invite')
        ? [
            { label: t('access.invite-member'), action: () => invite('member') },
            { label: t('access.invite-visitor'), action: () => invite('visitor') },
            { label: t('access.codes'), action: codes },
          ]
        : []),
      { label: t('access.members'), action: members },
      { label: t('access.close'), action: close },
    ],
  });
}

const FAILURES: Readonly<Record<Exclude<SessionFailure, 'signed-out'>, MessageKey>> = {
  full: 'game.error.full',
  unavailable: 'game.error.unavailable',
  ticket: 'game.error.ticket',
  'already-here': 'game.error.already-here',
  revoked: 'game.error.revoked',
};

/** Joins an island's room (the player's own, or one they were invited to): the island, the others, a way out. */
async function enterIsland(
  game: Game,
  player: Player,
  island: { readonly islandId: string; readonly islandName: string },
): Promise<void> {
  show(
    new MenuPanel(game.assets, game.stage, {
      title: t('game.connecting.title'),
      body: t('game.connecting.body'),
      buttons: [],
    }),
  );
  const visit: {
    presence?: Presence;
    actions?: ActionController;
    toolbar?: Toolbar;
    bag?: BagPanel;
    workbench?: WorkbenchPanel;
    chest?: ChestPanel;
    leaveButton?: Button;
    accessButton?: Button;
    visitorHint?: Label;
    role?: RoleMessage;
    onRole?: (message: RoleMessage) => void;
    unsubscribe?: () => void;
    // What arrives before the island is shown (the document comes first, then the rest).
    latest: {
      characters: ReadonlyMap<string, PresentCharacter>;
      mine: string;
      resources?: readonly ShownResource[];
      farm?: { soil: readonly ShownSoil[]; crops: readonly ShownCrop[] };
      objects?: readonly ShownObject[];
      slots?: readonly Slot[];
    };
    leave: () => Promise<void>;
    use: (request: UseRequest) => void;
    craft: (request: CraftRequest) => void;
    chestMove: (request: ChestMoveRequest) => void;
    ended: boolean;
  } = {
    latest: { characters: new Map(), mine: '' },
    leave: () => Promise.resolve(),
    use: () => undefined,
    craft: () => undefined,
    chestMove: () => undefined,
    ended: false,
  };
  const cleanUp = (): void => {
    visit.ended = true;
    visit.actions?.destroy();
    visit.toolbar?.destroy();
    visit.bag?.destroy();
    visit.workbench?.destroy();
    visit.chest?.destroy();
    visit.presence?.destroy();
    visit.leaveButton?.destroy();
    visit.accessButton?.destroy();
    visit.visitorHint?.destroy();
    visit.unsubscribe?.();
  };
  const end = (message?: string): void => {
    if (visit.ended) return;
    cleanUp();
    void showHome(game, message);
  };

  const session = await joinIsland(island.islandId, {
    onCharacters(characters, mine) {
      visit.latest = { ...visit.latest, characters, mine };
      visit.presence?.sync(characters, mine);
    },
    onResources(resources) {
      visit.latest = { ...visit.latest, resources };
      visit.actions?.setResources(resources);
    },
    onFarm(soil, crops) {
      visit.latest = { ...visit.latest, farm: { soil, crops } };
      visit.actions?.setFarm(soil, crops);
    },
    onObjects(objects) {
      visit.latest = { ...visit.latest, objects };
      visit.actions?.setObjects(objects);
    },
    onInventory(slots) {
      visit.latest = { ...visit.latest, slots };
      visit.actions?.setSlots(slots);
    },
    onRole(message) {
      visit.role = message;
      visit.actions?.setPermissions(message.permissions);
      visit.onRole?.(message);
    },
    onChestContents(message) {
      visit.actions?.chestContents(message);
    },
    onUseResult(result) {
      visit.actions?.result(result);
    },
    onReconnecting() {
      if (visit.presence) visit.presence.paused = true;
      show(
        new MenuPanel(game.assets, game.stage, {
          title: t('game.lost.title'),
          body: t('game.lost.body'),
          buttons: [{ label: t('game.lost.back'), action: () => void visit.leave().then(() => end()) }],
        }),
      );
    },
    onReconnected() {
      hideMenu();
      visit.chest?.close(); // the chest is opened again by using it: the room may be another one now
      if (visit.presence) visit.presence.paused = (visit.bag?.isOpen ?? false) || (visit.workbench?.isOpen ?? false);
      visit.presence?.resynchronize();
      // Requests left unanswered by the drop are sent again: the server recognises them by their id.
      for (const request of visit.actions?.unanswered() ?? []) visit.use(request);
      for (const request of visit.actions?.unansweredCrafts() ?? []) visit.craft(request);
      for (const request of visit.actions?.unansweredChestMoves() ?? []) visit.chestMove(request);
    },
    onLost(reason) {
      if (reason !== 'signed-out') return end(t(FAILURES[reason]));
      cleanUp();
      show(signInMenu(game));
    },
  });
  if (typeof session === 'string') {
    if (session === 'signed-out') show(signInMenu(game));
    else void showHome(game, t(FAILURES[session]));
    return;
  }

  visit.leave = () => session.leave();
  visit.use = (request) => session.use(request);
  visit.craft = (request) => session.craft(request);
  visit.chestMove = (request) => session.chestMove(request);
  hideMenu();
  showIsland(game, session.island);
  visit.presence = new Presence(game.assets, game.stage, game.world, session.island, game.content, (m) =>
    session.move(m),
  );
  visit.presence.sync(visit.latest.characters, visit.latest.mine);
  const presence = visit.presence;
  const actions = new ActionController(
    game.assets,
    game.stage,
    game.world,
    presence,
    session.island,
    game.content,
    game.world.overlay,
    game.sounds,
    (request) => session.use(request),
  );
  visit.actions = actions;
  actions.onRefusal = (refusal) => {
    if (refusal === 'too-fast') return;
    // Said where the player looks: in the workbench when it is open, above the character otherwise.
    if (visit.workbench?.isOpen) visit.workbench.refused(t(`action.refused.${refusal}`));
    else if (visit.chest?.isOpen) visit.chest.refused(t(`action.refused.${refusal}`));
    else presence.say(t(`action.refused.${refusal}`));
    game.sounds.play('sfx.boo.1', { volume: 0.35, vary: 50 });
  };

  // The toolbar and the bag show the slots as the client knows them (predicted, then the server's).
  const iconOf = (item: string): string | undefined => game.content.items.get(item)?.icon;
  const toolbar = new Toolbar(game.assets, game.stage, game.sounds, iconOf, (slot) => actions.select(slot));
  const bag = new BagPanel(
    game.assets,
    game.stage,
    game.sounds,
    iconOf,
    (from, to, qty) => actions.moveItems(from, to, qty, (request) => session.moveItems(request)),
    () => {
      presence.paused = false;
    },
  );
  // The workbench of the island: opened by using it within reach, closed by Escape or its button.
  const workbench = new WorkbenchPanel(
    game.assets,
    game.stage,
    game.sounds,
    itemName('station.workbench'),
    [...game.content.recipes.values()].filter((recipe) => recipe.station === 'station.workbench'),
    iconOf,
    (station, recipe) => actions.craft(station, recipe, (request) => session.craft(request)),
    () => {
      presence.paused = false;
    },
  );
  // A chest of the island: opened by using it within reach; what it holds comes from the server.
  const chestRule = game.content.objects.get('object.chest');
  const chest = new ChestPanel(
    game.assets,
    game.stage,
    game.sounds,
    itemName('item.chest'),
    chestRule?.storage ?? 24,
    iconOf,
    (from, to, qty) => actions.chestMove(from, to, qty, (request) => session.chestMove(request)),
    () => {
      const open = actions.closeChestId();
      if (open) session.chestClose(open);
      presence.paused = false;
    },
  );
  actions.onChest = (slots, held) => chest.show(slots, held);
  actions.onChestGone = () => {
    chest.close();
    presence.say(t('chest.gone'));
  };
  actions.onStation = (object) => {
    if (bag.isOpen || workbench.isOpen || chest.isOpen) return;
    if (object.def === 'station.workbench') {
      workbench.open(object.id);
      presence.paused = true;
    } else if (game.content.objects.get(object.def)?.storage !== undefined) {
      if (!actions.allowed('chests')) return actions.onRefusal('not-allowed');
      actions.openChest(object.id);
      session.chestOpen(object.id);
      chest.open(object.id);
      presence.paused = true;
    }
  };
  actions.onCrafted = (recipe) => workbench.crafted(recipe);
  visit.toolbar = toolbar;
  visit.bag = bag;
  visit.workbench = workbench;
  visit.chest = chest;
  actions.onSlots = (slots, selected) => {
    toolbar.show(slots, selected);
    bag.show(slots);
    workbench.show(slots);
  };
  SLOT_ACTIONS.forEach((action, slot) => presence.keyboard.onPress(action, () => actions.select(slot)));
  presence.keyboard.onPress('bag', () => {
    if (workbench.isOpen || chest.isOpen) return; // one panel at a time
    if (bag.isOpen) {
      bag.close();
      bag.close(); // the bag key closes even while holding a stack
    } else {
      bag.open();
      presence.paused = true;
    }
  });
  presence.keyboard.onPress('cancel', () => {
    bag.close();
    workbench.close();
    chest.close();
  });
  const wheel = (event: WheelEvent): void => {
    if (bag.isOpen || workbench.isOpen || chest.isOpen || event.deltaY === 0) return;
    actions.cycle(event.deltaY > 0 ? 1 : -1);
  };
  game.stage.app.canvas.addEventListener('wheel', wheel, { passive: true });
  const stopWheel = (): void => game.stage.app.canvas.removeEventListener('wheel', wheel);
  actions.onSlots(actions.slots, actions.selected);
  if (visit.latest.resources) actions.setResources(visit.latest.resources);
  if (visit.latest.farm) actions.setFarm(visit.latest.farm.soil, visit.latest.farm.crops);
  if (visit.latest.objects) actions.setObjects(visit.latest.objects);
  if (visit.latest.slots) actions.setSlots(visit.latest.slots);
  const leaveButton = new Button(game.assets, t('island.leave'), 70, () => void session.leave().then(() => end()));
  visit.leaveButton = leaveButton;
  game.stage.ui.addChild(leaveButton);
  // Access (lot 3.7): codes and members for who may invite or manage; a word for visitors.
  const accessButton = new Button(game.assets, t('access.button'), 70, () => {
    presence.paused = true;
    show(
      accessMenu(game, island.islandId, visit.role?.permissions ?? 0, () => {
        hideMenu();
        presence.paused = false;
      }),
    );
  });
  accessButton.visible = false;
  accessButton.element.hidden = true;
  visit.accessButton = accessButton;
  const visitorHint = new Label(game.assets, t('visitor.hint'), FONTS.body, COLOURS.light);
  visitorHint.visible = false;
  visit.visitorHint = visitorHint;
  game.stage.ui.addChild(accessButton, visitorHint);
  visit.onRole = (role) => {
    const shown = can(role.permissions, 'invite') || can(role.permissions, 'manage');
    accessButton.visible = shown;
    accessButton.element.hidden = !shown;
    visitorHint.visible = role.role === 'visitor';
  };
  if (visit.role) visit.onRole(visit.role);
  const stopLayout = game.stage.onResize(({ width, uiScale }) => {
    leaveButton.scale.set(uiScale);
    leaveButton.position.set(width - (70 + 8) * uiScale, 8 * uiScale);
    accessButton.scale.set(uiScale);
    accessButton.position.set(width - (70 + 8) * uiScale, (8 + 27 + 4) * uiScale);
    visitorHint.scale.set(uiScale);
    visitorHint.position.set(width - (visitorHint.textWidth + 8) * uiScale, (8 + 27 + 6) * uiScale);
  });
  visit.unsubscribe = () => {
    stopLayout();
    stopWheel();
  };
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
  const sounds = SoundBoard.create() ?? SILENT;
  const game: Game = { assets, stage, content, sounds, world: mountIsland(assets, content, stage, island) };
  await showHome(game);
}

main().catch((error: unknown) => {
  const message = document.createElement('p');
  message.style.cssText = 'color:#f5e6c8;font:16px system-ui;padding:2em';
  message.textContent = `Le jeu n’a pas pu démarrer : ${error instanceof Error ? error.message : String(error)}`;
  document.body.append(message);
  console.error(error);
});
