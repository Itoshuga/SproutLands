// A visit to an island (lots 2.4 to 3.7): joins its room, shows the island and the others, and wires the
// player's actions, panels and connection. It ends by one of its exits (home or signing in again).
import {
  can,
  type ChestMoveRequest,
  type CraftRequest,
  type BuildRequest,
  type ExtendRequest,
  type IslandDocument,
  type IslandShapeMessage,
  type RoleMessage,
  isUnlocked,
  type Progress,
  type RecipeUnlock,
  type Slot,
  type UseRequest,
  CRATE,
  type SellRequest,
  type BuyRequest,
} from '@cozy/shared';
import type { Ticker } from 'pixi.js';
import type { Player } from '../api.ts';
import type { Surface } from '../audio/synth.ts';
import { type MessageKey, t } from '../i18n/index.ts';
import { SLOT_ACTIONS } from '../input/keyboard.ts';
import { joinIsland, type PresentCharacter, type SessionFailure } from '../net/island-session.ts';
import { BagPanel } from '../ui/bag-panel.ts';
import { JournalPanel } from '../ui/journal-panel.ts';
import { SkillsPanel, standing } from '../ui/skills-panel.ts';
import { LettersPanel } from '../ui/letters-panel.ts';
import { AchievementsPanel } from '../ui/achievements-panel.ts';
import { WardrobePanel } from '../ui/wardrobe-panel.ts';
import { ClockHud } from '../ui/clock-hud.ts';
import { SellPanel } from '../ui/sell-panel.ts';
import { SolinsHud } from '../ui/solins-hud.ts';
import { Daylight } from '../world/daylight.ts';
import { ChestPanel } from '../ui/chest-panel.ts';
import { Button } from '../ui/kit.ts';
import { MenuPanel } from '../ui/menu-panel.ts';
import { itemName } from '../ui/slot-view.ts';
import { COLOURS, FONTS, Label } from '../ui/text.ts';
import { Toolbar } from '../ui/toolbar.ts';
import type { SettingsPanel } from '../ui/settings-panel.ts';
import { WorkbenchPanel } from '../ui/workbench-panel.ts';
import { ActionController } from '../world/actions.ts';
import type { ShownCrop, ShownSoil } from '../world/farm.ts';
import type { ShownDrop } from '../world/drops.ts';
import type { ShownObject } from '../world/objects.ts';
import { Footsteps, type GroundState } from '../world/footsteps.ts';
import { Presence } from '../world/presence.ts';
import type { ShownResource } from '../world/resources.ts';
import { accessMenu } from './access.ts';
import { BuildMode } from './build-mode.ts';
import { ExtensionPlanner } from './extension-planner.ts';
import { currentMenu, type Game, hideMenu, openSettings, show, showIsland } from './screen.ts';

export interface VisitExits {
  home(message?: string): void;
  signIn(): void;
}

/** Before the server has said what the player may do: nothing. */
const NO_ROLE = { role: 'visitor', permissions: 0 } as const;

const FAILURES: Readonly<Record<Exclude<SessionFailure, 'signed-out'>, MessageKey>> = {
  full: 'game.error.full',
  unavailable: 'game.error.unavailable',
  ticket: 'game.error.ticket',
  'already-here': 'game.error.already-here',
  revoked: 'game.error.revoked',
};

