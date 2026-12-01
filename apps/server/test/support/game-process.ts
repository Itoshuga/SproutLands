// The real game server in a process of its own, for the robustness tests (lot 3.9): a test can kill it
// outright (a crash: no final checkpoint, no lease released) or close it cleanly (a restart), then start
// another. Driven over the IPC channel; its clock may run ahead of the real one, to wake an island hours
// later. Islands admit their members, as in production.
import { loadContent } from '@cozy/content';
import { createDatabase, type Db } from '@cozy/persistence';
import { createIslandRoomMetrics, MetricsRegistry } from '@cozy/telemetry';
import { type GameServer, membersOnly, type RoomTimings, startGameServer } from '../../src/game/game-server.ts';

export type ProcessRequest =
  | {
      readonly type: 'start';
      readonly databaseUrl: string;
      readonly schema: string;
      readonly holderId: string;
      readonly timings: RoomTimings;
      /** How far ahead of the real clock the server's clock runs (ms). */
      readonly clockOffsetMs: number;
    }
  | { readonly type: 'rooms' }
  | { readonly type: 'close' };

export type ProcessReply =
  | { readonly type: 'started'; readonly port: number }
  | { readonly type: 'rooms'; readonly count: number }
  | { readonly type: 'closed' }
  | { readonly type: 'error'; readonly message: string };

let db: Db | undefined;
let game: GameServer | undefined;
const reply = (message: ProcessReply): void => void process.send?.(message);

process.on('message', (message: ProcessRequest) => {
  void (async () => {
    try {
      if (message.type === 'start') {
        db = createDatabase(message.databaseUrl, message.schema);
        const offset = message.clockOffsetMs;
        game = await startGameServer('127.0.0.1', 0, {
          db,
          content: loadContent(),
          holderId: message.holderId,
          metrics: createIslandRoomMetrics(new MetricsRegistry()),
          timings: message.timings,
          log: (line) => console.error(`[${message.holderId}] ${line}`),
          admit: membersOnly,
          clock: () => Date.now() + offset,
        });
        reply({ type: 'started', port: game.port });
      } else if (message.type === 'rooms') {
        reply({ type: 'rooms', count: (await game?.roomCount()) ?? 0 });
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
