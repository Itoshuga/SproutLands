// Crops (lot 3.4): growth counted from server times, never simulated, so an island may stay unloaded for
// days and find its crops exactly where they should be (data model §3, hypothesis H-08). A crop that needs
// water grows only while its soil is watered; dry soil pauses it, and nothing ever dies of an absence.
import type { CropThing, SoilTile } from '../island/document.ts';

export interface CropRule {
  readonly seedItem: string;
  readonly produce: { readonly item: string; readonly min: number; readonly max: number };
  /** Growing time, watered, from seed to ripe. */
  readonly growthMs: number;
  /** Where each stage starts, as a share of the growth (0 first, 1 ripe). */
  readonly stages: readonly number[];
  readonly needsWater: boolean;
}

/** How much a crop has grown at `now`: what it had at `progressAt`, plus its watered time since. */
export function cropProgress(crop: CropThing, soil: SoilTile | undefined, rule: CropRule, now: number): number {
  const growing = rule.needsWater
    ? Math.max(0, Math.min(now, soil?.wateredUntil ?? 0) - crop.progressAt)
    : Math.max(0, now - crop.progressAt);
  return Math.min(rule.growthMs, crop.progressMs + growing);
}

/** The stage a growth reaches (index into the rule's stages). */
export function cropStage(rule: CropRule, progress: number): number {
  let stage = 0;
  rule.stages.forEach((from, i) => {
    if (progress >= from * rule.growthMs) stage = i;
  });
  return stage;
}

export const isRipe = (rule: CropRule, progress: number): boolean => progress >= rule.growthMs;

/**
 * The crop with its growth counted up to `now`, so that its soil's watering can change without changing
 * the past (watering again extends the future, never rewrites what has grown).
 */
export function settleCrop(crop: CropThing, soil: SoilTile | undefined, rule: CropRule, now: number): CropThing {
  return { ...crop, progressMs: cropProgress(crop, soil, rule, now), progressAt: now };
}
