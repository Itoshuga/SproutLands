// Shape of every content file. Stable identifiers are namespaced by kind ("item.carrot") and are never
// renamed once released: saves reference them (data model §1).
import { PROGRESS_KINDS } from '@cozy/shared';
import { z } from 'zod';

const SLUG = '[a-z][a-z0-9-]*(\\.[a-z0-9-]+)*';
const id = (kind: string) => z.string().regex(new RegExp(`^${kind}\\.${SLUG}$`), `must look like "${kind}.name"`);

export const ItemId = id('item');
export const CropId = id('crop');
export const ToolId = id('tool');
export const RecipeId = id('recipe');
export const StationId = id('station');
export const PlaceableId = id('object');
export const ResourceId = id('resource');
export const DecorId = id('decor');
export const ModuleTemplateId = id('module');
export const SkillId = id('skill');
export const CollectionId = id('collection');
export const QuestId = id('quest');
export const AchievementId = id('achievement');
export const CosmeticId = id('cosmetic');
/** Atlas frame id from the asset manifest, e.g. "icons.crops/carrot" or "crops/carrot.stage0". */
export const SpriteRef = z.string().regex(new RegExp(`^${SLUG}/${SLUG}(/\\d+)?$`), 'must be an atlas frame id');
/** Atlas animation prefix whose four directions exist, e.g. "character.player/till". */
export const AnimationRef = z.string().regex(new RegExp(`^${SLUG}/${SLUG}$`), 'must be an atlas animation prefix');

const positiveInt = z.number().int().positive();
/** A sheet of named sprites in the atlas, e.g. "buildings.house-walls" (frames "buildings.house-walls/floor"). */
const SheetRef = z.string().regex(new RegExp(`^${SLUG}$`), 'must be an atlas sheet id');

/**
 * The parts a house is composed of (lot 4.6), named frames of its sheets: the walls round the floor (their
 * corners and edges, the floor, a window of the front wall), and the roof by rows (top edge, shingles above
 * the ridge, the ridge, shingles below it, the eaves), with plain variants and a chimney.
 */
export const HOUSE_WALL_PARTS = [
  'top-left',
  'top',
  'top-right',
  'left',
  'floor',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right',
  'window',
] as const;
export const HOUSE_ROOF_ROWS = ['top', 'upper', 'ridge', 'lower', 'bottom'] as const;
export const HOUSE_ROOF_VARIANTS = 4;
export const HOUSE_ROOF_PARTS = [
  ...HOUSE_ROOF_ROWS.flatMap((row) => [`${row}-left`, row, `${row}-right`]),
  ...Array.from({ length: HOUSE_ROOF_VARIANTS }, (_, i) => [`upper-${i + 1}`, `lower-${i + 1}`]).flat(),
  'chimney',
] as const;

/** The tabs of a station, in their order (lot 4.5). */
export const RECIPE_CATEGORIES = ['material', 'tool', 'building', 'furniture', 'decoration'] as const;
export type RecipeCategory = (typeof RECIPE_CATEGORIES)[number];

export const Item = z.strictObject({
  id: ItemId,
  category: z.enum(['seed', 'crop', 'material', 'tool', 'forage', 'placeable']),
  icon: SpriteRef,
  stackSize: positiveInt.max(999),
});

export const Tool = z.strictObject({
  id: ToolId,
  item: ItemId,
  action: z.enum(['till', 'water', 'chop', 'mine']),
  animation: AnimationRef,
  cooldownMs: positiveInt.max(10_000),
});

export const Crop = z.strictObject({
  id: CropId,
  seedItem: ItemId,
  produce: z.strictObject({ item: ItemId, min: positiveInt, max: positiveInt }),
  /** Watered growing time from sowing to ripeness. Balance value: tuned by playtests. */
  growthMs: positiveInt,
  /** Visual stages: the first starts at progress 0, the last (ripe) at progress 1. */
  stages: z.array(z.strictObject({ fromProgress: z.number().min(0).max(1), sprite: SpriteRef })).min(2),
  /** GDD rule D1: without water the crop pauses, it never dies. */
  needsWater: z.boolean(),
  regrows: z.boolean(),
});

