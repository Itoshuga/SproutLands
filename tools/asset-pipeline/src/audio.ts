// Audio processing (lot 1.4): every declared sound is verified like an image (provenance, licence,
// SHA-256 against the audit), then processed by ffmpeg: edge silence trimmed (never a pause inside the
// sound), mono, peak-normalized, encoded to Opus in Ogg with bit-exact output, through a cache.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AtlasProvenance } from './atlas-format.ts';
import type { BuildMode, SourcePack } from './manifest/types.ts';

export type SoundCategory = 'sfx' | 'ui' | 'ambient' | 'music';

export interface AudioDeclaration {
  readonly id: string;
  readonly pack: string;
  /** Path relative to assets/. */
  readonly file: string;
  /** Volume group the player controls separately (CLAUDE.md §16). */
  readonly category: SoundCategory;
  /** Relative level applied when mixing, in dB (normalization brings every sound to the same peak). */
  readonly gainDb?: number;
}

export interface AudioDescription {
  readonly format: 'cozy-audio';
  readonly version: 1;
  readonly mode: BuildMode;
  readonly sounds: Readonly<
    Record<
      string,
      {
        readonly file: string;
        readonly durationMs: number;
        readonly category: SoundCategory;
        readonly gainDb: number;
        readonly provenance: AtlasProvenance;
      }
    >
  >;
}

export const AUDIO_PROCESSING = {
  silenceThresholdDb: -50, // same threshold as the asset audit
  peakTargetDb: -3,
  /** Lossy decoding overshoots the encoded peak: the decoded sound must stay at or below this. */
  decodedCeilingDb: -1,
  sampleRate: 48_000, // Opus works at 48 kHz
  bitrate: '64k',
} as const;

const ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/;

/** Trims silence at both ends only: reversing lets the start trim also cut the end. */
const TRIM = (() => {
  const start = `silenceremove=start_periods=1:start_threshold=${AUDIO_PROCESSING.silenceThresholdDb}dB`;
  return `${start},areverse,${start},areverse,aformat=channel_layouts=mono`;
})();

/**
 * Step 1: edges trimmed and mono, written as 32-bit float. Measuring and encoding this same file matters:
 * ffmpeg negotiates the stereo-to-mono conversion per filter chain, and two chains gave a 3 dB gap.
 */
export function trimArgs(input: string, output: string): string[] {
  return ['-hide_banner', '-nostdin', '-y', '-i', input, '-af', TRIM, '-c:a', 'pcm_f32le', output];
}

/** Peak measurement of a file (the trimmed intermediate, or a decoded result). */
export function analysisArgs(input: string): string[] {
  return ['-hide_banner', '-nostdin', '-i', input, '-af', 'volumedetect', '-f', 'null', '-'];
}

export function encodeArgs(input: string, output: string, gainDb: number): string[] {
  return [
    ...['-hide_banner', '-nostdin', '-y', '-i', input],
    ...['-af', `volume=${gainDb.toFixed(2)}dB`],
    ...['-ar', String(AUDIO_PROCESSING.sampleRate), '-c:a', 'libopus', '-b:a', AUDIO_PROCESSING.bitrate],
    // Deterministic bytes: no encoder version, date or source metadata in the file.
    ...['-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', output],
  ];
}

/** Peak level reported by the volumedetect filter, in dBFS. */
export function parseMaxVolume(stderr: string): number {
  const match = /max_volume:\s*(-?[\d.]+|-inf) dB/.exec(stderr);
  if (!match?.[1] || match[1] === '-inf') throw new Error('ffmpeg found no audible signal');
  return Number(match[1]);
}

/** Duration of the processed stream, from the last progress line of ffmpeg. */
export function parseDurationMs(stderr: string): number {
  const times = [...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  const last = times.at(-1);
  if (!last) throw new Error('ffmpeg reported no duration');
  return Math.round((Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3])) * 1000);
}

