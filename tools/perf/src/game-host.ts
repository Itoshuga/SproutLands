// Child process of `pnpm perf` (lot 2.6): the real game server (island rooms, movement, checkpoints, leases)
// alone in its process, so that its CPU and memory are measured apart from the bots that load it. Driven
// by the parent over the IPC channel; never part of a deployment.
import { performance } from 'node:perf_hooks';
import { loadContent } from '@cozy/content';
import { createDatabase, type Db, findPlayer } from '@cozy/persistence';
import { type Admission, DEFAULT_TIMINGS, type GameServer, startGameServer } from '@cozy/server/game';
import { ROLE_PERMISSIONS } from '@cozy/shared';
import { createIslandRoomMetrics, MetricsRegistry } from '@cozy/telemetry';
import type { HostReply, HostRequest } from './game-host-protocol.ts';

/**
 * Any character may visit any island: the load phase 4 brings with members and visitors, for measurement
 * only. The production server keeps its own rule (the owner only, until roles exist).
 */
const anyCharacter: Admission = async (db, accountId, islandId) => {
  const player = await findPlayer(db, accountId);
  // The load visits islands as members would (they build, harvest and use the chests): every permission.
  return player
    ? {
        islandId,
        accountId,
        characterId: player.characterId,
        characterName: player.characterName,
        role: 'member',
        permissions: ROLE_PERMISSIONS.owner,
      }
    : null;
};

let db: Db | undefined;
let game: GameServer | undefined;
const registry = new MetricsRegistry();
let lastElu = performance.eventLoopUtilization();

const reply = (message: HostReply): void => {
  process.send?.(message);
};

process.on('message', (message: HostRequest) => {
  void (async () => {
    try {
      if (message.type === 'start') {
        db = createDatabase(message.databaseUrl, message.schema);
        game = await startGameServer('127.0.0.1', 0, {
          db,
          content: loadContent(),
          holderId: `perf-host-${process.pid}`,
          metrics: createIslandRoomMetrics(registry),
          timings: { ...DEFAULT_TIMINGS, graceMs: message.graceMs },
          log: (line) => console.error(`[game host] ${line}`),
          admit: anyCharacter,
        });
        reply({ type: 'started', port: game.port });
      } else if (message.type === 'stats') {
        const elu = performance.eventLoopUtilization(lastElu);
        lastElu = performance.eventLoopUtilization();
        const cpu = process.cpuUsage();
        (globalThis as { gc?: () => void }).gc?.(); // memory after a full collection: comparable between stats
        const memory = process.memoryUsage();
        reply({
          type: 'stats',
          stats: {
            at: performance.now(),
            cpuMicros: cpu.user + cpu.system,
            rssMb: memory.rss / 1048576,
            heapMb: memory.heapUsed / 1048576,
            eventLoopUtilization: elu.utilization,
            rooms: (await game?.roomCount()) ?? 0,
            prometheus: registry.toPrometheus(),
          },
        });
      } else {
        await game?.close();
        await db?.destroy();
        reply({ type: 'closed' });
        process.disconnect();
      }
    } catch (error) {
      reply({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  })();
});
