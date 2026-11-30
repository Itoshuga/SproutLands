import { RollingWindow, type Summary } from './stats.ts';

/**
 * What the player perceives (intervals between displayed frames, capped by the display refresh rate) and
 * the CPU the game spends per frame (update + render submission), which reveals the remaining headroom.
 */
export interface FrameReport {
  readonly frames: number;
  readonly fps: number;
  readonly frameMs: Summary;
  readonly workMs: Summary;
  /** Frames above the 20 ms budget (architecture §15). */
  readonly over20Ms: number;
  /** Frames above `stallMs`: visible hitches, reported apart from the budget statistics. */
  readonly stalls: number;
}

export interface FrameMonitorOptions {
  /** Number of recent frames kept (default 600, 10 s at 60 Hz). */
  readonly capacity?: number;
  readonly stallMs?: number;
}

/**
 * Rolling frame-time monitor. The game calls `frame(now)` once per requestAnimationFrame, and
 * `beginWork`/`endWork` around its own update and render. It calls `pause()` when the tab is hidden: the
 * browser suspends rendering, and the gap until the next frame is not a hitch the player saw.
 */
export class FrameMonitor {
  readonly #frames: RollingWindow;
  readonly #work: RollingWindow;
  readonly #stallMs: number;
  #last = -1;
  #workStart = -1;
  #over20 = 0;
  #stalls = 0;

  constructor(options: FrameMonitorOptions = {}) {
    const capacity = options.capacity ?? 600;
    this.#frames = new RollingWindow(capacity);
    this.#work = new RollingWindow(capacity);
    this.#stallMs = options.stallMs ?? 100;
  }

  frame(now: number): void {
    if (this.#last >= 0 && now >= this.#last) {
      const interval = now - this.#last;
      this.#frames.push(interval);
      if (interval > 20) this.#over20++;
      if (interval > this.#stallMs) this.#stalls++;
    }
    this.#last = now;
  }

  beginWork(now: number): void {
    this.#workStart = now;
  }

  endWork(now: number): void {
    if (this.#workStart >= 0 && now >= this.#workStart) this.#work.push(now - this.#workStart);
    this.#workStart = -1;
  }

  /** The next interval is discarded (hidden tab, focus loss, debugger pause). */
  pause(): void {
    this.#last = -1;
    this.#workStart = -1;
  }

  report(): FrameReport {
    const frameMs = this.#frames.summary();
    return {
      frames: frameMs.count,
      fps: frameMs.mean > 0 ? 1000 / frameMs.mean : 0,
      frameMs,
      workMs: this.#work.summary(),
      over20Ms: this.#over20,
      stalls: this.#stalls,
    };
  }

  /** Starts a new measurement window. */
  reset(): void {
    this.#frames.clear();
    this.#work.clear();
    this.#over20 = 0;
    this.#stalls = 0;
    this.pause();
  }
}
