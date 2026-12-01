// Sounds made by the game itself (lot 3.8): the packs have no footsteps, no ambience and no interface
// click, so these are synthesised (original work of the project: no licence question). Pure functions of a
// seed, mono samples at a given rate: the same sound on every machine, testable without a browser. They are
// provisional: to be judged by ear in playtests, and replaced if a sound designer's recordings come
// (decision log, H-14).

/** A small, fast pseudo-random generator (mulberry32): deterministic noise from a seed. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A one-pole low-pass filter, cut-off in hertz (may change sample by sample). */
function lowPass(rate: number): (x: number, cutoff: number) => number {
  let y = 0;
  return (x, cutoff) => {
    y += (1 - Math.exp((-2 * Math.PI * cutoff) / rate)) * (x - y);
    return y;
  };
}

/** A one-pole high-pass filter: what a low-pass takes away. */
function highPass(rate: number): (x: number, cutoff: number) => number {
  const low = lowPass(rate);
  return (x, cutoff) => x - low(x, cutoff);
}

/** Scales samples so that the loudest one reaches `peak`. */
function normalise(samples: Float32Array<ArrayBuffer>, peak: number): Float32Array<ArrayBuffer> {
  let max = 0;
  for (const s of samples) max = Math.max(max, Math.abs(s));
  if (max > 0) for (let i = 0; i < samples.length; i++) samples[i] = ((samples[i] ?? 0) / max) * peak;
  return samples;
}

/** A swell: rises and falls once over a period, peakier than a sine (a wave, not a tide). */
const swell = (phase: number): number => ((1 - Math.cos(2 * Math.PI * (phase - Math.floor(phase)))) / 2) ** 1.6;

/**
 * Surf on the shore, a seamless loop of `seconds`: a deep body of brown noise that opens and closes with the
 * waves, and a hiss of foam at their crests. The waves come at periods dividing the loop (a half, a third,
 * a fifth), so that the swell itself loops without a seam; the noise is cross-faded over its last second.
 */
export function surf(rate: number, seconds = 16, seed = 1): Float32Array<ArrayBuffer> {
  const length = Math.round(rate * seconds);
  const fade = rate; // one second
  const raw = new Float32Array(length + fade);
  const next = random(seed);
  const body = lowPass(rate);
  const foamLow = lowPass(rate);
  const foamHigh = highPass(rate);
  let brown = 0;
  for (let i = 0; i < raw.length; i++) {
    const t = (i % length) / length;
    const wave = 0.2 + 0.5 * swell(t * 2) + 0.3 * swell(t * 3 + 0.35) + 0.12 * swell(t * 5 + 0.7);
    const white = next() * 2 - 1;
    brown = 0.985 * brown + 0.06 * white;
    const deep = body(brown, 250 + 700 * wave) * (0.5 + 0.5 * wave);
    const foam = foamLow(foamHigh(white, 1800), 4500) * wave ** 3 * 0.35;
    raw[i] = deep + foam;
  }
  const out = raw.slice(0, length);
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    out[i] = (raw[i] ?? 0) * k + (raw[length + i] ?? 0) * (1 - k);
  }
  return normalise(out, 0.9);
}

export type Surface = 'grass' | 'sand' | 'soil' | 'stone' | 'wood';
export const SURFACES: readonly Surface[] = ['grass', 'sand', 'soil', 'stone', 'wood'];

/** An envelope: a short attack, then an exponential decay of time constant `decay` (seconds). */
const envelope = (t: number, attack: number, decay: number): number =>
  t < attack ? t / attack : Math.exp(-(t - attack) / decay);

/**
 * One footstep on a surface: a heel and a lighter toe a few milliseconds later, each a burst of filtered
 * noise (grass rustles, sand crunches in grains, soil thuds) or a struck tone (a stone's click, the hollow
 * knock of the pier's planks).
 */
export function footstep(surface: Surface, rate: number, seed = 1): Float32Array<ArrayBuffer> {
  const next = random(seed * 7919 + SURFACES.indexOf(surface));
  const duration = { grass: 0.11, sand: 0.14, soil: 0.1, stone: 0.07, wood: 0.13 }[surface];
  const out = new Float32Array(Math.round(rate * duration));
  const low = lowPass(rate);
  const low2 = lowPass(rate);
  const high = highPass(rate);
  const toe = 0.016 + next() * 0.008;
  const pitch = 0.94 + next() * 0.12;
  let grain = 1;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const white = next() * 2 - 1;
    // Heel, then toe at 60 %.
    const hit = (attack: number, decay: number): number =>
      envelope(t, attack, decay) + (t > toe ? 0.6 * envelope(t - toe, attack, decay) : 0);
    let s = 0;
    switch (surface) {
      case 'grass': {
        const crackle = next() < 0.04 ? (next() * 2 - 1) * 2 : 0;
        s = low(high(white + crackle, 900), 5200) * hit(0.004, 0.022);
        break;
      }
      case 'sand': {
        if (next() < 0.008) grain = 0.3 + next() * 0.7; // grains rolling under the foot
        s = high(low(white, 1700), 220) * grain * hit(0.009, 0.035);
        break;
      }
      case 'soil': {
        const thud = Math.sin(2 * Math.PI * 80 * pitch * t) * envelope(t, 0.003, 0.02);
        s = low(white, 650) * 1.6 * hit(0.004, 0.02) + thud * 0.7;
        break;
      }
      case 'stone': {
        const ping =
          0.35 * Math.sin(2 * Math.PI * 1900 * pitch * t) * envelope(t, 0.001, 0.012) +
          0.15 * Math.sin(2 * Math.PI * 3150 * pitch * t) * envelope(t, 0.001, 0.008);
        s = high(white, 2000) * hit(0.001, 0.008) + ping;
        break;
      }
      case 'wood': {
        const knock =
          0.8 * Math.sin(2 * Math.PI * 190 * pitch * t) * envelope(t, 0.002, 0.05) +
          0.45 * Math.sin(2 * Math.PI * 410 * pitch * t) * envelope(t, 0.002, 0.03) +
          0.2 * Math.sin(2 * Math.PI * 870 * pitch * t) * envelope(t, 0.001, 0.015);
        s = knock + low2(white, 2500) * 0.9 * hit(0.001, 0.006);
        break;
      }
    }
    out[i] = s;
  }
  // The last milliseconds faded out: no click when the buffer ends.
  const tail = Math.min(out.length, Math.round(rate * 0.01));
  for (let i = 0; i < tail; i++) out[out.length - 1 - i] = (out[out.length - 1 - i] ?? 0) * (i / tail);
  return normalise(out, 0.8);
}

/** A soft wooden "tok" for the interface's buttons, in keeping with the wooden panels. */
export function press(rate: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.round(rate * 0.05));
  const next = random(5);
  const low = lowPass(rate);
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    out[i] =
      0.7 * Math.sin(2 * Math.PI * 820 * t) * envelope(t, 0.001, 0.012) +
      0.3 * Math.sin(2 * Math.PI * 1360 * t) * envelope(t, 0.001, 0.007) +
      0.25 * low(next() * 2 - 1, 3000) * envelope(t, 0.0005, 0.003);
  }
  return normalise(out, 0.7);
}