/** Joins an island's room (the player's own, or one they were invited to): the island, the others, a way out. */
export async function enterIsland(
  game: Game,
  player: Player,
  island: { readonly islandId: string; readonly islandName: string },
  exits: VisitExits,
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
    journal?: JournalPanel;
    skills?: SkillsPanel;
    letters?: LettersPanel;
    achievements?: AchievementsPanel;
    wardrobe?: WardrobePanel;
    daylight?: Daylight;
    clock?: ClockHud;
    solins?: SolinsHud;
    sellPanel?: SellPanel;
    clockOffset?: number;
    /** The recipes unlocked changed (lot 5.4): the workbench follows. */
    unlocksChanged?: () => void;
    workbench?: WorkbenchPanel;
    chest?: ChestPanel;
    planner?: ExtensionPlanner;
    building?: BuildMode;
    menuButton?: Button;
    settings?: SettingsPanel | undefined;
    /** Forgets the game menu and what it opened (the connection dropped: the lost panel replaces them). */
    resetOverlay?: () => void;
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
      drops?: readonly ShownDrop[];
      shape?: IslandShapeMessage;
      slots?: readonly Slot[];
      progress?: Progress;
      solins?: number;
    };
    leave: () => Promise<void>;
    use: (request: UseRequest) => void;
    craft: (request: CraftRequest) => void;
    sell: (request: SellRequest) => void;
    buy: (request: BuyRequest) => void;
    extend: (request: ExtendRequest) => void;
    chestMove: (request: ChestMoveRequest) => void;
    build: (request: BuildRequest) => void;
    ended: boolean;
  } = {
    latest: { characters: new Map(), mine: '' },
    leave: () => Promise.resolve(),
    use: () => undefined,
    craft: () => undefined,
    sell: () => undefined,
    buy: () => undefined,
    extend: () => undefined,
    chestMove: () => undefined,
    build: () => undefined,
    ended: false,
  };
  /** A level reached (lot 5.3): said above the character, with the flute; the highest one if several. */
  const celebrateLevels = (before: Progress, after: Progress): void => {
    for (const skill of game.content.skills.values()) {
      const was = standing(skill, before.xp[skill.id] ?? 0).level;
      const now = standing(skill, after.xp[skill.id] ?? 0).level;
      if (now <= was) continue;
      visit.presence?.say(t('skills.levelled', { skill: itemName(skill.id), level: String(now) }));
      game.sounds.play('sfx.flute.3', { bus: 'sfx', volume: 0.8 });
      return;
    }
  };
  const cleanUp = (): void => {
    visit.ended = true;
    visit.actions?.destroy();
    visit.toolbar?.destroy();
    visit.bag?.destroy();
    visit.journal?.destroy();
    visit.skills?.destroy();
    visit.letters?.destroy();
    visit.achievements?.destroy();
    visit.wardrobe?.destroy();
    visit.daylight?.destroy();
    visit.clock?.destroy();
    visit.solins?.destroy();
    visit.sellPanel?.destroy();
    visit.workbench?.destroy();
    visit.chest?.destroy();
    visit.planner?.destroy();
    visit.building?.destroy();
    visit.presence?.destroy();
    visit.menuButton?.destroy();
    visit.settings?.destroy();
    visit.visitorHint?.destroy();
    visit.unsubscribe?.();
  };
  const end = (message?: string): void => {
    if (visit.ended) return;
    cleanUp();
    exits.home(message);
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
      visit.daylight?.setObjects(objects);
    },
    onClock(now) {
      // Kept as the gap with this computer's clock: the screen may be built a moment later.
      visit.clockOffset = now - Date.now();
      visit.daylight?.setServerTime(now);
    },
    onDrops(drops, arrival) {
      visit.latest = { ...visit.latest, drops };
      visit.actions?.setDrops(drops, arrival);
    },
    onPicked(message) {
      visit.actions?.picked(message);
    },
    onInventory(slots, progress, solins) {
      const before = visit.latest.progress;
      visit.latest = { ...visit.latest, slots, progress, solins };
      visit.solins?.show(solins);
      visit.sellPanel?.setSolins(solins);
      if (visit.actions) visit.actions.solins = solins;
      visit.journal?.show(progress.found);
      visit.skills?.show(progress);
      // An achievement reached (lot 5.6): said above the character, with the flute.
      const reachedBefore = visit.achievements?.reached(before) ?? [];
      visit.achievements?.show(progress);
      const earnedBefore = visit.wardrobe?.earned(before) ?? [];
      visit.wardrobe?.show(progress);
      // A cosmetic earned (lot 5.8b): said above the character, unless an achievement says it louder.
      const newLook = before ? visit.wardrobe?.earned(progress).find((id) => !earnedBefore.includes(id)) : undefined;
      const reachedNow = visit.achievements?.reached(progress) ?? [];
      const fresh = before ? reachedNow.find((id) => !reachedBefore.includes(id)) : undefined;
      if (fresh) {
        visit.presence?.say(t('achievements.unlocked', { name: itemName(fresh) }));
        game.sounds.play('sfx.flute.4', { bus: 'sfx', volume: 0.8 });
      } else if (newLook) {
        visit.presence?.say(t('wardrobe.unlocked', { name: itemName(newLook) }));
        game.sounds.play('sfx.flute.3', { bus: 'sfx', volume: 0.7 });
      }
      const readyBefore = visit.letters?.readyCount() ?? 0;
      visit.letters?.show(progress.quests);
      // A letter's goal reached (lot 5.5): said above the character, with a light note.
      if (before && (visit.letters?.readyCount() ?? 0) > readyBefore) {
        visit.presence?.say(t('letters.arrived'));
        game.sounds.play('sfx.flute.1', { bus: 'sfx', volume: 0.6 });
      }
      visit.unlocksChanged?.();
      if (before) celebrateLevels(before, progress);
      visit.actions?.setSlots(slots);
      visit.planner?.refreshInventory();
    },
    onShape(message) {
      // The island grew (phase 4): its land, shores, decor, collisions, and the places it may still grow.
      visit.latest = { ...visit.latest, shape: message };
      visit.actions?.setShape(message.modules, message.decor);
      visit.planner?.reshape();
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
      if (visit.planner?.result(result)) return; // an extension's answer
      visit.actions?.result(result);
      // A skill's bonus (lot 5.3): one more, said above the character with a bright note.
      if (result.bonus && !result.replayed && visit.presence) {
        visit.presence.say(t('skills.bonus'));
        game.sounds.play('sfx.bing.1', { bus: 'sfx', volume: 0.6, vary: 300 });
      }
    },
    onReconnecting() {
      if (visit.presence) visit.presence.paused = true;
      visit.settings?.destroy();
      visit.settings = undefined;
      visit.resetOverlay?.();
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
      if (visit.presence)
        visit.presence.paused =
          (visit.bag?.isOpen ?? false) ||
          (visit.workbench?.isOpen ?? false) ||
          (visit.journal?.isOpen ?? false) ||
          (visit.skills?.isOpen ?? false) ||
          (visit.letters?.isOpen ?? false) ||
          (visit.achievements?.isOpen ?? false) ||
          (visit.wardrobe?.isOpen ?? false);
      visit.presence?.resynchronize();
      // Requests left unanswered by the drop are sent again: the server recognises them by their id.
      for (const request of visit.actions?.unanswered() ?? []) visit.use(request);
      for (const request of visit.actions?.unansweredCrafts() ?? []) visit.craft(request);
      for (const request of visit.actions?.unansweredSales() ?? []) visit.sell(request);
      for (const request of visit.actions?.unansweredBuys() ?? []) visit.buy(request);
      for (const request of visit.actions?.unansweredChestMoves() ?? []) visit.chestMove(request);
      for (const request of visit.actions?.unansweredBuilds() ?? []) visit.build(request);
      const extension = visit.planner?.unanswered();
      if (extension) visit.extend(extension);
    },
    onLost(reason) {
      if (reason !== 'signed-out') return end(t(FAILURES[reason]));
      cleanUp();
      exits.signIn();
    },
  });
  if (typeof session === 'string') {
    if (session === 'signed-out') exits.signIn();
    else exits.home(t(FAILURES[session]));
    return;
  }

  visit.leave = () => session.leave();
  visit.use = (request) => session.use(request);
  visit.craft = (request) => session.craft(request);
  visit.sell = (request) => session.sell(request);
  visit.buy = (request) => session.buy(request);
  visit.extend = (request) => session.extend(request);
  visit.chestMove = (request) => session.chestMove(request);
  visit.build = (request) => session.build(request);
  hideMenu();
  showIsland(game, session.island);
  visit.presence = new Presence(game.assets, game.stage, game.world, session.island, game.content, (m) =>
    session.move(m),
  );
  visit.presence.sync(visit.latest.characters, visit.latest.mine);
  const presence = visit.presence;
  // Footsteps (lot 3.8), on the ground the server shows: tilled soil, objects walked on, the terrain.
  // The island as the client knows it now (grown by extensions): its terrain decides the surface.
  const islandNow = (): IslandDocument => visit.actions?.island ?? session.island;
  let ground: GroundState = { island: session.island, soil: new Set(), underfoot: new Map() };
  let groundOf: readonly unknown[] = [];
  const groundNow = (): GroundState => {
    const { farm, objects } = visit.latest;
    const now = islandNow();
    if (groundOf[0] !== farm || groundOf[1] !== objects || groundOf[2] !== now.modules) {
      groundOf = [farm, objects, now.modules];
      const underfoot = new Map<string, Surface>();
      // A house's floor first, under its whole footprint (lot 4.6): a path or a rug inside lies over it.
      const placeables = (objects ?? []).map((o) => ({ o, def: game.content.objects.get(o.def) }));
      for (const { o, def } of placeables.filter(({ def }) => def?.house)) {
        if (!def?.surface) continue;
        for (let dy = 0; dy < def.footprint.height; dy++)
          for (let dx = 0; dx < def.footprint.width; dx++) underfoot.set(`${o.x + dx},${o.y - dy}`, def.surface);
      }
      for (const { o, def } of placeables) {
        if (def?.surface && !def.house) underfoot.set(`${o.x},${o.y}`, def.surface);
      }
      ground = { island: now, soil: new Set(farm?.soil.map((s) => `${s.x},${s.y}`)), underfoot };
    }
    return ground;
  };
  const footsteps = new Footsteps(game.sounds, groundNow);
  const stepTick = (ticker: Ticker): void => footsteps.update(presence.localBody, ticker.deltaMS);
  game.stage.app.ticker.add(stepTick);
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
  actions.sendBuild = (request) => visit.build(request);
  actions.onRefusal = (refusal) => {
    if (refusal === 'too-fast') return;
    // Said where the player looks: in the workbench when it is open, above the character otherwise.
    if (visit.workbench?.isOpen) visit.workbench.refused(t(`action.refused.${refusal}`));
    else if (visit.chest?.isOpen) visit.chest.refused(t(`action.refused.${refusal}`));
    else if (visit.sellPanel?.isOpen) visit.sellPanel.refused(t(`action.refused.${refusal}`));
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
  // The collection journal (lot 5.2): what the character has found, page by page.
  const journal = new JournalPanel(
    game.assets,
    game.stage,
    game.sounds,
    [...game.content.collections.values()],
    iconOf,
    () => {
      presence.paused = false;
    },
  );
  if (visit.latest.progress) journal.show(visit.latest.progress.found);
  visit.journal = journal;
  // The skills (lot 5.3): levels, experience and the next bonus of each.
  const skills = new SkillsPanel(game.assets, game.stage, game.sounds, [...game.content.skills.values()], () => {
    presence.paused = false;
  });
  if (visit.latest.progress) skills.show(visit.latest.progress);
  visit.skills = skills;
  // The letters (lot 5.5): goals counted by the server; their rewards asked for here, given by it.
  const letters = new LettersPanel(
    game.assets,
    game.stage,
    game.sounds,
    [...game.content.quests.values()],
    iconOf,
    (quest) => {
      session.claim({ id: crypto.randomUUID(), quest });
      game.sounds.play('sfx.bing.1', { bus: 'ui', volume: 0.6, vary: 200 });
    },
    () => {
      presence.paused = false;
    },
  );
  if (visit.latest.progress) letters.show(visit.latest.progress.quests);
  visit.letters = letters;
  // Achievements and titles (lot 5.6): read from the progression; a title worn by the server.
  const achievements = new AchievementsPanel(
    game.assets,
    game.stage,
    game.sounds,
    [...game.content.achievements.values()],
    [...game.content.skills.values()],
    [...game.content.collections.values()],
    (title) => session.setTitle(title),
    () => {
      presence.paused = false;
    },
  );
  if (visit.latest.progress) achievements.show(visit.latest.progress);
  visit.achievements = achievements;
  // The wardrobe (lot 5.8b): free cosmetics earned by playing; a look worn by the server, seen by everyone.
  const wardrobe = new WardrobePanel(
    game.assets,
    game.stage,
    game.sounds,
    [...game.content.cosmetics.values()],
    [...game.content.skills.values()],
    [...game.content.collections.values()],
    (look) => session.setLook(look),
    () => {
      presence.paused = false;
    },
  );
  if (visit.latest.progress) wardrobe.show(visit.latest.progress);
  visit.wardrobe = wardrobe;
  // Day and night (lot 5.7): the common clock at the server's time, the world tinted by the hour, lamps
  // glowing at night, the hour in the HUD.
  const daylight = new Daylight(game.stage, game.content.clock, (def) => game.content.objects.get(def)?.light);
  if (visit.clockOffset !== undefined) daylight.setServerTime(Date.now() + visit.clockOffset);
  if (visit.latest.objects) daylight.setObjects(visit.latest.objects);
  const clockHud = new ClockHud(game.assets, game.stage);
  visit.daylight = daylight;
  visit.clock = clockHud;
  // The Solins (lot 6.3): the balance under the clock, and the merchant's crate where things are sold.
  const solinsHud = new SolinsHud(game.assets, game.stage, game.sounds);
  if (visit.latest.solins !== undefined) solinsHud.show(visit.latest.solins);
  visit.solins = solinsHud;
  const sellPanel = new SellPanel(
    game.assets,
    game.stage,
    game.sounds,
    iconOf,
    (item) => game.content.sellPrice.get(item),
    game.content.economy.counter,
    (crate, item, qty) => {
      if (!actions.sell(crate, item, qty, (request) => session.sell(request))) sellPanel.answered(undefined);
    },
    (crate, item, qty) => {
      const solins = visit.latest.solins ?? 0;
      if (!actions.buy(crate, item, qty, solins, (request) => session.buy(request))) sellPanel.bought(undefined);
    },
    () => {
      presence.paused = false;
    },
  );
  visit.sellPanel = sellPanel;
  if (visit.latest.solins !== undefined) sellPanel.setSolins(visit.latest.solins);
  actions.onBought = (request, spent) => {
    sellPanel.bought(spent === undefined ? undefined : { item: request.item, qty: request.qty, spent });
    if (spent !== undefined) game.sounds.play('sfx.squick.2', { bus: 'ui', vary: 40 });
  };
  actions.onSold = (request, earned) => {
    sellPanel.answered(earned === undefined ? undefined : { item: request.item, qty: request.qty, earned });
    if (earned !== undefined) solinsHud.celebrate(earned, sellPanel.coinsFrom);
  };
  presence.onFrame = (view) => {
    daylight.update(view);
    clockHud.show(daylight.now());
  };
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
  // One panel at a time (every panel listed once here): whether one is open, other than `except`.
  const anyPanelOpen = (except?: { readonly isOpen: boolean }): boolean =>
    [bag, workbench, chest, sellPanel, journal, skills, letters, achievements, wardrobe].some(
      (p) => p !== except && p.isOpen,
    );
  actions.onChest = (slots, held) => chest.show(slots, held);
  actions.onChestGone = () => {
    chest.close();
    presence.say(t('chest.gone'));
  };
  actions.onStation = (object) => {
    if (anyPanelOpen()) return;
    if (object.def === CRATE) {
      sellPanel.open(object.id);
      presence.paused = true;
    } else if (object.def === 'station.workbench') {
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
  // What unlocks recipes (lot 5.4): skill levels and pages, from the progression the server sent.
  const skillRules = [...game.content.skills.values()];
  const pages = [...game.content.collections.values()];
  const unlocked = (unlock: RecipeUnlock): boolean =>
    visit.latest.progress !== undefined && isUnlocked(unlock, visit.latest.progress, skillRules, pages);
  actions.unlocked = unlocked;
  workbench.setUnlocked(unlocked);
  visit.unlocksChanged = () => workbench.setUnlocked(unlocked);
  visit.toolbar = toolbar;
  visit.bag = bag;
  visit.workbench = workbench;
  visit.chest = chest;
  actions.onSlots = (slots, selected) => {
    toolbar.show(slots, selected);
    bag.show(slots);
    workbench.show(slots);
    sellPanel.show(slots);
    visit.building?.refresh(); // the items it can place
  };
  // Keys 1 to 8 choose a toolbar slot, or in build mode an item to place (lot 4.4).
  SLOT_ACTIONS.forEach((action, slot) =>
    presence.keyboard.onPress(action, () => (building.isOpen ? building.choose(slot) : actions.select(slot))),
  );
  presence.keyboard.onPress('wardrobe', () => {
    if (anyPanelOpen(wardrobe)) return; // one panel at a time
    if (wardrobe.isOpen) wardrobe.close();
    else {
      building.close();
      wardrobe.open();
      presence.paused = true;
    }
  });
  presence.keyboard.onPress('achievements', () => {
    if (anyPanelOpen(achievements)) return;
    if (achievements.isOpen) achievements.close();
    else {
      building.close();
      achievements.open();
      presence.paused = true;
    }
  });
  presence.keyboard.onPress('letters', () => {
    if (anyPanelOpen(letters)) return; // one panel at a time
    if (letters.isOpen) letters.close();
    else {
      building.close();
      letters.open();
      presence.paused = true;
    }
  });
  presence.keyboard.onPress('skills', () => {
    if (anyPanelOpen(skills)) return; // one panel at a time
    if (skills.isOpen) skills.close();
    else {
      building.close();
      skills.open();
      presence.paused = true;
    }
  });
  presence.keyboard.onPress('journal', () => {
    if (anyPanelOpen(journal)) return; // one panel at a time
    if (journal.isOpen) journal.close();
    else {
      building.close();
      journal.open();
      presence.paused = true;
    }
  });
  presence.keyboard.onPress('bag', () => {
    if (anyPanelOpen(bag)) return; // one panel at a time
    building.close(); // the bag and build mode do not mix
    if (bag.isOpen) {
      bag.close();
      bag.close(); // the bag key closes even while holding a stack
    } else {
      bag.open();
      presence.paused = true;
    }
  });
  // Escape: closes what is open (a panel, the access screens, the game menu), or opens the game menu.
  presence.keyboard.onPress('cancel', () => {
    if (building.isOpen && !bag.isOpen) {
      building.cancel(); // what is carried goes back first, then build mode closes
    } else if (anyPanelOpen()) {
      journal.close();
      skills.close();
      letters.close();
      achievements.close();
      wardrobe.close();
      bag.close();
      workbench.close();
      chest.close();
      sellPanel.close();
    } else if (overlay === 'access') openGameMenu();
    else if (overlay === 'menu') closeGameMenu();
    else if (!currentMenu()) openGameMenu();
  });
  const wheel = (event: WheelEvent): void => {
    if (anyPanelOpen() || event.deltaY === 0) return;
    if (building.isOpen) building.cycle(event.deltaY > 0 ? 1 : -1);
    else actions.cycle(event.deltaY > 0 ? 1 : -1);
  };
  game.stage.app.canvas.addEventListener('wheel', wheel, { passive: true });
  const stopWheel = (): void => game.stage.app.canvas.removeEventListener('wheel', wheel);
  actions.onSlots(actions.slots, actions.selected);
  if (visit.latest.resources) actions.setResources(visit.latest.resources);
  if (visit.latest.farm) actions.setFarm(visit.latest.farm.soil, visit.latest.farm.crops);
  if (visit.latest.objects) actions.setObjects(visit.latest.objects);
  // What arrived before the island was shown lay there already: shown lying, without a fall.
  if (visit.latest.drops) actions.setDrops(visit.latest.drops, true);
  if (visit.latest.slots) actions.setSlots(visit.latest.slots);
  // The game menu (lot 3.8): resume, settings, access (codes and members, lot 3.7, for who may invite or
  // manage), leave. The game keeps running behind it: the island is shared, nothing is paused but the player.
  let overlay: 'menu' | 'access' | 'settings' | 'extend' | undefined;
  let gameMenu: MenuPanel | undefined;
  const resume = (): void => {
    overlay = undefined;
    presence.paused = false;
  };
  const closeGameMenu = (): void => {
    if (gameMenu && currentMenu() === gameMenu) hideMenu();
    gameMenu = undefined;
    resume();
    game.sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.5, vary: -200 });
  };
  /** The permissions the open game menu was made with: its entries depend on them. */
  let gameMenuPermissions = 0;
  const openGameMenu = (quiet = false): void => {
    if (anyPanelOpen() || visit.planner?.busy || visit.ended) return;
    building.close();
    const permissions = visit.role?.permissions ?? 0;
    gameMenuPermissions = permissions;
    presence.paused = true;
    overlay = 'menu';
    gameMenu = new MenuPanel(game.assets, game.stage, {
      title: island.islandName,
      body: t('menu.body'),
      buttons: [
        { label: t('menu.resume'), action: closeGameMenu },
        {
          label: t('settings.button'),
          action: () => {
            overlay = 'settings';
            visit.settings = openSettings(game, () => {
              visit.settings = undefined;
              openGameMenu();
            });
          },
        },
        // Every member sees who is on the island, what each may do and the register of its extensions (lot 4.7).
        {
          label: t('access.button'),
          action: () => {
            overlay = 'access';
            show(accessMenu(game, island.islandId, () => visit.role ?? NO_ROLE, openGameMenu));
          },
        },
        ...(can(permissions, 'build')
          ? [
              {
                label: t('menu.build'),
                action: () => {
                  closeGameMenu();
                  building.open();
                },
              },
            ]
          : []),
        ...(can(permissions, 'manage')
          ? [
              {
                label: t('menu.extend'),
                action: () => {
                  hideMenu();
                  gameMenu = undefined;
                  overlay = 'extend';
                  planner.open();
                },
              },
            ]
          : []),
        { label: t('menu.leave'), action: () => void session.leave().then(() => end()) },
      ],
    });
    show(gameMenu);
    if (!quiet) game.sounds.play('sfx.bip.1', { bus: 'ui', volume: 0.7 });
  };
  visit.resetOverlay = () => {
    overlay = undefined;
    gameMenu = undefined;
  };
  // Extensions (phase 4): planned from the game menu, for who may manage the island.
  const planner = new ExtensionPlanner(
    game,
    presence,
    actions,
    island.islandId,
    (request) => visit.extend(request),
    resume,
  );
  visit.planner = planner;
  // Build mode (lot 4.4): C, or the game menu, for who may build; it can open the planner for who may manage.
  const building = new BuildMode(
    game,
    presence,
    actions,
    () => visit.role?.permissions ?? 0,
    () => {
      overlay = 'extend';
      presence.paused = true;
      planner.open();
    },
    () => undefined,
  );
  visit.building = building;
  actions.onCarry = () => building.refresh();
  presence.keyboard.onPress('build', () => {
    if (anyPanelOpen() || overlay || planner.busy || visit.ended) return;
    building.toggle();
  });
  presence.keyboard.onPress('take', () => actions.take());
  presence.keyboard.onPress('turn', () => actions.turn());
  if (visit.latest.shape) actions.setShape(visit.latest.shape.modules, visit.latest.shape.decor);
  const menuButton = new Button(game.assets, t('menu.button'), 70, () => {
    if (overlay === 'menu') closeGameMenu();
    else if (!currentMenu()) openGameMenu();
  });
  menuButton.element.setAttribute('aria-keyshortcuts', 'Escape');
  visit.menuButton = menuButton;
  const visitorHint = new Label(game.assets, t('visitor.hint'), FONTS.body, COLOURS.light);
  visitorHint.visible = false;
  visit.visitorHint = visitorHint;
  game.stage.ui.addChild(menuButton, visitorHint);
  visit.onRole = (role) => {
    visitorHint.visible = role.role === 'visitor';
    building.refresh(); // closes when building is no longer allowed
    // A game menu opened before the role came (right on arrival) or before it changed is made again, quietly:
    // "Construire" and "Agrandir l'île" appear or go with what the player may now do.
    if (gameMenu && currentMenu() === gameMenu && role.permissions !== gameMenuPermissions) openGameMenu(true);
  };
  if (visit.role) visit.onRole(visit.role);
  const stopLayout = game.stage.onResize(({ width, uiScale }) => {
    menuButton.scale.set(uiScale);
    menuButton.position.set(width - (70 + 8) * uiScale, 8 * uiScale);
    visitorHint.scale.set(uiScale);
    visitorHint.position.set(width - (visitorHint.textWidth + 8) * uiScale, (8 + 27 + 6) * uiScale);
  });
  visit.unsubscribe = () => {
    stopLayout();
    stopWheel();
    game.stage.app.ticker.remove(stepTick);
  };
}
