/** Distribution of a set of samples. All values are in the samples' unit; an empty set yields zeros. */
export interface Summary {
  readonly count: number;
  readonly mean: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
}

export const EMPTY_SUMMARY: Summary = { count: 0, mean: 0, p50: 0, p95: 0, p99: 0, max: 0 };

/**
 * Nearest-rank percentile of ascending-sorted values: the smallest value such that at least p % of the
 * samples are less than or equal to it. Always an observed value, never an interpolation.
 */
export function percentile(sorted: ArrayLike<number>, p: number): number {
  if (sorted.length === 0) return 0;
  if (p <= 0) return sorted[0] ?? 0;
  const rank = Math.ceil((Math.min(p, 100) / 100) * sorted.length);
  return sorted[rank - 1] ?? 0;
}

export function summarize(values: ArrayLike<number>): Summary {
  if (values.length === 0) return EMPTY_SUMMARY;
  const sorted = Float64Array.from(values).sort();
  let sum = 0;
  for (const v of sorted) sum += v;
  return {
    count: sorted.length,
    mean: sum / sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: sorted[sorted.length - 1] ?? 0,
  };
}

/** Rounds every field to two decimals, for reports. */
export function roundSummary(s: Summary): Summary {
  const r = (n: number): number => Math.round(n * 100) / 100;
  return { count: s.count, mean: r(s.mean), p50: r(s.p50), p95: r(s.p95), p99: r(s.p99), max: r(s.max) };
}

/** Fixed-capacity ring buffer of the most recent samples (no allocation once full). */
export class RollingWindow {
  readonly #buffer: Float64Array;
  #next = 0;
  #size = 0;

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity <= 0) throw new Error(`Invalid capacity ${capacity}`);
    this.#buffer = new Float64Array(capacity);
  }

  get size(): number {
    return this.#size;
  }

  push(value: number): void {
    this.#buffer[this.#next] = value;
    this.#next = (this.#next + 1) % this.#buffer.length;
    this.#size = Math.min(this.#size + 1, this.#buffer.length);
  }

  /** The retained samples, oldest first. */
  values(): Float64Array {
    if (this.#size < this.#buffer.length) return this.#buffer.slice(0, this.#size);
    const out = new Float64Array(this.#size);
    out.set(this.#buffer.subarray(this.#next));
    out.set(this.#buffer.subarray(0, this.#next), this.#buffer.length - this.#next);
    return out;
  }

  summary(): Summary {
    return summarize(this.values());
  }

  clear(): void {
    this.#next = 0;
    this.#size = 0;
  }
}
