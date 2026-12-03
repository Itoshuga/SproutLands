// What a tool knocks out of a tree or a rock falls to the ground (lot 4.9), and whoever comes near picks it
// up. The server decides who, from where it knows the characters stand, so that two players never both get
// the same thing; nothing on the ground ever goes away by itself, and a full bag leaves it lying there.
// Pure: the server applies it with its clock, its random source and its positions (authority); the client
// asks the same questions to show what will happen (a full bag said at once).
import type { GroundDrop, IslandDocument } from '../island/document.ts';
import { TILE } from '../island/terrain.ts';
import { addItem, roomFor, type Slot, type Stack, type StackSize } from '../inventory.ts';
import { SUBPIXELS } from '../movement.ts';

/** How near the feet a thing on the ground must lie to fly to a character: two tiles. */
export const PICKUP_RADIUS = 2 * TILE;
/** A thing knocked out pops up and bounces before it lies still (the client's animation lasts as long). */
export const DROP_LANDING_MS = 600;
/** A tree's crown meets the ground this long after it starts to fall (the pack's fall: 6 frames of 100 ms). */
export const TREE_FALL_MS = 600;
/** It lies still this long before it may fly to someone: one sees it on the ground. */
export const PICKUP_DELAY_MS = 250;
/** Who knocked it out alone may take it for this long once it is ready; then anyone allowed may. */
export const PICKUP_PRIORITY_MS = 3_000;
/**
 * Beyond this many things on an island's ground, what a hit knocks out lies in stacks, not one by one; and
 * once the ground holds this many, a new stack joins the nearest of the same item (layDrops).
 */
export const MAX_GROUND_DROPS = 400;

/**
 * Lays things just knocked out on the ground (H-24). While it holds fewer than MAX_GROUND_DROPS things, each
 * lies apart. Beyond, each joins the nearest stack of the same item already there: its quantity grows (never
 * ready sooner than the newcomer), nothing is lost and nothing is counted twice. However long players knock
 * things out, an island's ground therefore never holds more than MAX_GROUND_DROPS things plus one per kind
 * of item, which bounds its document, its saves and what every client is sent. `changed`: what lies anew or
 * grew, as it is now.
 */
export function layDrops(
  ground: readonly GroundDrop[],
  fresh: readonly GroundDrop[],
): { drops: GroundDrop[]; changed: GroundDrop[] } {
  const drops = [...ground];
  const changed = new Map<string, GroundDrop>();
  for (const drop of fresh) {
    let nearest = -1;
    if (drops.length >= MAX_GROUND_DROPS) {
      let best = Infinity;
      drops.forEach((d, i) => {
        const distance = (d.x - drop.x) ** 2 + (d.y - drop.y) ** 2;
        if (d.item === drop.item && distance < best) [best, nearest] = [distance, i];
      });
    }
    const joined = drops[nearest];
    if (joined) {
      const grown = { ...joined, qty: joined.qty + drop.qty, readyAt: Math.max(joined.readyAt, drop.readyAt) };
      drops[nearest] = grown;
      changed.set(grown.id, grown);
    } else {
      drops.push(drop);
      changed.set(drop.id, drop);
    }
  }
  return { drops, changed: [...changed.values()] };
}

/** Where a thing knocked out springs from, for the eye (world source pixels), and how long after the hit. */
export interface DropSpring {
  readonly x: number;
  readonly y: number;
  readonly afterMs: number;
}

/** Where things knocked out come from, and how they go. */
export interface DropOrigin {
  /** The bottom centre of the resource, in world source pixels. */
  readonly x: number;
  readonly y: number;
  /** The side a felled tree falls to (−1 left, 1 right): its wood lies along its trunk. None: a burst. */
  readonly fall?: -1 | 1;
}

export interface ScatterContext {
  /** Server time, milliseconds since the epoch. */
  readonly now: number;
  /** A number in [0, 1): where each thing lands. */
  readonly random: () => number;
  readonly newId: () => string;
  /** Whether a tile is land (nothing lands in the water). */
  readonly isLand: (x: number, y: number) => boolean;
  /** Who knocked them out (their character): they have the first pick. */
  readonly by?: string | undefined;
}