const Stack = z.strictObject({ item: ItemId, qty: positiveInt });

export const Recipe = z.strictObject({
  id: RecipeId,
  /** Where the station shows it (lot 4.5): one tab per category, in this order. */
  category: z.enum(RECIPE_CATEGORIES),
  station: StationId,
  inputs: z.array(Stack).min(1),
  outputs: z.array(Stack).min(1),
  durationMs: z.number().int().min(0),
  /**
   * What unlocks it (lot 5.4): a level of a skill, or a page of the collection completed. Known from the
   * start when absent; a recipe known today never gains a condition (no character loses what it makes).
   */
  unlock: z
    .union([
      z.strictObject({ skill: z.string().regex(/^skill\.[a-z0-9-]+$/), level: positiveInt }),
      z.strictObject({ collection: z.string().regex(/^collection\.[a-z0-9-]+$/) }),
    ])
    .optional(),
});

/**
 * A crafting station, placed on an island like a resource (lot 3.5): its footprint from the anchor tile
 * (bottom-left) rightwards and upwards, whether it blocks the way, and the land it stands on.
 */
export const Station = z.strictObject({
  id: StationId,
  sprite: SpriteRef,
  footprint: z.strictObject({ width: positiveInt.max(3), height: positiveInt.max(3) }),
  blocking: z.boolean(),
  on: z.enum(['ground', 'grass']),
});

/** An atlas tileset id, e.g. "objects.fences" (its frames are "objects.fences#index"). */
const TilesetRef = z.string().regex(new RegExp(`^${SLUG}$`), 'must be an atlas tileset id');

/**
 * How a placed object looks (lot 3.6): one sprite (a sign); a tile joined to its neighbours of the same
 * kind, chosen by which of the four are there (a fence: `frames` gives the tile of the tileset for each
 * mask, north 1, east 2, south 4, west 8); a flat tile joined to its 8 neighbours by the tileset's blob
 * table, under everything that stands (a path); or a chest that opens (its animation's first frame is the
 * closed chest). A flat sprite lies on the floor under everything that stands (a rug, lot 4.5).
 */
export const ObjectLook = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('sprite'), sprite: SpriteRef }),
  z.strictObject({
    kind: z.literal('connected'),
    tileset: TilesetRef,
    frames: z.array(z.number().int().min(0)).length(16),
  }),
  z.strictObject({ kind: z.literal('blob'), tileset: TilesetRef }),
  z.strictObject({ kind: z.literal('chest'), animation: AnimationRef }),
  z.strictObject({ kind: z.literal('flat'), sprite: SpriteRef }),
  z.strictObject({
    kind: z.literal('house'),
    walls: SheetRef,
    roof: SheetRef,
    /** Its animation, from open to closed. */
    door: AnimationRef,
    /** Columns of the front wall with a window. */
    windows: z.array(z.number().int().min(0)),
    /** The column the chimney stands over. */
    chimney: z.number().int().min(0).optional(),
  }),
]);

