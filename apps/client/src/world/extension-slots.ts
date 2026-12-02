// Choosing among the places where the island may grow (phase 4, lot 4.3), pure rules of the planner: the
// place nearest a point (the player, when the planner opens) and the next place in a direction (arrows).
import { MODULE_SIZE, TILE } from '@cozy/shared';

export interface Slot {
  readonly mx: number;
  readonly my: number;
}

export type Direction = 'up' | 'down' | 'left' | 'right';

const STEPS: Readonly<Record<Direction, readonly [number, number]>> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

/** The world point at the centre of a place, in source pixels. */
export function slotCentre(slot: Slot): { x: number; y: number } {
  return { x: (slot.mx + 0.5) * MODULE_SIZE * TILE, y: (slot.my + 0.5) * MODULE_SIZE * TILE };
}

/** The index of the place nearest a world point (the first of equals), or -1 when there is none. */
export function nearestSlot(slots: readonly Slot[], point: { x: number; y: number }): number {
  let best = -1;
  let distance = Infinity;
  slots.forEach((slot, i) => {
    const centre = slotCentre(slot);
    const d = Math.hypot(centre.x - point.x, centre.y - point.y);
    if (d < distance) [best, distance] = [i, d];
  });
  return best;
}

/**
 * The index of the place an arrow leads to from `from`: among the places that way, the nearest, a step
 * aside counting twice a step along, and between equals the better aligned (so that "up" prefers the place
 * straight above to one as near but aside); -1 when there is none that way.
 */
export function slotTowards(slots: readonly Slot[], from: Slot, direction: Direction): number {
  const [dx, dy] = STEPS[direction];
  let best = -1;
  let score = Infinity;
  let bestAside = Infinity;
  slots.forEach((slot, i) => {
    const ax = slot.mx - from.mx;
    const ay = slot.my - from.my;
    const along = ax * dx + ay * dy;
    if (along <= 0) return;
    const aside = Math.abs(ax * dy - ay * dx);
    const s = along + 2 * aside;
    if (s < score || (s === score && aside < bestAside)) [best, score, bestAside] = [i, s, aside];
  });
  return best;
}
