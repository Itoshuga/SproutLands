// Game server processes for the tests that need them (lots 3.9 and 4.8): each one is the real game server in
// a process of its own (game-process.ts), which a test can stop cleanly (final checkpoints, leases released)
// or kill outright (a crash), then replace by another. What a process writes to its error output is kept,
// line by line: a scenario that went well leaves nothing there.
import { type ChildProcess, fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { RoomTimings } from '../../src/game/game-server.ts';
import type { ProcessReply, ProcessRequest } from './game-process.ts';

export interface Host {
  readonly endpoint: string;
  /** What the process wrote to its error output, line by line. */
  readonly logs: string[];
  rooms(): Promise<number>;
  /** A clean stop: final checkpoints, leases released. */
  close(): Promise<void>;
  /** A crash: the process is killed outright. */
  kill(): Promise<void>;
}

/** The processes started for one test file, on one database schema; `killAll` when the file is done. */
export class Hosts {
  readonly #children = new Set<ChildProcess>();
  readonly #databaseUrl: string;
  readonly #schema: string;
  readonly #timings: RoomTimings;

  constructor(databaseUrl: string, schema: string, timings: RoomTimings) {
    this.#databaseUrl = databaseUrl;
    this.#schema = schema;
    this.#timings = timings;
  }

  /** Starts a game server process; its clock may run ahead of the real one (to wake an island later). */
  async start(holderId: string, clockOffsetMs = 0): Promise<Host> {
    const child = fork(fileURLToPath(new URL('./game-process.ts', import.meta.url)), {
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    this.#children.add(child);
    const logs: string[] = [];
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (text: string) => logs.push(...text.split(/\r?\n/).filter((line) => line.trim())));
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    const ask = <T extends ProcessReply['type']>(request: ProcessRequest, expected: T) =>
      new Promise<Extract<ProcessReply, { type: T }>>((resolve, reject) => {
        const listener = (message: ProcessReply): void => {
          if (message.type === 'error') reject(new Error(message.message));
          else if (message.type === expected) resolve(message as Extract<ProcessReply, { type: T }>);
          else return;
          child.off('message', listener);
        };
        child.on('message', listener);
        child.send(request);
      });
    const started = await ask(
      {
        type: 'start',
        databaseUrl: this.#databaseUrl,
        schema: this.#schema,
        holderId,
        timings: this.#timings,
        clockOffsetMs,
      },
      'started',
    );
    return {
      endpoint: `http://127.0.0.1:${started.port}`,
      logs,
      rooms: async () => (await ask({ type: 'rooms' }, 'rooms')).count,
      close: async () => {
        await ask({ type: 'close' }, 'closed');
        await exited;
        this.#children.delete(child);
      },
      kill: async () => {
        child.kill('SIGKILL');
        await exited;
        this.#children.delete(child);
      },
    };
  }

  killAll(): void {
    for (const child of this.#children) child.kill('SIGKILL');
    this.#children.clear();
  }
}
