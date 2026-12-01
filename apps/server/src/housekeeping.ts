// Housekeeping of the database (lot 3.9): the data kept only for a while is deleted on time. Run once at
// start, then every hour, by every server process (each delete is safe to run twice): expired connection
// tickets, and the chest journal past its retention (decision D-18, 180 days by default). A failure is
// logged and tried again at the next round: it never stops the server.
import { type Db, purgeChestTransfers, purgeConnectionTickets } from '@cozy/persistence';

export interface HousekeepingOptions {
  readonly chestJournalRetentionDays: number;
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
      if (tickets + transfers > 0)
        options.log(`housekeeping: ${tickets} expired ticket(s), ${transfers} chest journal row(s) deleted`);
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
