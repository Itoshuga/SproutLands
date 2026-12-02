// Depth sorting at a low cost (lot 3.9). Things of the world (resources, crops, objects, characters) are
// drawn in the order of their depth: zIndex = y × 1000 + x, from their anchor. PixiJS batches a sorted
// group again, entirely, whenever one of its depths or visibilities changes: with a farmed island
// (thousands of sprites) and characters walking, that was a full rebuild every frame, and slow computers
// or software rendering could not keep up. Two answers:
// - the things are grouped by the row of their anchor (32 pixels of y), each row a render group of its
//   own: a change rebuilds one row (a few dozen sprites), never the island. Rows are drawn top to bottom
//   and sorted inside, which is exactly the order of the depths;
// - a moving sprite's depth is only written when its place among its neighbours changes, that is when it
//   passes in front of or behind one (`staysInOrder`).
// Whole rows are culled against the view (one switch per row, not per sprite).
import { TILE } from '@cozy/shared';
import { Container } from 'pixi.js';
import type { ViewRect } from './camera.ts';

interface Ordered {
  readonly zIndex: number;
}

/**
 * The height of a row, in world source pixels: two tiles. A row of one tile made the most rows to draw
 * (each is drawn on its own); four, the most sprites to batch again when one changes. Measured: two and
 * four both keep every budget, two batches less.
 */
const ROW = 2 * TILE;

/** How far a thing reaches above its anchor (the tallest trees), and below it, in world source pixels. */
const REACH_ABOVE = 48;
const REACH_BELOW = 4;

/**
 * Whether a sprite, moved to `depth`, still sits between its neighbours in its parent's drawn order (the
 * sorted children). `depthOf` gives each neighbour's true depth: a moving neighbour's zIndex may be stale.
 */
export function staysInOrder<T extends Ordered>(
  children: readonly T[],
  sprite: T,
  depth: number,
  depthOf: (child: T) => number,
): boolean {
  const at = children.indexOf(sprite);
  if (at < 0) return false;
  const before = children[at - 1];
  const after = children[at + 1];
  return (before === undefined || depthOf(before) <= depth) && (after === undefined || depth <= depthOf(after));
}

/** The row of an anchor: rows are drawn in this order, top to bottom. */
export const rowOf = (y: number): number => Math.floor(y / ROW);

export class DepthLayer {
  /** The rows, top to bottom; a render group, so that switching rows on and off rebuilds only this list. */
  readonly container = new Container();
  readonly #rows = new Map<number, Container>();
  /** Rows holding something taller than the trees (a house's roof, lot 4.6): how far it reaches above. */
  readonly #reach = new Map<number, number>();

  constructor() {
    this.container.sortableChildren = true;
    this.container.enableRenderGroup();
  }

  /** The row container of an anchor at `y`, made on first use. */
  row(y: number): Container {
    const index = rowOf(y);
    let row = this.#rows.get(index);
    if (!row) {
      row = new Container();
      row.sortableChildren = true;
      row.zIndex = index;
      row.enableRenderGroup();
      this.container.addChild(row);
      this.#rows.set(index, row);
    }
    return row;
  }

  /**
   * Puts a sprite whose zIndex is already its depth in the row of its anchor `y`; `reach`: how far it rises
   * above its anchor, when farther than the tallest trees (its row is drawn while that height is in view).
   */
  add(sprite: Container, y: number, reach = REACH_ABOVE): void {
    const row = this.row(y);
    if (sprite.parent !== row) row.addChild(sprite);
    const index = rowOf(y);
    if (reach > (this.#reach.get(index) ?? REACH_ABOVE)) this.#reach.set(index, reach);
  }

  remove(sprite: Container): void {
    sprite.parent?.removeChild(sprite);
  }

  /** Rows that can touch the drawn viewport (the view plus a tile) are drawn; the others are not. */
  cull(view: ViewRect): void {
    const top = view.top - TILE;
    const bottom = view.top + view.height + TILE;
    for (const [index, row] of this.#rows) {
      const reach = this.#reach.get(index) ?? REACH_ABOVE;
      const visible = index * ROW + ROW + REACH_BELOW > top && index * ROW - reach < bottom;
      if (row.visible !== visible) row.visible = visible;
    }
  }

  /** Every sprite of every row (development checks and tests). */
  *sprites(): Generator<Container> {
    for (const row of this.#rows.values()) yield* row.children;
  }
}
