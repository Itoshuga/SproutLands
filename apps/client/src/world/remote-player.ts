// Another player's character (lot 2.5): shown slightly in the past, between the two server states around
// that moment (interpolation), so it moves smoothly whatever the jitter of the patches. No extrapolation:
// when states stop arriving, the character waits where it was last seen.
import type { Direction, Motion } from '@cozy/shared';
import { SUBPIXELS } from '@cozy/shared';

/** Server patch period (the room's patchRate). */
export const PATCH_MS = 50;
/** How far in the past remote characters are shown: two patch periods absorb the usual jitter. */
export const INTERPOLATION_MS = 100;

interface Snapshot {
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly facing: Direction;
  readonly motion: Motion;
}

export interface Pose {
  readonly x: number;
  readonly y: number;
  readonly facing: Direction;
  readonly motion: Motion;
}

export class RemotePlayer {
  #snapshots: Snapshot[] = [];

  /** Records a state of the character received at `now` (ms). */
  push(now: number, pose: Pose): void {
    const last = this.#snapshots.at(-1);
    if (last && last.x === pose.x && last.y === pose.y && last.facing === pose.facing && last.motion === pose.motion) {
      return;
    }
    let t = now;
    if (last) {
      // After a pause, start the movement from the last pose one period ago, not from the pause's start.
      if (now - last.t > 2 * PATCH_MS) this.#snapshots.push({ ...last, t: now - PATCH_MS });
      // Patches held back by the network arrive together: space them by their real period.
      else t = Math.max(now, Math.min(last.t + PATCH_MS, now + INTERPOLATION_MS / 2));
    }
    this.#snapshots.push({ t, ...pose });
    const horizon = now - 1000;
    while (this.#snapshots.length > 2 && (this.#snapshots[1]?.t ?? Infinity) < horizon) this.#snapshots.shift();
  }

  /** The pose to draw at `now`, in source pixels. */
  sample(now: number): Pose | undefined {
    const t = now - INTERPOLATION_MS;
    const snapshots = this.#snapshots;
    const first = snapshots[0];
    if (!first) return undefined;
    let pose: Pose = first;
    if (t > first.t) {
      pose = snapshots.at(-1) ?? first;
      for (let i = 0; i < snapshots.length - 1; i++) {
        const a = snapshots[i];
        const b = snapshots[i + 1];
        if (a && b && t >= a.t && t < b.t) {
          const alpha = (t - a.t) / (b.t - a.t);
          pose = { x: a.x + (b.x - a.x) * alpha, y: a.y + (b.y - a.y) * alpha, facing: b.facing, motion: b.motion };
          break;
        }
      }
    }
    return { ...pose, x: pose.x / SUBPIXELS, y: pose.y / SUBPIXELS };
  }
}
