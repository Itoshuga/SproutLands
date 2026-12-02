// The game's sounds (lot 3.2): Web Audio, one gain per bus (effects, interface, music, ambience) under a
// master gain, the sounds built by the pipeline (audio.json, Opus). Browsers start audio suspended until
// the player's first gesture: the board unlocks itself then, and a sound asked for before is simply not
// played (never queued: a late burst of sounds would be worse than silence). Repeated sounds vary a
// little in pitch, so that the hundredth pick does not sound like the first. Volumes come from the
// settings (lot 3.8).

export type Bus = 'sfx' | 'ui' | 'music' | 'ambience';

interface AudioDescription {
  readonly format: 'cozy-audio';
  readonly sounds: Readonly<Record<string, { readonly file: string; readonly gainDb: number }>>;
}

export interface PlayOptions {
  readonly bus?: Bus;
  /** Linear volume of this play, on top of the bus (default 1). */
  readonly volume?: number;
  /** Random pitch variation, in cents either way (default 0). */
  readonly vary?: number;
  /** Pitch shift, in cents (default 0): a sound made heavier or lighter, before its variation. */
  readonly pitch?: number;
}

export class SoundBoard {
  readonly #context: AudioContext;
  readonly #master: GainNode;
  readonly #buses: Record<Bus, GainNode>;
  readonly #buffers = new Map<string, AudioBuffer>();
  readonly #gains = new Map<string, number>();

  private constructor(context: AudioContext) {
    this.#context = context;
    this.#master = context.createGain();
    this.#master.connect(context.destination);
    const bus = (volume: number): GainNode => {
      const gain = context.createGain();
      gain.gain.value = volume;
      gain.connect(this.#master);
      return gain;
    };
    this.#buses = { sfx: bus(0.8), ui: bus(0.6), music: bus(0.5), ambience: bus(0.6) };
    this.#master.gain.value = 0.8;
    const unlock = (): void => {
      void context.resume();
      if (context.state === 'running') {
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
      }
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  /** Creates the board and decodes every sound in the background: the game never waits for audio. */
  static create(): SoundBoard | null {
    const Context = window.AudioContext as typeof AudioContext | undefined;
    if (!Context) return null; // no Web Audio: a silent game rather than a broken one
    const board = new SoundBoard(new Context());
    void board.#load().catch((error: unknown) => console.warn('sounds unavailable:', error));
    return board;
  }

  async #load(): Promise<void> {
    const response = await fetch('/audio.json');
    if (!response.ok) throw new Error(`audio.json: HTTP ${response.status}`);
    const description = (await response.json()) as AudioDescription;
    await Promise.all(
      Object.entries(description.sounds).map(async ([id, sound]) => {
        const data = await (await fetch(`/${sound.file}`)).arrayBuffer();
        this.#buffers.set(id, await this.#context.decodeAudioData(data));
        this.#gains.set(id, 10 ** (sound.gainDb / 20));
      }),
    );
  }

  play(id: string, options: PlayOptions = {}): void {
    const buffer = this.#buffers.get(id);
    if (!buffer || this.#context.state !== 'running') return;
    const source = this.#context.createBufferSource();
    source.buffer = buffer;
    const detune = (options.pitch ?? 0) + (options.vary ? (Math.random() * 2 - 1) * options.vary : 0);
    if (detune) source.detune.value = detune;
    const gain = this.#context.createGain();
    gain.gain.value = (options.volume ?? 1) * (this.#gains.get(id) ?? 1);
    source.connect(gain).connect(this.#buses[options.bus ?? 'sfx']);
    source.start();
  }

  /** One of several variants, at random (e.g. two "blup"). */
  playOneOf(ids: readonly string[], options: PlayOptions = {}): void {
    const id = ids[Math.floor(Math.random() * ids.length)];
    if (id) this.play(id, options);
  }

  /** Registers a sound made by the game itself (synth.ts): mono samples at their own rate. */
  addSamples(id: string, samples: Float32Array<ArrayBuffer>, rate: number): void {
    const buffer = this.#context.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    this.#buffers.set(id, buffer);
    this.#gains.set(id, 1);
  }

  /**
   * A sound played in a loop (the ambience) until the returned function stops it. It starts, fading in,
   * as soon as audio is allowed (the player's first gesture), and fades out when stopped.
   */
  loop(id: string, options: PlayOptions & { readonly fadeMs?: number } = {}): () => void {
    const context = this.#context;
    let playing: { source: AudioBufferSourceNode; gain: GainNode } | undefined;
    let stopped = false;
    const start = (): void => {
      const buffer = this.#buffers.get(id);
      if (stopped || playing || !buffer || context.state !== 'running') return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, context.currentTime);
      gain.gain.linearRampToValueAtTime(
        (options.volume ?? 1) * (this.#gains.get(id) ?? 1),
        context.currentTime + (options.fadeMs ?? 2500) / 1000,
      );
      source.connect(gain).connect(this.#buses[options.bus ?? 'ambience']);
      source.start();
      playing = { source, gain };
    };
    context.addEventListener('statechange', start);
    start();
    return () => {
      stopped = true;
      context.removeEventListener('statechange', start);
      if (!playing) return;
      const now = context.currentTime;
      playing.gain.gain.cancelScheduledValues(now);
      playing.gain.gain.setValueAtTime(playing.gain.gain.value, now);
      playing.gain.gain.linearRampToValueAtTime(0, now + 0.8);
      playing.source.stop(now + 0.9);
    };
  }

  setVolume(bus: Bus | 'master', volume: number): void {
    const gain = bus === 'master' ? this.#master : this.#buses[bus];
    gain.gain.value = Math.max(0, Math.min(1, volume));
  }
}

/** A board that plays nothing (no Web Audio, tests). */
export const SILENT: Pick<SoundBoard, 'play' | 'playOneOf' | 'loop'> = {
  play: () => undefined,
  playOneOf: () => undefined,
  loop: () => () => undefined,
};

export type Sounds = Pick<SoundBoard, 'play' | 'playOneOf' | 'loop'>;
