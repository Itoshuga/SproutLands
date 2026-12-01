import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type AudioDeclaration,
  analysisArgs,
  buildAudio,
  encodeArgs,
  parseDurationMs,
  parseMaxVolume,
  resolveFfmpegPath,
  trimArgs,
  validateAudioDeclarations,
} from '../src/audio.ts';
import type { SourcePack } from '../src/manifest/types.ts';

const PACKS: Record<string, SourcePack> = {
  ok: { register: 'R-T1', title: 'test', licence: 'commercial' },
  proto: { register: 'R-T2', title: 'test', licence: 'prototype-only' },
  owner: { register: 'R-T4', title: 'test', licence: 'owner-approved' },
  banned: { register: 'R-T3', title: 'test', licence: 'excluded' },
};
const sound = (id: string, pack = 'ok', extra: Partial<AudioDeclaration> = {}): AudioDeclaration => ({
  id,
  pack,
  file: `${id}.wav`,
  category: 'sfx',
  ...extra,
});

describe('audio processing steps', () => {
  it('trims silence at the edges only, never inside a sound', () => {
    const filter = trimArgs('in.wav', 'out.wav').join(' ');
    expect(filter).toContain('areverse');
    expect(filter).not.toContain('stop_periods'); // stop_periods would also cut pauses inside the sound
    expect(filter).toContain('channel_layouts=mono');
  });

  it('measures and encodes the same intermediate file, with deterministic output', () => {
    expect(analysisArgs('trimmed.wav')).toContain('volumedetect');
    const encode = encodeArgs('trimmed.wav', 'out.ogg', 10.904);
    expect(encode).toContain('volume=10.90dB');
    expect(encode).toEqual(expect.arrayContaining(['libopus', '+bitexact', '-map_metadata']));
  });

  it('parses ffmpeg reports, and refuses a silent sound', () => {
    expect(parseMaxVolume('[Parsed_volumedetect_0 @ 0x1] max_volume: -13.9 dB')).toBe(-13.9);
    expect(() => parseMaxVolume('max_volume: -inf dB')).toThrow(/no audible/);
    expect(parseDurationMs('size=1kB time=00:00:00.12 bitrate\nsize=2kB time=00:00:01.25 bitrate')).toBe(1250);
    expect(() => parseDurationMs('nothing')).toThrow(/duration/);
  });

  it('validates identifiers, packs, licences and levels', () => {
    expect(validateAudioDeclarations([sound('sfx.a'), sound('sfx.b', 'proto')], PACKS, 'dev')).toEqual([]);
    const problems = validateAudioDeclarations(
      [
        sound('sfx.a'),
        sound('sfx.a'),
        sound('Bad Id'),
        sound('sfx.b', 'proto'),
        sound('sfx.c', 'banned'),
        sound('sfx.d', 'nope'),
        sound('sfx.e', 'ok', { gainDb: 40 }),
      ],
      PACKS,
      'release',
    );
    expect(problems).toEqual([
      'sfx.a: declared more than once',
      'Bad Id: identifier must be lowercase dot-separated words',
      'sfx.b: source pack R-T2 is licensed for prototypes only: not allowed in release',
      'sfx.c: source pack R-T3 is excluded',
      'sfx.d: unknown source pack "nope"',
      'sfx.e: gainDb must be within ±24 dB',
    ]);
  });
});

/** Stereo 16-bit WAV with identical channels: silence, two 150 ms beeps 200 ms apart, long silence. */
function syntheticWav(): Buffer {
  const rate = 22050;
  const segments: [ms: number, amplitude: number][] = [
    [300, 0],
    [150, 0.1],
    [200, 0],
    [150, 0.1],
    [1500, 0],
  ];
  const samples: number[] = [];
  for (const [ms, amplitude] of segments) {
    const n = Math.round((ms / 1000) * rate);
    for (let i = 0; i < n; i++) samples.push(amplitude * Math.sin((2 * Math.PI * 440 * i) / rate));
  }
  const data = Buffer.alloc(samples.length * 4);
  samples.forEach((s, i) => {
    data.writeInt16LE(Math.round(s * 32767), i * 4);
    data.writeInt16LE(Math.round(s * 32767), i * 4 + 2);
  });
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const ffmpeg = resolveFfmpegPath();

describe.skipIf(!ffmpeg)('buildAudio with ffmpeg', () => {
  const root = join(tmpdir(), `cozy-audio-${randomUUID()}`);
  const assetsDir = join(root, 'assets');
  const wav = syntheticWav();
  mkdirSync(assetsDir, { recursive: true });
  writeFileSync(join(assetsDir, 'sfx.beep.wav'), wav);
  const hashes = new Map([['sfx.beep.wav', createHash('sha256').update(wav).digest('hex')]]);
  const build = (overrides: { mode?: 'dev' | 'release'; pack?: string; hashes?: Map<string, string> } = {}) =>
    buildAudio({
      assetsDir,
      auditedHashes: overrides.hashes ?? hashes,
      outDir: join(root, 'out'),
      cacheDir: join(root, 'cache'),
      mode: overrides.mode ?? 'dev',
      declarations: [sound('sfx.beep', overrides.pack ?? 'ok')],
      packs: PACKS,
      ffmpegPath: ffmpeg,
    });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('trims the edges, keeps the inner pause, goes mono and peaks under the ceiling', () => {
    const result = build();
    const entry = result.description.sounds['sfx.beep'];
    expect(entry?.durationMs).toBeGreaterThan(450); // 150 + 200 + 150 ms: the pause survived
    expect(entry?.durationMs).toBeLessThan(600);
    expect(result.outputBytes).toBeLessThan(result.sourceBytes / 10);
    const file = join(root, 'out', entry?.file ?? '');
    const report = spawnSync(ffmpeg ?? '', ['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], {
      encoding: 'utf8',
    }).stderr;
    expect(report).toMatch(/mono/);
    const peak = parseMaxVolume(report);
    expect(peak).toBeLessThanOrEqual(-1);
    expect(peak).toBeGreaterThan(-5);
  });

  it('is deterministic and served from the cache on the next build', () => {
    const first = readFileSync(join(root, 'out', build().description.sounds['sfx.beep']?.file ?? ''));
    const started = performance.now();
    const again = build();
    expect(performance.now() - started).toBeLessThan(1000);
    expect(readFileSync(join(root, 'out', again.description.sounds['sfx.beep']?.file ?? ''))).toEqual(first);
  });

  it('refuses a file that differs from the audit, and prototype-only audio in release', () => {
    expect(() => build({ hashes: new Map([['sfx.beep.wav', '0'.repeat(64)]]) })).toThrow(/differs from the audited/);
    expect(() => build({ mode: 'release', pack: 'proto' })).toThrow(/prototypes only/);
    // Allowed in release on the owner's decision, and every build says its licence is pending.
    expect(build({ mode: 'release', pack: 'owner' }).warnings.join()).toMatch(/owner's decision.*still pending/);
  });
});