export function validateAudioDeclarations(
  declarations: readonly AudioDeclaration[],
  packs: Readonly<Record<string, SourcePack>>,
  mode: BuildMode,
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const decl of declarations) {
    if (!ID_PATTERN.test(decl.id)) problems.push(`${decl.id}: identifier must be lowercase dot-separated words`);
    if (seen.has(decl.id)) problems.push(`${decl.id}: declared more than once`);
    seen.add(decl.id);
    const pack = packs[decl.pack];
    if (!pack) problems.push(`${decl.id}: unknown source pack "${decl.pack}"`);
    else if (pack.licence === 'excluded') problems.push(`${decl.id}: source pack ${pack.register} is excluded`);
    else if (pack.licence === 'prototype-only' && mode === 'release')
      problems.push(`${decl.id}: source pack ${pack.register} is licensed for prototypes only: not allowed in release`);
    if (decl.gainDb !== undefined && !(Math.abs(decl.gainDb) <= 24))
      problems.push(`${decl.id}: gainDb must be within ±24 dB`);
  }
  return problems;
}

const KNOWN_LOCATIONS = [
  'C:\\ffmpeg\\bin\\ffmpeg.exe',
  '/usr/bin/ffmpeg',
  '/opt/homebrew/bin/ffmpeg',
  '/usr/local/bin/ffmpeg',
];

/** FFMPEG_PATH first, then `ffmpeg` on the PATH, then the default install locations. */
export function resolveFfmpegPath(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env['FFMPEG_PATH'];
  if (configured) return existsSync(configured) ? configured : null;
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return 'ffmpeg';
  } catch {
    return KNOWN_LOCATIONS.find((path) => existsSync(path)) ?? null;
  }
}

/** Runs ffmpeg and returns its report, which it writes on stderr; throws with the report's end on failure. */
function runFfmpeg(ffmpeg: string, args: string[]): string {
  const result = spawnSync(ffmpeg, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'ignore', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const report = result.stderr.trim().split('\n').slice(-3).join(' ');
    throw new Error(`ffmpeg failed: ${report}`);
  }
  return result.stderr;
}

export interface AudioBuildOptions {
  readonly assetsDir: string;
  readonly auditedHashes: ReadonlyMap<string, string>;
  readonly outDir: string;
  readonly cacheDir: string;
  readonly mode: BuildMode;
  readonly declarations: readonly AudioDeclaration[];
  readonly packs: Readonly<Record<string, SourcePack>>;
  readonly ffmpegPath: string | null;
}

export interface AudioBuildResult {
  readonly description: AudioDescription;
  readonly sourceBytes: number;
  readonly outputBytes: number;
  readonly warnings: readonly string[];
}

