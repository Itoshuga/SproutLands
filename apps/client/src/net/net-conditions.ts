// Network conditions simulator, development builds only (lot 2.5): `?net=150,2` plays the game as if the
// round trip took 150 ms and 2 % of packets were lost. The game connection is a WebSocket over TCP, so a
// lost packet is not lost: it is retransmitted after a timeout and everything behind it waits (ordered
// delivery). The simulator reproduces exactly that, in both directions. Absent from production builds.

export interface NetConditions {
  readonly rttMs: number;
  readonly lossPercent: number;
}

/** The conditions asked for in the address, in development only. */
export function netConditionsFromUrl(): NetConditions | null {
  if (!import.meta.env.DEV) return null;
  const raw = new URLSearchParams(location.search).get('net');
  if (!raw) return null;
  const [rtt = 0, loss = 0] = raw.split(',').map(Number);
  if (!Number.isFinite(rtt) || !Number.isFinite(loss) || rtt < 0 || loss < 0 || loss > 50) return null;
  return { rttMs: rtt, lossPercent: loss };
}

/** One direction of a simulated connection: ordered, delayed, with TCP-like retransmission stalls. */
export class DelayLine<T> {
  readonly #oneWayMs: number;
  readonly #lossPercent: number;
  readonly #retransmitMs: number;
  readonly #deliver: (value: T) => void;
  #lastDue = 0;

  constructor(conditions: NetConditions, deliver: (value: T) => void) {
    this.#oneWayMs = conditions.rttMs / 2;
    this.#lossPercent = conditions.lossPercent;
    this.#retransmitMs = Math.max(200, 2 * conditions.rttMs); // minimum TCP retransmission timeout
    this.#deliver = deliver;
  }

  push(value: T): void {
    const now = performance.now();
    let due = now + this.#oneWayMs * (0.9 + Math.random() * 0.2); // ±10 % jitter
    if (Math.random() * 100 < this.#lossPercent) due += this.#retransmitMs;
    due = Math.max(due, this.#lastDue); // TCP never reorders: a stalled packet holds back the ones behind
    this.#lastDue = due;
    setTimeout(() => this.#deliver(value), due - now);
  }
}
