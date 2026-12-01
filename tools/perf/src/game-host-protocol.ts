// Messages between `pnpm perf` and its game host child process (game-host.ts).

export type HostRequest =
  | { readonly type: 'start'; readonly databaseUrl: string; readonly schema: string; readonly graceMs: number }
  | { readonly type: 'stats' }
  | { readonly type: 'close' };

export interface HostStats {
  /** performance.now() of the host when the stats were taken (ms). */
  readonly at: number;
  /** User + system CPU time of the host since it started (µs). */
  readonly cpuMicros: number;
  readonly rssMb: number;
  readonly heapMb: number;
  /** Share of the time the event loop was busy since the previous stats. */
  readonly eventLoopUtilization: number;
  /** Island rooms loaded in the host. */
  readonly rooms: number;
  /** The host's room metrics, Prometheus text format. */
  readonly prometheus: string;
}

export type HostReply =
  | { readonly type: 'started'; readonly port: number }
  | { readonly type: 'stats'; readonly stats: HostStats }
  | { readonly type: 'closed' }
  | { readonly type: 'error'; readonly message: string };
