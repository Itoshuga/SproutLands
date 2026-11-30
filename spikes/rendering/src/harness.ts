// Measurement harness shared by both engines and driven by scripts/measure.ts through `window.spike`.

export interface FrameStats {
  frames: number;
  /** CPU time the engine spends per frame (simulation + render submission), measured inside the engine loop. */
  workMedianMs: number;
  workP95Ms: number;
  workP99Ms: number;
  workMaxMs: number;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  over20Ms: number;
  fps: number;
  /** WebGL draw calls per frame: each one is a GPU state change, the main cost on integrated GPUs. */
  drawCallsPerFrame: number;
  heapMb: number | null;
}

export interface SpikeApi {
  engine: string;
  zoom: number;
  entities: number;
  renderer: string;
  /** Freezes the simulation clock (camera and entities), for screenshots. */
  setFrozen(frozen: boolean): void;
  /** Inventory panel, when the page was opened with ?ui=dom or ?ui=canvas. */
  ui?: { rect(): { x: number; y: number; width: number; height: number }; selected(): number };
  measure(durationMs: number): Promise<FrameStats>;
}

declare global {
  interface Window {
    spike?: SpikeApi;
  }
}

/** GPU renderer string as exposed to WebGL (tells whether the browser really uses the GPU). */
export function webglRenderer(): string {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return 'no WebGL2';
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

// Counts WebGL draw calls. Installed when this module loads, before any engine creates its context.
let drawCalls = 0;
for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'] as const) {
    const original = (proto as unknown as Record<string, unknown>)[name];
    if (typeof original !== 'function') continue;
    (proto as unknown as Record<string, unknown>)[name] = function (this: unknown, ...args: unknown[]): unknown {
      drawCalls++;
      return (original as (...a: unknown[]) => unknown).apply(this, args);
    };
  }
}

let workStart = -1;
let workSamples: number[] | null = null;

/** Engines call these around their per-frame update and render. */
export const work = {
  start: (): void => {
    workStart = performance.now();
  },
  end: (): void => {
    if (workStart >= 0 && workSamples) workSamples.push(performance.now() - workStart);
    workStart = -1;
  },
};

/**
 * Records requestAnimationFrame intervals (what the player perceives, capped by the display refresh
 * rate) and the engine's CPU work per frame (which reveals the remaining headroom).
 */
export function measureFrames(durationMs: number): Promise<FrameStats> {
  workSamples = [];
  const drawCallsAtStart = drawCalls;
  return new Promise((resolve) => {
    const deltas: number[] = [];
    let last = -1;
    let start = -1;
    const tick = (now: number): void => {
      if (start < 0) start = now;
      if (last >= 0) deltas.push(now - last);
      last = now;
      if (now - start < durationMs) {
        requestAnimationFrame(tick);
        return;
      }
      const sorted = [...deltas].sort((a, b) => a - b);
      const workSorted = [...(workSamples ?? [])].sort((a, b) => a - b);
      workSamples = null;
      const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      const round = (n: number): number => Math.round(n * 100) / 100;
      resolve({
        frames: deltas.length,
        workMedianMs: round(percentile(workSorted, 50)),
        workP95Ms: round(percentile(workSorted, 95)),
        workP99Ms: round(percentile(workSorted, 99)),
        workMaxMs: round(workSorted.at(-1) ?? 0),
        medianMs: round(percentile(sorted, 50)),
        p95Ms: round(percentile(sorted, 95)),
        p99Ms: round(percentile(sorted, 99)),
        maxMs: round(sorted.at(-1) ?? 0),
        over20Ms: deltas.filter((d) => d > 20).length,
        fps: round((deltas.length * 1000) / (now - start)),
        drawCallsPerFrame: round((drawCalls - drawCallsAtStart) / Math.max(1, deltas.length)),
        heapMb: memory ? round(memory.usedJSHeapSize / 1048576) : null,
      });
    };
    requestAnimationFrame(tick);
  });
}

/** Simulation clock that can be frozen without stopping rendering. */
export class SimClock {
  private elapsed = 0;
  private frozen = false;

  advance(dtMs: number): number {
    if (this.frozen) return 0;
    this.elapsed += dtMs;
    return dtMs;
  }

  get timeMs(): number {
    return this.elapsed;
  }

  setFrozen(frozen: boolean): void {
    this.frozen = frozen;
  }
}
