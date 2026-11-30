// Shape of every content file. Stable identifiers are namespaced by kind ("item.carrot") and are never
// renamed once released: saves reference them (data model §1).
import { z } from 'zod';

const SLUG = '[a-z][a-z0-9-]*(\\.[a-z0-9-]+)*';
const id = (kind: string) => z.string().regex(new RegExp(`^${kind}\\.${SLUG}$`), `must look like "${kind}.name"`);

export const ItemId = id('item');
export const CropId = id('crop');
export const ToolId = id('tool');
export const RecipeId = id('recipe');
export const StationId = id('station');
/** Atlas frame id from the asset manifest, e.g. "icons.crops/carrot" or "crops/carrot.stage0". */
export const SpriteRef = z.string().regex(new RegExp(`^${SLUG}/${SLUG}(/\\d+)?$`), 'must be an atlas frame id');
/** Atlas animation prefix whose four directions exist, e.g. "character.player/till". */
export const AnimationRef = z.string().regex(new RegExp(`^${SLUG}/${SLUG}$`), 'must be an atlas animation prefix');

const positiveInt = z.number().int().positive();

export const Item = z.strictObject({
  id: ItemId,
  category: z.enum(['seed', 'crop', 'material', 'tool']),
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
  station: StationId,
  inputs: z.array(Stack).min(1),
  outputs: z.array(Stack).min(1),
  durationMs: z.number().int().min(0),
});

export const Station = z.strictObject({ id: StationId, sprite: SpriteRef });

/** Semantic version of the content: saves record it, and migrations key on it. */
export const ContentVersion = z.strictObject({ contentVersion: z.string().regex(/^\d+\.\d+\.\d+$/) });

export const RawContent = z.strictObject({
  version: ContentVersion,
  items: z.array(Item),
  tools: z.array(Tool),
  crops: z.array(Crop),
  recipes: z.array(Recipe),
  stations: z.array(Station),
});

export type Item = z.infer<typeof Item>;
export type Tool = z.infer<typeof Tool>;
export type Crop = z.infer<typeof Crop>;
export type Recipe = z.infer<typeof Recipe>;
export type Station = z.infer<typeof Station>;
export type RawContent = z.infer<typeof RawContent>;
