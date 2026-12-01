// Listening bench (lot 3.8): every sound of the game, to judge by ear. The pack's sounds as built
// (audio.json), and the game's own (synth.ts in the client): the surf in a loop, footsteps one by one or at
// the walking and running pace, the interface's press; their WAV files to download. Development only.
import { footstep, press, SURFACES, type Surface, surf } from '@cozy/client/audio/synth';

const RATE = 24_000;
const context = new AudioContext();
const $ = (selector: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
};

function bufferOf(samples: Float32Array<ArrayBuffer>): AudioBuffer {
  const buffer = context.createBuffer(1, samples.length, RATE);
  buffer.copyToChannel(samples, 0);
  return buffer;
}

function play(buffer: AudioBuffer, { loop = false, volume = 1, detune = 0 } = {}): AudioBufferSourceNode {
  void context.resume();
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = loop;
  source.detune.value = detune;
  const gain = context.createGain();
  gain.gain.value = volume;
  source.connect(gain).connect(context.destination);
  source.start();
  return source;
}

/** A 16-bit mono WAV of the samples, for listening elsewhere. */
function wav(samples: Float32Array): string {
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, s: string): void => [...s].forEach((c, i) => data.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  data.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, RATE, true);
  data.setUint32(28, RATE * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  text(36, 'data');
  data.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => data.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 32767), true));
  return URL.createObjectURL(new Blob([data.buffer], { type: 'audio/wav' }));
}

function button(label: string, action: (b: HTMLButtonElement) => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', () => action(b));
  return b;
}

function download(name: string, samples: Float32Array): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = wav(samples);
  a.download = `${name}.wav`;
  a.textContent = 'WAV';
  return a;
}

function row(...children: Node[]): HTMLElement {
  const div = document.createElement('div');
  div.className = 'row';
  div.append(...children);
  return div;
}

function heading(text: string): HTMLElement {
  const h = document.createElement('h2');
  h.textContent = text;
  return h;
}

// --------------------------------------------------------------------------------- made sounds
const surfSamples = surf(RATE);
const surfBuffer = bufferOf(surfSamples);
const steps = new Map<Surface, { samples: Float32Array<ArrayBuffer>; buffer: AudioBuffer }[]>(
  SURFACES.map((surface) => [
    surface,
    [1, 2, 3].map((seed) => {
      const samples = footstep(surface, RATE, seed);
      return { samples, buffer: bufferOf(samples) };
    }),
  ]),
);
const pressSamples = press(RATE);

let surfPlaying: AudioBufferSourceNode | undefined;
const made = $('#made');
made.append(
  heading('Sons faits par le jeu'),
  row(
    button('Ressac en boucle', (b) => {
      if (surfPlaying) {
        surfPlaying.stop();
        surfPlaying = undefined;
      } else surfPlaying = play(surfBuffer, { loop: true, volume: 0.55 });
      b.setAttribute('aria-pressed', String(surfPlaying !== undefined));
    }),
    download('ambience.surf', surfSamples),
  ),
  row(
    button('Bouton', () => play(bufferOf(pressSamples), { volume: 0.5 })),
    download('ui.press', pressSamples),
  ),
  ...SURFACES.map((surface) =>
    row(
      document.createTextNode(`Pas : ${surface}`),
      ...(steps.get(surface) ?? []).flatMap((step, i) => [
        button(`${i + 1}`, () => play(step.buffer, { volume: 0.6 })),
        download(`step.${surface}.${i + 1}`, step.samples),
      ]),
    ),
  ),
);

// ---------------------------------------------------------------------------------------- walk
// Steps at the game's pace (Footsteps: a stride of 15 px at 55 px/s, 19 px at 85 px/s), varied as in game.
let walking: ReturnType<typeof setInterval> | undefined;
const surfaceChoice = document.createElement('select');
surfaceChoice.setAttribute('aria-label', 'Surface');
for (const surface of SURFACES) surfaceChoice.append(new Option(surface, surface));
const walk = (pace: 'walk' | 'run') => (b: HTMLButtonElement) => {
  clearInterval(walking);
  const already = b.getAttribute('aria-pressed') === 'true';
  for (const other of $('#walk').querySelectorAll('button')) other.setAttribute('aria-pressed', 'false');
  if (already) return;
  b.setAttribute('aria-pressed', 'true');
  const interval = pace === 'walk' ? (15 / 55) * 1000 : (19 / 85) * 1000;
  walking = setInterval(() => {
    const variants = steps.get(surfaceChoice.value as Surface) ?? [];
    const step = variants[Math.floor(Math.random() * variants.length)];
    if (step) play(step.buffer, { volume: pace === 'run' ? 0.3 : 0.22, detune: (Math.random() * 2 - 1) * 80 });
  }, interval);
};
$('#walk').append(
  heading('Marche'),
  row(surfaceChoice, button('Marcher', walk('walk')), button('Courir', walk('run'))),
);

// ----------------------------------------------------------------------------------- pack sounds
interface AudioDescription {
  readonly sounds: Readonly<Record<string, { readonly file: string; readonly gainDb: number }>>;
}
const pack = $('#pack');
pack.append(heading('Bruitages du pack'));
try {
  const description = (await (await fetch('/audio.json')).json()) as AudioDescription;
  for (const [id, sound] of Object.entries(description.sounds)) {
    let buffer: AudioBuffer | undefined;
    pack.append(
      row(
        button(id, () => {
          void (async () => {
            buffer ??= await context.decodeAudioData(await (await fetch(`/${sound.file}`)).arrayBuffer());
            play(buffer, { volume: 10 ** (sound.gainDb / 20) });
          })();
        }),
      ),
    );
  }
} catch {
  pack.append(row(document.createTextNode('audio.json absent : lancer pnpm assets:build')));
}
