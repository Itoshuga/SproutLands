import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { DepthLayer, rowOf, staysInOrder } from '../src/world/depth.ts';

/** A sprite stand-in at an anchor, with the game's depth (y × 1000 + x). */
const thing = (x: number, y: number): Container => {
  const sprite = new Container();
  sprite.position.set(x, y);
  sprite.zIndex = y * 1000 + x;
  return sprite;
};

/** The order things are drawn in: rows top to bottom, each sorted, as PixiJS sorts them. */
const drawnOrder = (layer: DepthLayer): Container[] => {
  layer.container.sortChildren();
  return layer.container.children.flatMap((row) => {
    row.sortChildren();
    return [...row.children];
  });
};

describe('DepthLayer', () => {
  it('draws everything in the order of the depths, across rows', () => {
    const layer = new DepthLayer();
    const things = [
      thing(40, 95),
      thing(10, 14),
      thing(200, 14),
      thing(-300, 63),
      thing(5, 31),
      thing(5, 32),
      thing(600, 200),
      thing(80, 0),
    ];
    for (const t of [...things].reverse()) layer.add(t, t.y);
    const byDepth = [...things].sort((a, b) => a.zIndex - b.zIndex);
    expect(drawnOrder(layer)).toEqual(byDepth);
    expect(rowOf(31)).toBe(0);
    expect(rowOf(32)).toBe(1);
  });

  it('moves a thing to another row, and takes one out', () => {
    const layer = new DepthLayer();
    const [a, b, c] = [thing(0, 10), thing(0, 50), thing(0, 90)];
    for (const t of [a, b, c]) layer.add(t, t.y);
    a.y = 70;
    a.zIndex = 70_000;
    layer.add(a, a.y);
    expect(drawnOrder(layer)).toEqual([b, a, c]);
    layer.remove(b);
    expect(drawnOrder(layer)).toEqual([a, c]);
    expect([...layer.sprites()]).toHaveLength(2);
  });

  it('draws only the rows that can touch the view, tall things above it included', () => {
    const layer = new DepthLayer();
    const [above, inside, tall, below] = [thing(0, 20), thing(0, 200), thing(0, 360 + 16 + 40), thing(0, 900)];
    for (const t of [above, inside, tall, below]) layer.add(t, t.y);
    layer.cull({ left: 0, top: 100, width: 640, height: 360 });
    const shown = (t: Container) => t.parent?.visible;
    expect([shown(above), shown(inside), shown(tall), shown(below)]).toEqual([false, true, true, false]);
  });
});

describe('staysInOrder', () => {
  const sorted = [thing(0, 10), thing(0, 20), thing(0, 30)];
  const depth = (c: Container) => c.zIndex;

  it('lets a sprite move within its place among its neighbours', () => {
    expect(staysInOrder(sorted, sorted[1] as Container, 25_000, depth)).toBe(true);
  });

  it('says when it passes a neighbour, or is not there at all', () => {
    expect(staysInOrder(sorted, sorted[1] as Container, 31_000, depth)).toBe(false);
    expect(staysInOrder(sorted, sorted[1] as Container, 9_000, depth)).toBe(false);
    expect(staysInOrder(sorted, thing(0, 5), 5_000, depth)).toBe(false);
  });

  it('compares with a moving neighbour where it truly is, not its stale depth', () => {
    const [a, b] = [thing(0, 10), thing(0, 20)];
    const truly = new Map([[b, 12_000]]); // b moved up, its zIndex not written yet
    expect(staysInOrder([a, b], a, 15_000, (c) => truly.get(c) ?? c.zIndex)).toBe(false);
  });
});
