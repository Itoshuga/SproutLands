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

/**
 * The three viewports of the world (lot 2.6 follow-up: nothing may appear at the edges while moving).
 * - visible: the camera's view, exactly what the world target holds each frame;
 * - drawn: visible plus one tile, covered whatever the camera's offset within a tile (ocean tiles, foam):
 *   anything that can touch a visible pixel is in the scene before the frame is rendered;
 * - prepared: visible plus one screen on every side, where terrain chunks (and their cached textures)
 *   and things are made ready long before they can come into view, whatever the camera's speed.
 * Only the visible pixels are rendered: the margins cost scene preparation, not fill rate.
 */
export function expandView(view: ViewRect, marginX: number, marginY: number = marginX): ViewRect {
  return {
    left: view.left - marginX,
    top: view.top - marginY,
    width: view.width + 2 * marginX,
    height: view.height + 2 * marginY,
  };
}

export const overlaps = (view: ViewRect, left: number, top: number, width: number, height: number): boolean =>
  left < view.left + view.width && left + width > view.left && top < view.top + view.height && top + height > view.top;

export const contains = (view: ViewRect, x: number, y: number): boolean =>
  x >= view.left && x < view.left + view.width && y >= view.top && y < view.top + view.height;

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
