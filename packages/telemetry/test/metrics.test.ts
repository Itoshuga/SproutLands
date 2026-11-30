import { describe, expect, it } from 'vitest';
import { BUDGETS, evaluateBudgets, formatBudgetReport } from '../src/budgets.ts';
import { createIslandRoomMetrics } from '../src/island-room-metrics.ts';
import { Counter, Histogram, MetricsRegistry } from '../src/metrics.ts';

describe('Counter and Histogram', () => {
  it('counters only increase', () => {
    const counter = new Counter();
    counter.inc();
    counter.inc(2);
    expect(counter.value).toBe(3);
    expect(() => counter.inc(-1)).toThrow(/increase/);
    expect(() => counter.inc(Number.NaN)).toThrow(/increase/);
  });

  it('buckets with inclusive upper bounds, cumulatively', () => {
    const h = new Histogram([10, 20]);
    for (const v of [5, 10, 15, 25]) h.observe(v);
    expect(h.cumulative()).toEqual([
      { le: 10, count: 2 },
      { le: 20, count: 3 },
      { le: Infinity, count: 4 },
    ]);
    expect([h.count, h.sum, h.max]).toEqual([4, 55, 25]);
  });

  it('estimates quantiles by interpolation inside the bucket, capped by the observed maximum', () => {
    const h = new Histogram([10, 20, 30]);
    for (let i = 0; i < 10; i++) h.observe(5);
    for (let i = 0; i < 10; i++) h.observe(18);
    expect(h.quantile(0.5)).toBe(10);
    expect(h.quantile(0.75)).toBe(15);
    expect(h.quantile(1)).toBe(18); // interpolation says 20, but nothing above 18 was observed
    h.observe(99);
    expect(h.quantile(1)).toBe(99); // above the last bound: the maximum
    expect(new Histogram([1]).quantile(0.5)).toBe(0);
  });

  it('rejects invalid bounds and ignores non-finite observations', () => {
    expect(() => new Histogram([])).toThrow(/bounds/);
    expect(() => new Histogram([2, 1])).toThrow(/bounds/);
    expect(() => new Histogram([1, Infinity])).toThrow(/bounds/);
    const h = new Histogram([1]);
    h.observe(Number.NaN);
    expect(h.count).toBe(0);
  });
});

describe('MetricsRegistry', () => {
  it('exposes metrics in the Prometheus text format, sorted by name', () => {
    const registry = new MetricsRegistry();
    registry.histogram('b_seconds', 'A histogram', [0.5]).observe(0.25);
    registry.counter('a_total', 'Line one\nline two').inc(3);
    registry.gauge('c_rooms', 'A gauge').set(2);
    expect(registry.toPrometheus()).toBe(
      [
        '# HELP a_total Line one\\nline two',
        '# TYPE a_total counter',
        'a_total 3',
        '# HELP b_seconds A histogram',
        '# TYPE b_seconds histogram',
        'b_seconds_bucket{le="0.5"} 1',
        'b_seconds_bucket{le="+Inf"} 1',
        'b_seconds_sum 0.25',
        'b_seconds_count 1',
        '# HELP c_rooms A gauge',
        '# TYPE c_rooms gauge',
        'c_rooms 2',
        '',
      ].join('\n'),
    );
  });

  it('refuses invalid and duplicate names', () => {
    const registry = new MetricsRegistry();
    expect(() => registry.counter('Bad-Name', 'x')).toThrow(/Invalid/);
    registry.counter('ok_total', 'x');
    expect(() => registry.gauge('ok_total', 'x')).toThrow(/already/);
  });

  it('registers the island room metrics once per registry', () => {
    const registry = new MetricsRegistry();
    const metrics = createIslandRoomMetrics(registry);
    metrics.checkpointSeconds.observe(0.012);
    const text = registry.toPrometheus();
    for (const name of [
      'cozy_island_checkpoint_seconds_count 1',
      'cozy_island_wake_seconds',
      'cozy_net_sent_bytes_total',
    ]) {
      expect(text).toContain(name);
    }
    expect(() => createIslandRoomMetrics(registry)).toThrow(/already/);
  });
});

describe('budgets', () => {
  it('have unique identifiers and positive or zero limits', () => {
    expect(new Set(BUDGETS.map((b) => b.id)).size).toBe(BUDGETS.length);
    expect(BUDGETS.every((b) => b.limit >= 0)).toBe(true);
  });

  it('pass at the limit, fail above, and are never passed when unmeasured', () => {
    const results = evaluateBudgets(
      {
        'server.checkpoint.p95': { value: 50, source: 'probe' },
        'client.frame.p99': { value: 20.5, source: 'probe' },
        'client.memory': { value: Number.NaN, source: 'probe' },
      },
      { 'client.initialLoad': 'no client yet' },
    );
    const status = Object.fromEntries(results.map((r) => [r.budget.id, r.status]));
    expect(status['server.checkpoint.p95']).toBe('pass');
    expect(status['client.frame.p99']).toBe('fail');
    expect(status['client.memory']).toBe('not-measured');
    expect(results.find((r) => r.budget.id === 'client.initialLoad')?.reason).toBe('no client yet');
    expect(results.filter((r) => r.status === 'not-measured')).toHaveLength(BUDGETS.length - 2);
  });

  it('formats one report row per budget', () => {
    const report = formatBudgetReport(evaluateBudgets({ 'client.frame.p99': { value: 25, source: 'probe' } }));
    expect(report.split('\n')).toHaveLength(BUDGETS.length + 2);
    expect(report).toContain('| 25 ms | **DÉPASSÉ** | probe |');
  });
});
