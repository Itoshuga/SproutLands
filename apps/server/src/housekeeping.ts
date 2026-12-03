// Housekeeping of the database (lots 3.9 and 4.8): the data kept only for a while is deleted on time. Run
// once at start, then every hour, by every server process (each delete is safe to run twice): expired
// connection tickets, the chest journal past its retention (decision D-18, 180 days by default), and the
// periodic restore points of each island beyond its most recent ones (H-22, 7 by default). A failure is
// logged and tried again at the next round: it never stops the server. Each round also audits the register
// of the Solins (lot 6.1): a problem is logged loudly, for support, and never corrected on its own.
import {
  auditLedger,
  type Db,
  purgeChestTransfers,
  purgeConnectionTickets,
  purgePeriodicSnapshots,
} from '@cozy/persistence';

export interface HousekeepingOptions {
  readonly chestJournalRetentionDays: number;
  /** Periodic restore points kept per island, the most recent. */
  readonly restorePointsKept: number;
  /** Between two rounds (an hour by default). */
  readonly intervalMs?: number;
  readonly log: (message: string) => void;
}

export interface Housekeeping {
  /** One round now (also what the timer runs); resolves once it is done. */
  run(): Promise<void>;
  stop(): void;
}

export function startHousekeeping(db: Db, options: HousekeepingOptions): Housekeeping {
  let running: Promise<void> | undefined;
  const round = async (): Promise<void> => {
    try {
      const tickets = await purgeConnectionTickets(db);
      const transfers = await purgeChestTransfers(db, options.chestJournalRetentionDays);
      const points = await purgePeriodicSnapshots(db, options.restorePointsKept);
      if (tickets + transfers + points > 0)
        options.log(
          `housekeeping: ${tickets} expired ticket(s), ${transfers} chest journal row(s), ` +
            `${points} old restore point(s) deleted`,
        );
      const problems = await auditLedger(db);
      if (problems.length > 0)
        options.log(`LEDGER AUDIT FAILED (${problems.length}): ${problems.slice(0, 10).join('; ')}`);
    } catch (error) {
      options.log(
        `housekeeping failed, tried again next round: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  // Rounds never overlap: a slow one is awaited rather than doubled.
  const run = (): Promise<void> => (running ??= round().finally(() => (running = undefined)));
  void run();
  const timer = setInterval(() => void run(), options.intervalMs ?? 3_600_000);
  timer.unref(); // housekeeping alone never keeps the process alive
  return { run, stop: () => clearInterval(timer) };
}
