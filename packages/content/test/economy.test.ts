// Prices in Solins (lot 6.2): every item priced or never taken, and no way to make Solins from nothing.
import { describe, expect, it } from 'vitest';
import { type Economy, LOCALES, loadContent, RAW_CONTENT, validateContent } from '../src/index.ts';

const fr = LOCALES['fr'] ?? {};
const raw = RAW_CONTENT as { economy: Economy } & Record<string, unknown>;
const withEconomy = (change: (economy: Economy) => Economy): readonly string[] =>
  validateContent({ ...structuredClone(raw), economy: change(structuredClone(raw.economy)) }, fr).issues;

describe('the prices', () => {
  it('price every item or never take it; the tools are never taken', () => {
    const content = loadContent();
    for (const id of content.items.keys())
      expect(content.sellPrice.has(id) !== content.economy.unsellable.includes(id)).toBe(true);
    expect(content.economy.unsellable).toEqual(['item.hoe', 'item.watering-can', 'item.axe', 'item.pickaxe']);
  });

  it('refuses an item without a price, and one priced twice', () => {
    expect(withEconomy((e) => ({ ...e, prices: e.prices.filter((p) => p.item !== 'item.log') }))).toContain(
      'economy: item.log has no price',
    );
    expect(withEconomy((e) => ({ ...e, prices: [...e.prices, { item: 'item.log', sell: 9 }] }))).toContain(
      'economy: item.log priced twice',
    );
  });

  it('refuses a counter that sells for what the crate pays, and a craft worth far more than its inputs', () => {
    expect(withEconomy((e) => ({ ...e, counter: [...e.counter, { item: 'item.wheat', buy: 6 }] }))).toContain(
      'economy: item.wheat costs 6 at the counter and sells for 6',
    );
    const rich = withEconomy((e) => ({
      ...e,
      prices: e.prices.map((p) => (p.item === 'item.plank' ? { ...p, sell: 50 } : p)),
    }));
    expect(rich).toContain('economy: recipe.planks sells for 100, more than 2 × its inputs (2)');
  });

  it('refuses Solins made from nothing through crafts of what the counter sells', () => {
    // Logs at 6 make fences that sell for what they cost (the loop the build found at first).
    expect(
      withEconomy((e) => ({ ...e, counter: e.counter.map((c) => (c.item === 'item.log' ? { ...c, buy: 6 } : c)) })),
    ).toContain('economy: item.fence costs 3 from the counter and sells for 3');
  });
});
