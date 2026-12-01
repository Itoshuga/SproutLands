// The game's own sounds (synth.ts) put on the sound board under stable ids, made once at start: three
// footsteps per surface and the interface's press (about 11 ms, after the first frame), and the surf of the
// ambience (about 50 ms: made in a worker, so that the title screen keeps its frames).
import type { SoundBoard } from './sound-board.ts';
import { footstep, press, SURFACES, type Surface, surf } from './synth.ts';

/** Rate of the made sounds: enough for footsteps and surf, half the work of 48 kHz. */
const RATE = 24_000;
export const STEP_VARIANTS = 3;

export const stepIds = (surface: Surface): string[] =>
  Array.from({ length: STEP_VARIANTS }, (_, i) => `step.${surface}.${i + 1}`);

/** Makes the sounds; the surf is on the board once its worker is done (or at once where workers are missing). */
export function addProceduralSounds(board: SoundBoard): Promise<void> {
  for (const surface of SURFACES) {
    stepIds(surface).forEach((id, i) => board.addSamples(id, footstep(surface, RATE, i + 1), RATE));
  }
  board.addSamples('ui.press', press(RATE), RATE);
  if (typeof Worker === 'undefined') {
    board.addSamples('ambience.surf', surf(RATE), RATE);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./surf-worker.ts', import.meta.url), { type: 'module' });
    const done = (samples?: Float32Array<ArrayBuffer>): void => {
      board.addSamples('ambience.surf', samples ?? surf(RATE), RATE);
      worker.terminate();
      resolve();
    };
    worker.onmessage = (event: MessageEvent<Float32Array<ArrayBuffer>>) => done(event.data);
    worker.onerror = () => done(); // made here instead: the ambience never depends on the worker
    worker.postMessage({ rate: RATE });
  });
}