/**
 * Things knocked out of a resource, lying around it: one by one (each log apart), or in stacks when the
 * ground of the island already holds many. A felled tree's wood lies along its fallen trunk; a rock's
 * stones burst around it. Nothing lands in the water: a place over it comes back towards the resource.
 */
export function scatterDrops(
  island: IslandDocument,
  stacks: readonly Stack[],
  origin: DropOrigin,
  context: ScatterContext,
): GroundDrop[] {
  const units = stacks.reduce((sum, s) => sum + s.qty, 0);
  const oneByOne = island.drops.length + units <= MAX_GROUND_DROPS;
  const pieces: Stack[] = oneByOne
    ? stacks.flatMap((s) => Array.from({ length: s.qty }, () => ({ item: s.item, qty: 1 })))
    : stacks.filter((s) => s.qty > 0).map((s) => ({ ...s }));
  const readyAt = context.now + (origin.fall ? TREE_FALL_MS : 0) + DROP_LANDING_MS + PICKUP_DELAY_MS;
  const turn = context.random() * Math.PI * 2;
  return pieces.map((piece, i) => {
    let x: number;
    let y: number;
    if (origin.fall) {
      // Along the trunk, from near the stump to where the crown lay, one above and the next below (a pile
      // would hide them under each other).
      const along = pieces.length > 1 ? 5 + (i * 22) / (pieces.length - 1) : 14;
      x = origin.x + origin.fall * (along + (context.random() * 4 - 2));
      y = origin.y - 2 + (i % 2 === 0 ? -3 : 3) + (context.random() * 2 - 1);
    } else {
      // Around the rock, evenly, squashed in depth (seen from above, at an angle).
      const angle = turn + (i * Math.PI * 2) / pieces.length;
      const reach = 6 + context.random() * 5;
      x = origin.x + Math.cos(angle) * reach;
      y = origin.y - 3 + Math.sin(angle) * reach * 0.6;
    }
    const at = onLand(Math.round(x), Math.round(y), origin, context.isLand);
    return {
      id: context.newId(),
      item: piece.item,
      qty: piece.qty,
      x: at.x,
      y: at.y,
      readyAt,
      ...(context.by ? { by: context.by } : {}),
    };
  });
}

/**
 * A fruit tree's fruit shaken off by a hit (lot 4.10): each fruit falls from where it hangs (`hanging`, from
 * the tree's base) and lies beside the trunk on its side, 16 to 20 pixels out and about the base's depth, as
 * the pack's own animation lays it (measured on 2026-12-03); two on one side, one behind the other. Nothing lands in the water. One by one, or in a
 * single stack when the island's ground already holds many. They may be picked up once landed, the one who
 * shook them first.
 */
export function shakeFruit(
  island: IslandDocument,
  item: string,
  hanging: readonly { readonly x: number; readonly y: number }[],
  base: { readonly x: number; readonly y: number },
  context: ScatterContext,
): { drops: GroundDrop[]; springs: Record<string, DropSpring> } {
  const oneByOne = island.drops.length + hanging.length <= MAX_GROUND_DROPS;
  const fruits = oneByOne
    ? hanging.map((at) => ({ at, qty: 1 }))
    : hanging.slice(0, 1).map((at) => ({ at, qty: hanging.length }));
  const readyAt = context.now + DROP_LANDING_MS + PICKUP_DELAY_MS;
  const drops: GroundDrop[] = [];
  const springs: Record<string, DropSpring> = {};
  let [left, right] = [0, 0];
  for (const { at, qty } of fruits) {
    const side = at.x >= 0 ? 1 : -1;
    // Two on one side lie one behind the other (5 pixels apart in depth), not on top of each other.
    const behind = (side === 1 ? right++ : left++) % 2;
    const x = base.x + side * (16 + context.random() * 4);
    const y = base.y - 8 + behind * 5 + context.random() * 4;
    const lands = onLand(Math.round(x), Math.round(y), base, context.isLand);
    const id = context.newId();
    drops.push({ id, item, qty, x: lands.x, y: lands.y, readyAt, ...(context.by ? { by: context.by } : {}) });
    springs[id] = { x: Math.round(base.x + at.x), y: Math.round(base.y + at.y), afterMs: 0 };
  }
  return { drops, springs };
}

/**
 * Where things knocked out spring from, for the eye (world source pixels): out of a felled tree's crown as
 * it meets the ground, a tree's height away on its side; out of a rock's middle.
 */
