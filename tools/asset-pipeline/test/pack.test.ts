import { describe, expect, it } from 'vitest';
import { packShelves, type PackItem } from '../src/pack.ts';

const items: PackItem[] = [
  { key: 'b', width: 48, height: 48 },
  { key: 'a', width: 16, height: 16 },
  { key: 'c', width: 16, height: 16 },
  { key: 'd', width: 30, height: 20 },
  ...Array.from({ length: 40 }, (_, i) => ({ key: `tile-${String(i).padStart(2, '0')}`, width: 16, height: 16 })),
];

function overlaps(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

describe('packShelves', () => {
  it('places every item inside the atlas without overlapping borders', () => {
    const border = 1;
    const { width, height, positions } = packShelves(items, border, 2048);
    const boxes = items.map((item) => {
      const at = positions.get(item.key);
      if (!at) throw new Error(`missing ${item.key}`);
      return { x: at.x - border, y: at.y - border, w: item.width + 2 * border, h: item.height + 2 * border };
    });
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.w).toBeLessThanOrEqual(width);
      expect(box.y + box.h).toBeLessThanOrEqual(height);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i]!, boxes[j]!)).toBe(false);
    }
  });

  it('is deterministic whatever the input order', () => {
    const forward = packShelves(items, 1, 2048);
    const reversed = packShelves([...items].reverse(), 1, 2048);
    expect([...reversed.positions]).toEqual([...forward.positions]);
    expect([reversed.width, reversed.height]).toEqual([forward.width, forward.height]);
  });

  it('produces power-of-two sizes', () => {
    const { width, height } = packShelves(items, 1, 2048);
    expect(Math.log2(width) % 1).toBe(0);
    expect(Math.log2(height) % 1).toBe(0);
  });

  it('fails clearly when the sprites cannot fit', () => {
    expect(() => packShelves([{ key: 'huge', width: 300, height: 10 }], 1, 256)).toThrow(/wider/);
    const many = Array.from({ length: 300 }, (_, i) => ({ key: `k${i}`, width: 30, height: 30 }));
    expect(() => packShelves(many, 1, 256)).toThrow(/do not fit/);
  });
});
