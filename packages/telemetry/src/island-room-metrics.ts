import type { Counter, Gauge, Histogram, MetricsRegistry } from './metrics.ts';

// Bucket bounds surround the budgets of architecture §15 so that the p95 estimate is precise where it
// matters: 50 ms for a checkpoint, 1.5 s for an island wake.
const CHECKPOINT_BOUNDS = [0.0025, 0.005, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.075, 0.1, 0.25, 0.5, 1];
const WAKE_BOUNDS = [0.025, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 5, 10];
const TICK_BOUNDS = [0.0005, 0.001, 0.002, 0.004, 0.008, 0.016, 0.033, 0.05, 0.1];

/** The metrics every island server exposes (ADR 0004). Durations in seconds, sizes in bytes. */
export interface IslandRoomMetrics {
  readonly roomsActive: Gauge;
  readonly players: Gauge;
  readonly wakeSeconds: Histogram;
  readonly checkpointSeconds: Histogram;
  readonly checkpointFailures: Counter;
  readonly tickSeconds: Histogram;
  readonly sentBytes: Counter;
  readonly receivedBytes: Counter;
  readonly rejectedMessages: Counter;
}

export function createIslandRoomMetrics(registry: MetricsRegistry): IslandRoomMetrics {
  return {
    roomsActive: registry.gauge(
      'cozy_island_rooms_active',
      'Island rooms loaded on this server (empty islands are unloaded)',
    ),
    players: registry.gauge('cozy_island_players', 'Players connected to the island rooms of this server'),
    wakeSeconds: registry.histogram(
      'cozy_island_wake_seconds',
      'Time to wake an unloaded island: lease, state and sessions loaded, room ready (budget: p95 <= 1.5 s)',
      WAKE_BOUNDS,
    ),
    checkpointSeconds: registry.histogram(
      'cozy_island_checkpoint_seconds',
      'Duration of an atomic, fenced island checkpoint (budget: p95 <= 50 ms)',
      CHECKPOINT_BOUNDS,
    ),
    checkpointFailures: registry.counter(
      'cozy_island_checkpoint_failures_total',
      'Checkpoints that failed or were fenced (lost lease or session)',
    ),
    tickSeconds: registry.histogram(
      'cozy_island_tick_seconds',
      'Simulation tick duration of an island room',
      TICK_BOUNDS,
    ),
    sentBytes: registry.counter('cozy_net_sent_bytes_total', 'Bytes sent to clients (budget: 5 KB/s per player)'),
    receivedBytes: registry.counter('cozy_net_received_bytes_total', 'Bytes received from clients'),
    rejectedMessages: registry.counter(
      'cozy_net_rejected_messages_total',
      'Client messages rejected by validation, permissions or rate limits',
    ),
  };
}
