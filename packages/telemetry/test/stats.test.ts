import { describe, expect, it } from 'vitest';
import { FrameMonitor } from '../src/frame-monitor.ts';
import { percentile, RollingWindow, summarize } from '../src/stats.ts';

describe('percentile (nearest rank)', () => {
  const hundred = Array.from({ length: 100 }, (_, i) => i + 1);

  it('returns observed values at the expected ranks', () => {
    expect([0, 50, 95, 99, 100].map((p) => percentile(hundred, p))).toEqual([1, 50, 95, 99, 100]);
    expect([50, 99].map((p) => percentile([10, 20, 30], p))).toEqual([20, 30]);
  });

  it('yields zero for no sample', () => {
    expect(percentile([], 95)).toBe(0);
    expect(summarize([])).toEqual({ count: 0, mean: 0, p50: 0, p95: 0, p99: 0, max: 0 });
  });

  it('summarizes unsorted samples without mutating them', () => {
    const samples = [30, 10, 20];
    expect(summarize(samples)).toEqual({ count: 3, mean: 20, p50: 20, p95: 30, p99: 30, max: 30 });
    expect(samples).toEqual([30, 10, 20]);
  });
});

describe('RollingWindow', () => {
  it('keeps the most recent samples, oldest first', () => {
    const window = new RollingWindow(3);
    for (const v of [1, 2]) window.push(v);
    expect([...window.values()]).toEqual([1, 2]);
    for (const v of [3, 4, 5]) window.push(v);
    expect([...window.values()]).toEqual([3, 4, 5]);
    expect(window.size).toBe(3);
    window.clear();
    expect(window.size).toBe(0);
  });

  it('rejects an invalid capacity', () => {
    expect(() => new RollingWindow(0)).toThrow(/capacity/);
    expect(() => new RollingWindow(1.5)).toThrow(/capacity/);
  });
});

describe('FrameMonitor', () => {
  const run = (monitor: FrameMonitor, intervals: number[], start = 0): number => {
    let t = start;
    monitor.frame(t);
    for (const dt of intervals) monitor.frame((t += dt));
    return t;
  };

  it('measures a steady 60 Hz display', () => {
    const monitor = new FrameMonitor();
    run(
      monitor,
      Array.from({ length: 60 }, () => 1000 / 60),
    );
    const report = monitor.report();
    expect(report.frames).toBe(60);
    expect(report.frameMs.p50).toBeCloseTo(16.67, 2);
    expect(report.fps).toBeCloseTo(60, 6);
    expect(report.over20Ms).toBe(0);
  });

  it('counts frames over budget and stalls separately', () => {
    const monitor = new FrameMonitor({ stallMs: 100 });
    run(monitor, [16, 50, 16, 150, 16]);
    expect(monitor.report()).toMatchObject({ frames: 5, over20Ms: 2, stalls: 1 });
  });

  it('ignores the gap of a hidden tab', () => {
    const monitor = new FrameMonitor();
    const t = run(monitor, [16]);
    monitor.pause();
    run(monitor, [16], t + 5000);
    expect(monitor.report()).toMatchObject({ frames: 2, stalls: 0, over20Ms: 0 });
    expect(monitor.report().frameMs.max).toBe(16);
  });

  it('measures the work per frame and ignores an unmatched end', () => {
    const monitor = new FrameMonitor();
    monitor.endWork(5);
    monitor.beginWork(10);
    monitor.endWork(13);
    expect(monitor.report().workMs).toMatchObject({ count: 1, p50: 3 });
  });

  it('starts a new window on reset, with a bounded memory', () => {
    const monitor = new FrameMonitor({ capacity: 10 });
    run(
      monitor,
      Array.from({ length: 50 }, () => 30),
    );
    expect(monitor.report()).toMatchObject({ frames: 10, over20Ms: 50 });
    monitor.reset();
    expect(monitor.report()).toMatchObject({ frames: 0, fps: 0, over20Ms: 0, stalls: 0 });
  });
});
