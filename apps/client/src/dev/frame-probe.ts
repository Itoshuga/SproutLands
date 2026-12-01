// Development builds only (lot 2.6): frame statistics measured inside the real client, for `pnpm perf`.
// The production bundle never contains it: main.ts imports it behind import.meta.env.DEV.
// - Frame intervals come from requestAnimationFrame (what the player perceives, capped by the display).
// - Work is the CPU the game spends per frame: from the first update of the frame to the end of the
//   application's render submission (the GPU work that follows is not included).
import { FrameMonitor } from '@cozy/telemetry';
import { type Application, UPDATE_PRIORITY } from 'pixi.js';

export interface FrameStats {
  readonly frames: number;
  readonly fps: number;
  readonly medianMs: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  readonly over20Ms: number;
  readonly workMedianMs: number;
  readonly workP99Ms: number;
  readonly drawCallsPerFrame: number;
  readonly heapMb: number | null;
}

declare global {
  interface Window {
    __cozyFrames?: { measure(durationMs: number): Promise<FrameStats> };
    /** The Pixi application, for experiments from the console (development only). */
    __cozyApp?: Application;
  }
}

const round = (n: number): number => Math.round(n * 100) / 100;

export function installFrameProbe(app: Application): void {
  let monitor: FrameMonitor | null = null;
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
  // Around everything the frame does: before the first update, after the application's render.
  app.ticker.add(() => monitor?.beginWork(performance.now()), undefined, UPDATE_PRIORITY.INTERACTION + 1);
  app.ticker.add(() => monitor?.endWork(performance.now()), undefined, UPDATE_PRIORITY.UTILITY - 1);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) monitor?.pause();
  });

  window.__cozyApp = app;
  window.__cozyFrames = {
    measure(durationMs) {
      const current = new FrameMonitor({ capacity: Math.ceil(durationMs / 1000) * 500 });
      monitor = current;
      const drawCallsAtStart = drawCalls;
      return new Promise((resolve) => {
        let start = -1;
        const tick = (now: number): void => {
          if (start < 0) start = now;
          current.frame(now);
          if (now - start < durationMs) {
            requestAnimationFrame(tick);
            return;
          }
          monitor = null;
          const report = current.report();
          const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
          resolve({
            frames: report.frames,
            fps: round((report.frames * 1000) / (now - start)),
            medianMs: round(report.frameMs.p50),
            p95Ms: round(report.frameMs.p95),
            p99Ms: round(report.frameMs.p99),
            maxMs: round(report.frameMs.max),
            over20Ms: report.over20Ms,
            workMedianMs: round(report.workMs.p50),
            workP99Ms: round(report.workMs.p99),
            drawCallsPerFrame: round((drawCalls - drawCallsAtStart) / Math.max(1, report.frames)),
            heapMb: memory ? round(memory.usedJSHeapSize / 1048576) : null,
          });
        };
        requestAnimationFrame(tick);
      });
    },
  };
}
