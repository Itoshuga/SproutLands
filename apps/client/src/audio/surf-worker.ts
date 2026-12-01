// Makes the surf loop off the main thread (about 50 ms of work: the title screen keeps its frames), and
// hands the samples back without copying them.
import { surf } from './synth.ts';

self.onmessage = (event: MessageEvent<{ rate: number }>) => {
  const samples = surf(event.data.rate);
  (self as unknown as Worker).postMessage(samples, [samples.buffer]);
};