/** An object the player places from an item, and takes back with a tool (lot 3.6). */
export const Placeable = z.strictObject({
  id: PlaceableId,
  /** The item that places it, and that it gives back when taken. */
  item: ItemId,
  look: ObjectLook,
  /** Three tiles at most each way; a house up to eight (lot 4.6). */
  footprint: z.strictObject({ width: positiveInt.max(8), height: positiveInt.max(8) }),
  blocking: z.boolean(),
  on: z.enum(['ground', 'grass']),
  /** The tool actions that take it back: the axe for wood, the pickaxe for stone; none: build mode only. */
  removedWith: z.array(z.enum(['chop', 'mine'])),
  /** Slots it stores (a chest); it is taken back only when empty. */
  storage: positiveInt.max(64).optional(),
  /** It gives light at night (lot 5.7): the radius of its glow, in tiles. Seen only, never gameplay. */
  light: z.number().min(1).max(6).optional(),
  /** What it sounds like underfoot, for an object one walks on (a path, lot 3.8). */
  surface: z.enum(['grass', 'sand', 'soil', 'stone', 'wood']).optional(),
  /**
   * Laid on the floor (lot 4.5): what stands may be placed over it. Flat looks (a path, a rug) lie on the
   * floor, and only they; they never block.
   */
  layer: z.literal('floor').optional(),
  /**
   * A house (lot 4.6): walls round an interior, the door in the front wall at this column, side walls this
   * many pixels thick over the tiles beside it.
   */
  house: z.strictObject({ door: z.number().int().min(0), sideWall: positiveInt.max(15) }).optional(),
  /** How many an island may hold (one house). */
  limit: positiveInt.max(99).optional(),
});

/** Natural resource placed on an island (trees, rocks, flowers...). Harvest data arrives in phase 3. */
/**
 * What a resource gives and how: the tool it takes (the bare hand for picking), the hits before it gives
 * (one for a flower, several for a tree), its drops, and the server time it takes to grow back (none: it
 * is gone for good once taken).
 */
export const Harvest = z.strictObject({
  tool: z.enum(['hand', 'axe', 'pickaxe']),
  hits: positiveInt.max(20),
  drops: z.array(z.strictObject({ item: ItemId, min: z.number().int().min(0), max: positiveInt })).min(1),
  regrowMs: positiveInt.optional(),
  /** What stays while it grows back (a felled tree's stump), and whether it blocks the way. */
  remains: z.strictObject({ sprite: SpriteRef, blocking: z.boolean() }).optional(),
  /**
   * How it falls when felled (an animation, lot 4.9): its wood then lies along its trunk. The pack's own for
   * the oak and the fruit trees, composed at build time for the young tree (lot 4.11).
   */
  fall: SpriteRef.optional(),
  /**
   * The fruit it bears (lot 4.10), drawn over it: one hit of its tool shakes it all to the ground, and it
   * grows back after `regrowMs`. `at`: each fruit where the pack draws it in the crown (its centre, in source
   * pixels from the tree's base): as many fall, each from there. `hanging` and `grow`: the fruit's layer
   * (animations: still, growing back), with the crown's own animation as it grows back.
   */
  fruit: z
    .strictObject({
      item: ItemId,
      at: z
        .array(z.strictObject({ x: z.number().int(), y: z.number().int() }))
        .min(1)
        .max(8),
      regrowMs: positiveInt,
      hanging: SpriteRef,
      grow: SpriteRef,
      crownGrow: SpriteRef,
    })
    .optional(),
});

export const Resource = z.strictObject({
  id: ResourceId,
  sprite: SpriteRef,
  /** Tiles covered, from the anchor tile (bottom-left) rightwards and upwards. */
  footprint: z.strictObject({ width: positiveInt.max(3), height: positiveInt.max(3) }),
  /** Blocks movement and placement (collisions arrive in lot 2.5). */
  blocking: z.boolean(),
  on: z.enum(['ground', 'grass']),
  harvest: Harvest.optional(),
});

/** Purely visual element on the water around an island. */
export const Decor = z.strictObject({ id: DecorId, sprite: SpriteRef });

const Tile = z.strictObject({ x: z.number().int(), y: z.number().int() });
const Placement = <T extends z.ZodType<string>>(def: T) =>
  z.strictObject({ def, x: z.number().int(), y: z.number().int() });

/** Hand-composed module (data model §4); its rules are checked with @cozy/shared's joining rules. */
export const ModuleTemplate = z.strictObject({
  id: ModuleTemplateId,
  terrain: z.array(z.string()),
  spawn: Tile,
  dock: z.strictObject({
    x: z.number().int(),
    y: z.number().int(),
    facing: z.enum(['north', 'east', 'south', 'west']),
  }),
  resources: z.array(Placement(ResourceId)),
  decor: z.array(Placement(DecorId)),
  /** Objects placed from the start (the workbench, lot 3.5). */
  objects: z.array(Placement(StationId)),
});

