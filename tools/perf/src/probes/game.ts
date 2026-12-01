// Game server budgets on the real game server (lot 2.6), in its own process, under islands of the largest
// planned size (H-09) full of walking bots:
// - wake: time for the first player to get a seat on an unloaded island (ticket, lease, load, validation,
//   collision map, seat), as the player waits for it;
// - downstream bytes per player, island full, everyone walking; server CPU and memory per active island;
// - empty islands: rooms still loaded and leases still held once the grace period has passed.
import { roundSummary, summarize } from '@cozy/telemetry';
import { Bot, receivedBytes } from '../bots.ts';
import { startHarness } from '../game-harness.ts';
import { type Probe, round } from '../probe.ts';

const ISLANDS = 8;
const VISITORS = 7;
const WARMUP_MS = 3_000;
const LOAD_MS = 20_000;
const GRACE_MS = 1_000;
const WAKE_ROUNDS = 3;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A metric of the host's Prometheus text, e.g. the p95 bucket estimate is not needed: sums and counts. */
const metric = (prometheus: string, name: string): number => {
  const line = prometheus.split('\n').find((l) => l.startsWith(`${name} `));
  return line ? Number(line.split(' ')[1]) : NaN;
};

export const gameProbe: Probe = {
  name: 'game',
  budgets: ['net.downstream.perPlayer', 'server.wake.p95', 'server.emptyIsland'],
  requires: 'PostgreSQL (`docker compose up -d --wait`, DATABASE_URL)',
  async run() {
    const harness = await startHarness({ islands: ISLANDS, visitorsPerIsland: VISITORS, graceMs: GRACE_MS });
    const endpoint = `http://127.0.0.1:${harness.port}`;
    const bots: Bot[] = [];
    try {
      const idle = await harness.stats();

      // Each island is woken by its owner, one after the other: the wake is measured alone.
      const wakes: number[] = [];
      for (const island of harness.islands) {
        const owner = new Bot(endpoint);
        wakes.push(await owner.join(island.islandId, await harness.ticket(island.owner.accountId, island.islandId)));
        bots.push(owner);
      }
      // Then the visitors fill every island.
      await Promise.all(
        harness.islands.flatMap((island) =>
          island.visitors.map(async (visitor) => {
            const bot = new Bot(endpoint);
            await bot.join(island.islandId, await harness.ticket(visitor.accountId, island.islandId));
            bots.push(bot);
          }),
        ),
      );
      const loaded = await harness.stats();
      if (loaded.rooms !== ISLANDS) throw new Error(`${loaded.rooms} rooms loaded, ${ISLANDS} expected`);

      // Everyone walks; measured after a warm-up.
      bots.forEach((bot) => bot.walk());
      await wait(WARMUP_MS);
      const before = await harness.stats();
      const bytesBefore = receivedBytes();
      const sentBefore = bots.reduce((n, bot) => n + bot.sent, 0);
      await wait(LOAD_MS);
      const after = await harness.stats();
      const bytes = receivedBytes() - bytesBefore;
      const inputs = bots.reduce((n, bot) => n + bot.sent, 0) - sentBefore;
      bots.forEach((bot) => bot.stop());
      const seconds = (after.at - before.at) / 1000;
      const cpuPercent = ((after.cpuMicros - before.cpuMicros) / 1000 / (after.at - before.at)) * 100;
      const playing = bots.length;
      const downstream = bytes / 1024 / playing / seconds;
      const ack = summarize(bots.flatMap((bot) => [...bot.ackSamples]));
      const rejected = metric(after.prometheus, 'cozy_net_rejected_messages_total');

      // Everyone leaves: after the grace period, no room and no lease may remain.
      await Promise.all(bots.map((bot) => bot.leave()));
      bots.length = 0;
      await wait(GRACE_MS + 1_500);
      const emptied = await harness.stats();
      const leases = await harness.liveLeases();

      // More wakes of the unloaded islands, each round once the previous one has unloaded again.
      for (let round = 0; round < WAKE_ROUNDS; round++) {
        for (const island of harness.islands) {
          const owner = new Bot(endpoint);
          wakes.push(await owner.join(island.islandId, await harness.ticket(island.owner.accountId, island.islandId)));
          await owner.leave();
        }
        for (let tries = 0; (await harness.stats()).rooms > 0 && tries < 50; tries++) await wait(200);
      }
      const wakeStats = summarize(wakes);
      const final = await harness.stats();
      const serverWakeMs =
        (metric(final.prometheus, 'cozy_island_wake_seconds_sum') /
          metric(final.prometheus, 'cozy_island_wake_seconds_count')) *
        1000;

      const players = ISLANDS * (VISITORS + 1);
      const conditions = `${ISLANDS} îles maximales H-09 (49 modules, 300 ressources) × ${VISITORS + 1} bots qui marchent`;
      return {
        measurements: {
          'net.downstream.perPlayer': {
            value: downstream,
            source: `vrai serveur de jeu, ${conditions}, ${Math.round(seconds)} s`,
            note: `accusé des entrées p95 ${round(ack.p95)} ms en local`,
          },
          'server.wake.p95': {
            value: wakeStats.p95,
            source: `vrai serveur de jeu, île maximale H-09, attente du premier joueur (ticket, bail, chargement, validation, place)`,
            note: `${wakes.length} réveils ; part serveur moyenne ${round(serverWakeMs)} ms`,
          },
          'server.emptyIsland': {
            value: emptied.rooms + leases,
            source: `vrai serveur de jeu, ${ISLANDS} îles vidées, délai de grâce de ${GRACE_MS} ms écoulé`,
            note: `${emptied.rooms} salle(s), ${leases} bail(s) encore valide(s)`,
          },
        },
        details: {
          islands: ISLANDS,
          players,
          loadSeconds: round(seconds),
          downstreamKBPerPlayerPerSecond: round(downstream),
          inputsPerPlayerPerSecond: round(inputs / playing / seconds),
          patchesPerSecondNote:
            'patchs tous les 50 ms ; sous Windows, Node arrondit les minuteries à 15,6 ms (un intervalle de 50 ms dure 62 ms), ce qui allonge l’accusé mesuré en local',
          inputAckMs: roundSummary(ack),
          rejectedMessages: rejected,
          server: {
            cpuPercentOfOneCore: round(cpuPercent),
            cpuPercentPerActiveIsland: round(cpuPercent / ISLANDS),
            eventLoopUtilization: round(after.eventLoopUtilization),
            rssMb: {
              idle: round(idle.rssMb),
              loaded: round(after.rssMb),
              perIsland: round((after.rssMb - idle.rssMb) / ISLANDS),
            },
            heapMb: {
              idle: round(idle.heapMb),
              loaded: round(after.heapMb),
              perIsland: round((after.heapMb - idle.heapMb) / ISLANDS),
            },
            roomsAfterGrace: emptied.rooms,
            rssMbAfterUnload: round(emptied.rssMb),
          },
          wakeMs: roundSummary(wakeStats),
          serverWakeMeanMs: round(serverWakeMs),
        },
      };
    } finally {
      await Promise.all(bots.map((bot) => bot.leave()));
      await harness.close();
    }
  },
};
