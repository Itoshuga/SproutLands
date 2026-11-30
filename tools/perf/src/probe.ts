import type { BudgetId, Measurement } from '@cozy/telemetry';

/** What a probe returns: budget measurements, budgets it cannot measure (with the reason) and raw details. */
export interface ProbeResult {
  readonly measurements: Partial<Record<BudgetId, Measurement>>;
  readonly notMeasured?: Partial<Record<BudgetId, string>>;
  readonly details: Record<string, unknown>;
}

export interface Probe {
  readonly name: 'client' | 'server' | 'network';
  /** Budgets this probe is responsible for (reported as "probe not run" when it is skipped). */
  readonly budgets: readonly BudgetId[];
  readonly requires: string;
  run(repoRoot: string): Promise<ProbeResult>;
}

export const round = (n: number): number => Math.round(n * 100) / 100;