/**
 * A hand-made extension module (phase 4, data model §4): terrain and natural things, positions local to
 * the module. Its sand ring lets it face the sea on any side; it is checked joined to the island.
 */
export const ExtensionTemplate = z.strictObject({
  id: ModuleTemplateId,
  terrain: z.array(z.string()),
  resources: z.array(Placement(ResourceId)),
  decor: z.array(Placement(DecorId)),
});

/** What the n-th extension costs: of each item, `base + step × (n − 1)` (hypothesis H-15). */
export const ExtensionCost = z.strictObject({
  items: z.array(z.strictObject({ item: ItemId, base: z.number().int().min(0), step: z.number().int().min(0) })).min(1),
  /** The share paid in Solins (lot 6.5), to the account `sink.extensions`: `base + step × (n − 1)`. */
  solins: z.strictObject({ base: z.number().int().min(0), step: z.number().int().min(0) }).optional(),
});

/**
 * A skill (phase 5, lot 5.1): the experience each level needs, rising (hypotheses for playtests), and what
 * gives it: an action the server applied, for the content ids `of` matches (an id, or a prefix ending "*").
 * A skill may have no source yet (fishing, until phase 7).
 */
export const Skill = z.strictObject({
  id: SkillId,
  levels: z.array(positiveInt).min(1).max(30),
  sources: z.array(
    z.strictObject({
      on: z.enum(PROGRESS_KINDS),
      of: z
        .string()
        .regex(/^[a-z]+(\.[a-z0-9-]+)*(\.\*)?$/)
        .optional(),
      xp: positiveInt,
    }),
  ),
  /** Bonuses earned by playing (lot 5.3): from a level on, a chance of one more of a harvest or a craft. */
  perks: z
    .array(
      z.strictObject({
        level: positiveInt,
        on: z.enum(['gathered', 'crafted']),
        of: z
          .string()
          .regex(/^[a-z]+(\.[a-z0-9-]+)*(\.\*)?$/)
          .optional(),
        chance: z.number().gt(0).max(0.5),
      }),
    )
    .optional(),
});

/**
 * A page of the collection (lot 5.2): items a character finds by holding each one once, in the order the
 * page shows them. At most 24, the grid of one page.
 */
export const CollectionPage = z.strictObject({ id: CollectionId, items: z.array(ItemId).min(1).max(24) });

/**
 * A letter (lot 5.5): an optional goal counted from the actions the server applied, its reward received once,
 * and the letter that comes before it in its chain.
 */
export const Quest = z.strictObject({
  id: QuestId,
  after: QuestId.optional(),
  goal: z.strictObject({
    on: z.enum(PROGRESS_KINDS),
    of: z
      .string()
      .regex(/^[a-z]+(\.[a-z0-9-]+)*(\.\*)?$/)
      .optional(),
    count: positiveInt.max(999),
  }),
  reward: z.array(Stack).min(1).max(4),
  /** Solins given with the reward (lot 6.5), once, from the account `source.letters`. */
  solins: positiveInt.max(10_000).optional(),
});

/** What an achievement or a cosmetic needs: read from the progression the server keeps. */
const Needs = z.union([
  z.strictObject({ skill: SkillId, level: positiveInt }),
  z.strictObject({ found: positiveInt }),
  z.strictObject({ collection: CollectionId }),
  z.strictObject({ letters: positiveInt }),
]);

/** An achievement (lot 5.6): read from the progression, it gives a free title. */
export const Achievement = z.strictObject({ id: AchievementId, needs: Needs });

/**
 * A free cosmetic of the wardrobe (lot 5.8b): a value of a look family, worn from the start (no needs) or
 * earned by playing. Never sold here: paid looks will be entitlements apart (CLAUDE.md §7).
 */
