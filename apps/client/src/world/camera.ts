// The camera: a centre in world source pixels. The visible rectangle is snapped to whole source pixels
// (ADR 0005), so every sprite lands on the pixel grid of the low-resolution world target (ADR 0011).
import type { Container } from 'pixi.js';
import type { StageMetrics } from '../stage.ts';

export interface ViewRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export class Camera {
  x = 0;
  y = 0;

  view(metrics: StageMetrics): ViewRect {
    const left = Math.round(this.x - metrics.worldWidth / 2);
    const top = Math.round(this.y - metrics.worldHeight / 2);
    return { left, top, width: metrics.worldWidth, height: metrics.worldHeight };
  }

  /** Moves a world container so that the view's top-left corner is at the target's origin. */
  apply(container: Container, metrics: StageMetrics): ViewRect {
    const view = this.view(metrics);
    container.position.set(-view.left, -view.top);
    return view;
  }
}
