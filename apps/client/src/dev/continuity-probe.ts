// Development builds only (lot 2.6, follow-up): checks that the world never "builds itself" at the edges of
// the screen while the camera moves. After every frame, the world image actually displayed (the low-res
// world target) is read back and compared with the previous frame shifted by the camera's movement:
// - a transparent pixel means part of the view was not drawn at all;
// - a pixel that differs from the same world position one frame earlier means something appeared,
//   vanished or was redrawn late (pop-in), typically at an edge.
// Meaningful with reduced motion (no water animation, glints or breathing selector): the world is then a
// pure function of the camera, except the player and the selected tile, which are excluded.
import { type Application, type RenderTexture, UPDATE_PRIORITY } from 'pixi.js';

export interface ContinuityFrame {
  /** The camera's view of this frame, in world source pixels. */
  readonly view: { readonly left: number; readonly top: number };
  /** A box around the player and the selected tile, in world source pixels, left out of the comparison. */
  readonly exclude: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
}

export interface ContinuityReport {
  readonly frames: number;
  /** Frames where the camera moved since the previous one. */
  readonly movingFrames: number;
  readonly comparedPixels: number;
  readonly transparentPixels: number;
  readonly mismatchedPixels: number;
  /** A few mismatches, for diagnosis: frame, position in the view (source pixels). */
  readonly examples: readonly { frame: number; x: number; y: number }[];
}

export function measureContinuity(
  app: Application,
  target: RenderTexture,
  sample: () => ContinuityFrame,
  durationMs: number,
): Promise<ContinuityReport> {
  return new Promise((resolve) => {
    let previous: { pixels: Uint8ClampedArray; width: number; height: number; frame: ContinuityFrame } | undefined;
    let frames = 0;
    let movingFrames = 0;
    let compared = 0;
    let transparent = 0;
    let mismatched = 0;
    const examples: { frame: number; x: number; y: number }[] = [];
    const started = performance.now();
    const excluded = (frame: ContinuityFrame, x: number, y: number): boolean => {
      const wx = frame.view.left + x;
      const wy = frame.view.top + y;
      const box = frame.exclude;
      return wx >= box.left && wx < box.right && wy >= box.top && wy < box.bottom;
    };
    const check = (): void => {
      const frame = sample();
      const { pixels, width, height } = app.renderer.extract.pixels(target);
      frames++;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) transparent++;
      if (previous && previous.width === width && previous.height === height) {
        const dx = frame.view.left - previous.frame.view.left;
        const dy = frame.view.top - previous.frame.view.top;
        if (dx !== 0 || dy !== 0) movingFrames++;
        for (let y = 0; y < height; y++) {
          const py = y + dy;
          if (py < 0 || py >= height) continue;
          for (let x = 0; x < width; x++) {
            const px = x + dx;
            if (px < 0 || px >= width || excluded(frame, x, y) || excluded(previous.frame, px, py)) continue;
            compared++;
            const a = (y * width + x) * 4;
            const b = (py * width + px) * 4;
            if (
              pixels[a] !== previous.pixels[b] ||
              pixels[a + 1] !== previous.pixels[b + 1] ||
              pixels[a + 2] !== previous.pixels[b + 2] ||
              pixels[a + 3] !== previous.pixels[b + 3]
            ) {
              mismatched++;
              if (examples.length < 8) examples.push({ frame: frames, x, y });
            }
          }
        }
      }
      previous = { pixels, width, height, frame };
      if (performance.now() - started < durationMs) return;
      app.ticker.remove(check);
      resolve({
        frames,
        movingFrames,
        comparedPixels: compared,
        transparentPixels: transparent,
        mismatchedPixels: mismatched,
        examples,
      });
    };
    // After the application has rendered the frame: what the player saw.
    app.ticker.add(check, undefined, UPDATE_PRIORITY.UTILITY - 2);
  });
}