export const Cosmetic = z.strictObject({
  id: CosmeticId,
  family: z.enum(['fur', 'collar', 'hat']),
  value: z.string().regex(/^[a-z]+$/),
  needs: Needs.optional(),
});

/**
 * Prices in Solins (phase 6, lot 6.2, hypotheses for playtests): what the merchant's crate pays for each
 * item, the items it never takes (the tools, which cannot be had again), what the counter sells, and how
 * much more a craft may sell for than its inputs. The build refuses any way to make Solins from nothing.
 */
export const Economy = z.strictObject({
  prices: z.array(z.strictObject({ item: ItemId, sell: positiveInt.max(100_000) })),
  unsellable: z.array(ItemId),
  counter: z.array(z.strictObject({ item: ItemId, buy: positiveInt.max(100_000) })),
  maxCraftMarkup: z.number().min(1).max(5),
});

/** The common clock (lot 5.7, P5-4): real time in a game day, between 6 minutes and 4 hours. */
export const Clock = z.strictObject({ dayMs: z.number().int().min(360_000).max(14_400_000) });

/** Semantic version of the content: saves record it, and migrations key on it. */
export const ContentVersion = z.strictObject({ contentVersion: z.string().regex(/^\d+\.\d+\.\d+$/) });

export const RawContent = z.strictObject({
  version: ContentVersion,
  items: z.array(Item),
  tools: z.array(Tool),
  crops: z.array(Crop),
  recipes: z.array(Recipe),
  stations: z.array(Station),
  objects: z.array(Placeable),
  resources: z.array(Resource),
  decor: z.array(Decor),
  modules: z.array(ModuleTemplate),
  /** Extension modules (phase 4). */
  extensions: z.array(ExtensionTemplate),
  extensionCost: ExtensionCost,
  /** Farming rules (balance values, hypothesis H-08): how long a watering keeps the soil wet. */
  farming: z.strictObject({ waterLastsMs: positiveInt }),
  /** What every new character starts with, in this order (tools first: they land in the toolbar). */
  starterKit: z.array(Stack).max(32),
  /** Skills (phase 5). */
  skills: z.array(Skill),
  /** The pages of the collection (lot 5.2), in order. */
  collections: z.array(CollectionPage),
  /** The letters (lot 5.5), in the order the journal shows them. */
  quests: z.array(Quest),
  /** Achievements and their titles (lot 5.6), in order. */
  achievements: z.array(Achievement),
  /** The free cosmetics of the wardrobe (lot 5.8b), in the order it shows them. */
  cosmetics: z.array(Cosmetic),
  /** The common clock (lot 5.7). */
  clock: Clock,
  /** Prices in Solins (lot 6.2). */
  economy: Economy,
});

export type Item = z.infer<typeof Item>;
export type Tool = z.infer<typeof Tool>;
export type Crop = z.infer<typeof Crop>;
export type Recipe = z.infer<typeof Recipe>;
export type Station = z.infer<typeof Station>;
export type Placeable = z.infer<typeof Placeable>;
export type ObjectLook = z.infer<typeof ObjectLook>;
export type Resource = z.infer<typeof Resource>;
export type Harvest = z.infer<typeof Harvest>;
export type Stack = z.infer<typeof Stack>;
export type Decor = z.infer<typeof Decor>;
export type ModuleTemplate = z.infer<typeof ModuleTemplate>;
export type ExtensionTemplate = z.infer<typeof ExtensionTemplate>;
export type ExtensionCost = z.infer<typeof ExtensionCost>;
export type RawContent = z.infer<typeof RawContent>;
export type Skill = z.infer<typeof Skill>;
export type CollectionPage = z.infer<typeof CollectionPage>;
export type Quest = z.infer<typeof Quest>;
export type Achievement = z.infer<typeof Achievement>;
export type Cosmetic = z.infer<typeof Cosmetic>;
export type Economy = z.infer<typeof Economy>;