export function buildAudio(options: AudioBuildOptions): AudioBuildResult {
  const { assetsDir, auditedHashes, outDir, cacheDir, mode, declarations, packs, ffmpegPath } = options;
  const problems = validateAudioDeclarations(declarations, packs, mode);
  if (declarations.length > 0 && !ffmpegPath)
    problems.push('ffmpeg was not found: set FFMPEG_PATH (for instance in the repository .env file)');
  if (problems.length > 0)
    throw new Error(`Audio manifest has ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`);
  const ffmpeg = ffmpegPath ?? 'ffmpeg';
  const version =
    declarations.length > 0 ? execFileSync(ffmpeg, ['-version'], { encoding: 'utf8' }).split('\n')[0] : '';

  mkdirSync(join(outDir, 'audio'), { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  const sounds: [string, AudioDescription['sounds'][string]][] = [];
  const written = new Set<string>();
  let sourceBytes = 0;
  let outputBytes = 0;
  for (const decl of [...declarations].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const absolute = join(assetsDir, decl.file);
    if (!existsSync(absolute)) throw new Error(`${decl.id}: assets/${decl.file} is missing`);
    const bytes = readFileSync(absolute);
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (auditedHashes.get(decl.file) !== hash)
      throw new Error(`${decl.id}: assets/${decl.file} differs from the audited version: re-run the asset audit`);
    sourceBytes += bytes.length;

    const key = createHash('sha256')
      .update(hash)
      .update(JSON.stringify(AUDIO_PROCESSING))
      .update(version ?? '')
      .digest('hex')
      .slice(0, 32);
    const cachedOgg = join(cacheDir, `${key}.ogg`);
    const cachedMeta = join(cacheDir, `${key}.json`);
    if (!existsSync(cachedOgg) || !existsSync(cachedMeta)) {
      const trimmed = join(cacheDir, `${key}.trimmed.wav`);
      const partial = join(cacheDir, `${key}.partial.ogg`);
      runFfmpeg(ffmpeg, trimArgs(absolute, trimmed));
      const peak = parseMaxVolume(runFfmpeg(ffmpeg, analysisArgs(trimmed)));
      let gain = AUDIO_PROCESSING.peakTargetDb - peak;
      let encoded = runFfmpeg(ffmpeg, encodeArgs(trimmed, partial, gain));
      // Lossy decoding overshoots, unpredictably on very short transients: lower the gain until the
      // decoded peak stays under the ceiling, and refuse the sound rather than ship clipping.
      let decodedPeak = parseMaxVolume(runFfmpeg(ffmpeg, analysisArgs(partial)));
      for (let attempt = 0; decodedPeak > AUDIO_PROCESSING.decodedCeilingDb && attempt < 4; attempt++) {
        gain -= decodedPeak - AUDIO_PROCESSING.decodedCeilingDb + 0.5;
        encoded = runFfmpeg(ffmpeg, encodeArgs(trimmed, partial, gain));
        decodedPeak = parseMaxVolume(runFfmpeg(ffmpeg, analysisArgs(partial)));
      }
      rmSync(trimmed);
      if (decodedPeak > AUDIO_PROCESSING.decodedCeilingDb) {
        rmSync(partial);
        throw new Error(`${decl.id}: decoded peak ${decodedPeak} dBFS stays above the ceiling after 5 encodes`);
      }
      writeFileSync(
        cachedMeta,
        JSON.stringify({ durationMs: parseDurationMs(encoded), sourcePeakDb: peak, decodedPeakDb: decodedPeak }),
      );
      renameSync(partial, cachedOgg); // atomic: an interrupted encode never poisons the cache
    }
    const ogg = readFileSync(cachedOgg);
    const meta = JSON.parse(readFileSync(cachedMeta, 'utf8')) as { durationMs: number };
    const name = `audio/${decl.id}-${createHash('sha256').update(ogg).digest('hex').slice(0, 12)}.ogg`;
    writeFileSync(join(outDir, name), ogg);
    written.add(name.slice('audio/'.length));
    outputBytes += ogg.length;
    const pack = packs[decl.pack];
    sounds.push([
      decl.id,
      {
        file: name,
        durationMs: meta.durationMs,
        category: decl.category,
        gainDb: decl.gainDb ?? 0,
        provenance: { pack: decl.pack, register: pack?.register ?? '?', file: decl.file, sha256: hash },
      },
    ]);
  }
  for (const file of readdirSync(join(outDir, 'audio'))) {
    if (file.endsWith('.ogg') && !written.has(file)) rmSync(join(outDir, 'audio', file));
  }
  const description: AudioDescription = { format: 'cozy-audio', version: 1, mode, sounds: Object.fromEntries(sounds) };
  writeFileSync(join(outDir, 'audio.json'), `${JSON.stringify(description, null, 2)}\n`);
  const warnings = [...new Set(declarations.map((d) => d.pack))].flatMap((id) => {
    const pack = packs[id];
    if (pack?.licence === 'prototype-only')
      return [`audio from pack "${id}" is licensed for prototypes only: it must not be published`];
    if (pack?.licence === 'owner-approved')
      return [
        `audio from pack "${id}" (${pack.register}) is used on the owner's decision: its written licence is still pending`,
      ];
    return [];
  });
  return { description, sourceBytes, outputBytes, warnings };
}
