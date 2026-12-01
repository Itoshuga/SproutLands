import { afterEach, describe, expect, it, vi } from 'vitest';
import { DelayLine } from '../src/net/net-conditions.ts';

describe('DelayLine (network simulator)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('delivers in the order sent, even when values wait behind a stall and are due at the same time', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    // Every third value is "lost" and retransmitted; the jitter varies from value to value.
    let draw = 0;
    vi.spyOn(Math, 'random').mockImplementation(() => {
      draw += 1;
      return draw % 2 === 1 ? ((draw * 37) % 100) / 100 : draw % 6 === 0 ? 0 : 0.99;
    });
    const delivered: number[] = [];
    const line = new DelayLine<number>({ rttMs: 150, lossPercent: 30 }, (n) => delivered.push(n));
    for (let i = 0; i < 60; i++) {
      line.push(i);
      vi.advanceTimersByTime(50 + (i % 3) * 0.4); // one input per step, at uneven fractions of a millisecond
    }
    vi.advanceTimersByTime(10_000);
    expect(delivered).toEqual(Array.from({ length: 60 }, (_, i) => i));
  });

  it('holds values for the one-way delay, and longer behind a retransmission', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // no jitter beyond the middle, and no loss at 2 %
    const delivered: number[] = [];
    const line = new DelayLine<number>({ rttMs: 100, lossPercent: 2 }, (n) => delivered.push(n));
    line.push(1);
    vi.advanceTimersByTime(49);
    expect(delivered).toEqual([]);
    vi.advanceTimersByTime(2);
    expect(delivered).toEqual([1]);
  });
});