export function popOrigin(origin: DropOrigin): { x: number; y: number } {
  if (origin.fall) return { x: Math.round(origin.x + origin.fall * 17), y: Math.round(origin.y - 5) };
  return { x: Math.round(origin.x), y: Math.round(origin.y - 5) };
}

/** A place on land: the one asked, or brought back towards the origin (which stands on land). */
function onLand(
  x: number,
  y: number,
  origin: DropOrigin,
  isLand: (tx: number, ty: number) => boolean,
): { x: number; y: number } {
  let px = x;
  let py = y;
  for (let step = 0; step < 4; step++) {
    if (isLand(Math.floor(px / TILE), Math.floor(py / TILE))) return { x: px, y: py };
    px = Math.round((px + origin.x) / 2);
    py = Math.round((py + origin.y) / 2);
  }
  return { x: Math.round(origin.x), y: Math.round(origin.y) - 1 };
}

/** Someone who may pick things up: where the server knows their feet, and their bag. */
export interface Collector {
  readonly id: string;
  /** Feet, in sixteenths of a source pixel. */
  readonly x: number;
  readonly y: number;
  readonly slots: readonly Slot[];
  /** Whether they may pick things up on this island (the harvest permission, lot 3.7). */
  readonly allowed: boolean;
}

/** A thing picked up: by whom, how many, and what is left of it on the ground (0: it is gone). */
export interface Pickup {
  readonly drop: string;
  readonly by: string;
  readonly item: string;
  readonly qty: number;
  readonly left: number;
}

/** Whether a collector may take a drop now, ignoring their bag: it is ready, near enough, and theirs to take. */
export function mayCollect(drop: GroundDrop, collector: Collector, now: number): boolean {
  if (!collector.allowed || now < drop.readyAt) return false;
  if (drop.by !== undefined && drop.by !== collector.id && now < drop.readyAt + PICKUP_PRIORITY_MS) return false;
  return distanceTo(drop, collector) <= PICKUP_RADIUS;
}

/** From a collector's feet to a drop, in source pixels. */
export const distanceTo = (drop: GroundDrop, collector: Pick<Collector, 'x' | 'y'>): number =>
  Math.hypot(collector.x / SUBPIXELS - drop.x, collector.y / SUBPIXELS - drop.y);

/**
 * Whoever may takes what lies near them: each ready drop goes to the nearest collector who may take it and
 * has room (ties: the first by id), as much of it as fits; what does not fit stays on the ground. Each drop
 * goes to one collector at most: two never both get it.
 */
export function collectDrops(
  island: IslandDocument,
  collectors: readonly Collector[],
  stackSize: StackSize,
  now: number,
): { island: IslandDocument; slots: ReadonlyMap<string, readonly Slot[]>; pickups: readonly Pickup[] } {
  if (island.drops.length === 0 || collectors.length === 0) return { island, slots: new Map(), pickups: [] };
  const bags = new Map(collectors.map((c) => [c.id, c.slots]));
  const pickups: Pickup[] = [];
  const drops: GroundDrop[] = [];
  const ordered = [...collectors].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const drop of island.drops) {
    const size = stackSize(drop.item) ?? 1;
    let taker: Collector | undefined;
    let room = 0;
    let best = Infinity;
    for (const collector of ordered) {
      if (!mayCollect(drop, collector, now)) continue;
      const fits = roomFor(bags.get(collector.id) ?? collector.slots, drop.item, size);
      const distance = distanceTo(drop, collector);
      if (fits > 0 && distance < best) {
        taker = collector;
        room = fits;
        best = distance;
      }
    }
    if (!taker) {
      drops.push(drop);
      continue;
    }
    const qty = Math.min(room, drop.qty);
    bags.set(taker.id, addItem(bags.get(taker.id) ?? taker.slots, drop.item, qty, size).slots);
    const left = drop.qty - qty;
    pickups.push({ drop: drop.id, by: taker.id, item: drop.item, qty, left });
    if (left > 0) drops.push({ ...drop, qty: left });
  }
  if (pickups.length === 0) return { island, slots: new Map(), pickups: [] };
  const slots = new Map<string, readonly Slot[]>();
  for (const p of pickups) slots.set(p.by, bags.get(p.by) ?? []);
  return { island: { ...island, drops }, slots, pickups };
}
