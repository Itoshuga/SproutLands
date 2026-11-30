// Server metrics registry, exported in the Prometheus text exposition format (version 0.0.4), which any
// monitoring stack can scrape. No labels on purpose: a label per island or per player would create one
// series per island, an unbounded cardinality. Per-island details belong in logs, not in metrics.

const NAME = /^[a-z_][a-z0-9_]*$/;

export class Counter {
  #value = 0;
  inc(amount = 1): void {
    if (!(amount >= 0)) throw new Error(`Counters only increase (got ${amount})`);
    this.#value += amount;
  }
  get value(): number {
    return this.#value;
  }
}

export class Gauge {
  #value = 0;
  set(value: number): void {
    this.#value = value;
  }
  inc(amount = 1): void {
    this.#value += amount;
  }
  dec(amount = 1): void {
    this.#value -= amount;
  }
  get value(): number {
    return this.#value;
  }
}

/** Fixed-bucket histogram with Prometheus semantics (cumulative buckets, upper bounds inclusive). */
export class Histogram {
  readonly bounds: readonly number[];
  readonly #counts: number[];
  #count = 0;
  #sum = 0;
  #max = 0;

  constructor(bounds: readonly number[]) {
    if (bounds.length === 0 || bounds.some((b, i) => !Number.isFinite(b) || (i > 0 && b <= (bounds[i - 1] ?? b)))) {
      throw new Error('Histogram bounds must be finite and strictly increasing');
    }
    this.bounds = [...bounds];
    this.#counts = Array.from({ length: bounds.length + 1 }, () => 0); // last one: +Inf
  }

  observe(value: number): void {
    if (!Number.isFinite(value)) return;
    let i = 0;
    while (i < this.bounds.length && value > (this.bounds[i] ?? Infinity)) i++;
    this.#counts[i] = (this.#counts[i] ?? 0) + 1;
    this.#count++;
    this.#sum += value;
    this.#max = this.#count === 1 ? value : Math.max(this.#max, value);
  }

  get count(): number {
    return this.#count;
  }
  get sum(): number {
    return this.#sum;
  }
  get max(): number {
    return this.#max;
  }

  /** Cumulative counts per upper bound, +Inf last. */
  cumulative(): { le: number; count: number }[] {
    let running = 0;
    return this.#counts.map((c, i) => ({ le: this.bounds[i] ?? Infinity, count: (running += c) }));
  }

  /**
   * Quantile estimate by linear interpolation inside the bucket, like PromQL `histogram_quantile`. Its
   * precision is the bucket width: place bounds around the budgets. Above the last bound, the observed
   * maximum is returned.
   */
  quantile(q: number): number {
    if (this.#count === 0) return 0;
    const rank = Math.min(1, Math.max(0, q)) * this.#count;
    let below = 0;
    for (let i = 0; i < this.#counts.length; i++) {
      const inBucket = this.#counts[i] ?? 0;
      if (below + inBucket >= rank && inBucket > 0) {
        const upper = this.bounds[i];
        if (upper === undefined) return this.#max;
        const lower = i === 0 ? 0 : (this.bounds[i - 1] ?? 0);
        return Math.min(lower + ((upper - lower) * (rank - below)) / inBucket, this.#max);
      }
      below += inBucket;
    }
    return this.#max;
  }
}

type Metric =
  | { kind: 'counter'; help: string; metric: Counter }
  | { kind: 'gauge'; help: string; metric: Gauge }
  | { kind: 'histogram'; help: string; metric: Histogram };

const formatNumber = (n: number): string => (n === Infinity ? '+Inf' : String(n));
const escapeHelp = (text: string): string => text.replaceAll('\\', '\\\\').replaceAll('\n', '\\n');

export class MetricsRegistry {
  readonly #metrics = new Map<string, Metric>();

  #register<T extends Metric>(name: string, entry: T): T['metric'] {
    if (!NAME.test(name)) throw new Error(`Invalid metric name ${name}`);
    if (this.#metrics.has(name)) throw new Error(`Metric ${name} is already registered`);
    this.#metrics.set(name, entry);
    return entry.metric;
  }

  counter(name: string, help: string): Counter {
    return this.#register(name, { kind: 'counter', help, metric: new Counter() });
  }

  gauge(name: string, help: string): Gauge {
    return this.#register(name, { kind: 'gauge', help, metric: new Gauge() });
  }

  histogram(name: string, help: string, bounds: readonly number[]): Histogram {
    return this.#register(name, { kind: 'histogram', help, metric: new Histogram(bounds) });
  }

  /** Prometheus text exposition format, metrics sorted by name. */
  toPrometheus(): string {
    const lines: string[] = [];
    for (const [name, entry] of [...this.#metrics].sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`# HELP ${name} ${escapeHelp(entry.help)}`, `# TYPE ${name} ${entry.kind}`);
      if (entry.kind === 'histogram') {
        const h = entry.metric;
        for (const b of h.cumulative()) lines.push(`${name}_bucket{le="${formatNumber(b.le)}"} ${b.count}`);
        lines.push(`${name}_sum ${formatNumber(h.sum)}`, `${name}_count ${h.count}`);
      } else {
        lines.push(`${name} ${formatNumber(entry.metric.value)}`);
      }
    }
    return `${lines.join('\n')}\n`;
  }
}
