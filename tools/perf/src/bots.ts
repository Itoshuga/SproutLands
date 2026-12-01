// Bots for `pnpm perf` (lot 2.6): Colyseus clients that join an island with a ticket and walk like players
// (straight lines, turns, pauses, some running), one numbered input per 50 ms step, exactly as the real
// client sends them. They count the bytes they receive and how long the server takes to acknowledge
// their inputs.
import { ISLAND_ROOM, MOVE_MESSAGE, MOVEMENT, type MoveInput } from '@cozy/shared';
import { summarize, type Summary } from '@cozy/telemetry';

let bytesReceived = 0;

// The Colyseus SDK captures globalThis.WebSocket when imported: count received bytes through a subclass.
const NativeWebSocket = globalThis.WebSocket;
globalThis.WebSocket = class CountingWebSocket extends NativeWebSocket {
  constructor(...args: ConstructorParameters<typeof NativeWebSocket>) {
    super(...args);
    this.addEventListener('message', (event: MessageEvent) => {
      const data: unknown = event.data;
      if (data instanceof ArrayBuffer) bytesReceived += data.byteLength;
      else if (typeof data === 'string') bytesReceived += Buffer.byteLength(data);
      else if (data instanceof Blob) bytesReceived += data.size;
    });
  }
};
const { Client } = await import('@colyseus/sdk');
type Room = Awaited<ReturnType<InstanceType<typeof Client>['joinOrCreate']>>;

/** Bytes received by every bot of this process so far (state patches, messages, handshakes). */
export const receivedBytes = (): number => bytesReceived;

const STEPS: readonly MoveInput[] = [
  { dx: 1, dy: 0, run: false },
  { dx: -1, dy: 0, run: false },
  { dx: 0, dy: 1, run: false },
  { dx: 0, dy: -1, run: false },
  { dx: 1, dy: 1, run: false },
  { dx: -1, dy: -1, run: false },
];

interface StatePlayer {
  readonly seq: number;
}

export class Bot {
  readonly #endpoint: string;
  #room: Room | undefined;
  #timer: NodeJS.Timeout | undefined;
  #seq = 0;
  #moving = false;
  #input: MoveInput = { dx: 0, dy: 0, run: false };
  #turnIn = 0;
  readonly #sentAt = new Map<number, number>();
  readonly #ackMs: number[] = [];

  constructor(endpoint: string) {
    this.#endpoint = endpoint;
  }

  /** Joins the island; resolves with the time it took (ms), the wake of the island included. */
  async join(islandId: string, ticket: string): Promise<number> {
    const started = performance.now();
    const room = await new Client(this.#endpoint).joinOrCreate(ISLAND_ROOM, { islandId, ticket });
    const elapsed = performance.now() - started;
    this.#room = room;
    room.onMessage('*', () => undefined); // the island document: counted in bytes, otherwise ignored
    room.onStateChange((state: { players?: { get(id: string): StatePlayer | undefined } }) => {
      const mine = state.players?.get(room.sessionId);
      if (!mine) return;
      const now = performance.now();
      for (const [seq, sent] of this.#sentAt) {
        if (seq > mine.seq) continue;
        this.#ackMs.push(now - sent);
        this.#sentAt.delete(seq);
      }
    });
    return elapsed;
  }

  /**
   * Walks until stopped: a new direction every 0.5 to 2.5 s, a pause one time in six, running one in five.
   * Steps are owed by elapsed time, like the real client's fixed-step accumulator: exactly 20 inputs per
   * second even where timers are coarse (Node on Windows fires a 50 ms interval every 62 ms).
   */
  walk(random: () => number = Math.random): void {
    let last = performance.now();
    let owed = 0;
    this.#timer = setInterval(() => {
      const now = performance.now();
      owed += (now - last) / MOVEMENT.stepMs;
      last = now;
      for (; owed >= 1; owed--) this.#step(random);
    }, 10);
  }

  #step(random: () => number): void {
    if (--this.#turnIn <= 0) {
      this.#turnIn = Math.round((500 + random() * 2000) / MOVEMENT.stepMs);
      const base = STEPS[Math.floor(random() * STEPS.length)];
      this.#input = random() < 1 / 6 || !base ? { dx: 0, dy: 0, run: false } : { ...base, run: random() < 0.2 };
    }
    const idle = this.#input.dx === 0 && this.#input.dy === 0;
    if (idle && !this.#moving) return;
    const seq = ++this.#seq;
    this.#sentAt.set(seq, performance.now());
    this.#room?.send(MOVE_MESSAGE, { seq, ...this.#input });
    this.#moving = !idle;
  }

  /** Inputs sent so far. */
  get sent(): number {
    return this.#seq;
  }

  stop(): void {
    clearInterval(this.#timer);
  }

  /** Time from sending an input to seeing it acknowledged in the state. */
  ackSummary(): Summary {
    return summarize(this.#ackMs);
  }

  get ackSamples(): readonly number[] {
    return this.#ackMs;
  }

  async leave(): Promise<void> {
    this.stop();
    await this.#room?.leave().catch(() => undefined);
    this.#room = undefined;
  }
}
