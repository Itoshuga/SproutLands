// Command line entry point: `pnpm assets:build [-- --mode dev|release]`: texture atlas, then audio.
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAsepriteExporter, resolveAsepritePath } from './aseprite.ts';
import { buildAudio, resolveFfmpegPath } from './audio.ts';
import { AssetPipelineError, buildAtlas, readAuditedHashes } from './build.ts';
import { AUDIO_DECLARATIONS } from './manifest/audio.ts';
import { SOURCE_PACKS } from './manifest/sources.ts';
import { ASSET_DECLARATIONS } from './manifest/sprites.ts';
import type { BuildMode } from './manifest/types.ts';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

function parseMode(argv: readonly string[]): BuildMode {
  const index = argv.indexOf('--mode');
  if (index < 0) return 'dev';
  const value = argv[index + 1];
  if (value === 'dev' || value === 'release') return value;
  throw new Error(`--mode must be "dev" or "release", got "${value}"`);
}

try {
  const mode = parseMode(process.argv.slice(2));
  const started = performance.now();
  const result = buildAtlas({
    assetsDir: `${repoRoot}assets`,
    auditManifestPath: `${repoRoot}docs/assets/generated/asset-manifest.json`,
    outDir: `${repoRoot}build/assets`,
    mode,
    declarations: ASSET_DECLARATIONS,
    packs: SOURCE_PACKS,
    exportAseprite: createAsepriteExporter(resolveAsepritePath(), `${repoRoot}build/asset-cache`),
  });
  const d = result.description;
  console.log(`Atlas built in ${Math.round(performance.now() - started)} ms (mode: ${mode})`);
  console.log(
    `  ${Object.keys(d.frames).length} frames, ${result.uniqueImages} unique images, ${d.width}x${d.height} px`,
  );
  console.log(`  ${Object.keys(d.animations).length} animations, ${Object.keys(d.tilesets).length} tilesets`);
  console.log(`  ${relative(repoRoot, result.atlasPath)} + ${relative(repoRoot, result.descriptionPath)}`);
  for (const warning of result.warnings) console.warn(`  warning: ${warning}`);

  const audioStarted = performance.now();
  const audio = buildAudio({
    assetsDir: `${repoRoot}assets`,
    auditedHashes: readAuditedHashes(`${repoRoot}docs/assets/generated/asset-manifest.json`),
    outDir: `${repoRoot}build/assets`,
    cacheDir: `${repoRoot}build/asset-cache/audio`,
    mode,
    declarations: AUDIO_DECLARATIONS,
    packs: SOURCE_PACKS,
    ffmpegPath: resolveFfmpegPath(),
  });
  const kb = (bytes: number): string => `${Math.round(bytes / 1024)} KB`;
  console.log(`Audio built in ${Math.round(performance.now() - audioStarted)} ms`);
  console.log(
    `  ${Object.keys(audio.description.sounds).length} sounds, ${kb(audio.sourceBytes)} of WAV -> ${kb(audio.outputBytes)} of Opus`,
  );
  for (const warning of audio.warnings) console.warn(`  warning: ${warning}`);
} catch (error) {
  console.error(error instanceof AssetPipelineError || error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
