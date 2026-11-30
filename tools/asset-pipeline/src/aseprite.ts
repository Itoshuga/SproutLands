// Exports one layer and frame of an Aseprite source through the Aseprite command line (batch mode),
// with a content-addressed cache so unchanged sources are never exported twice.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { readPngImage, type RgbaImage } from '@cozy/image-io';

export type AsepriteExporter = (absoluteFile: string, layer: string, frame: number) => RgbaImage;

const KNOWN_LOCATIONS = [
  'C:\\Program Files\\Aseprite\\Aseprite.exe',
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Aseprite\\Aseprite.exe',
  '/Applications/Aseprite.app/Contents/MacOS/aseprite',
  '/usr/bin/aseprite',
];

/** ASEPRITE_PATH first, then `aseprite` on the PATH, then the default install locations. */
export function resolveAsepritePath(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env['ASEPRITE_PATH'];
  if (configured) return existsSync(configured) ? configured : null;
  try {
    execFileSync('aseprite', ['--version'], { stdio: 'ignore' });
    return 'aseprite';
  } catch {
    return KNOWN_LOCATIONS.find((path) => existsSync(path)) ?? null;
  }
}

export function createAsepriteExporter(asepritePath: string | null, cacheDir: string): AsepriteExporter {
  return (absoluteFile, layer, frame) => {
    if (!asepritePath) {
      throw new Error(
        'Aseprite was not found: set ASEPRITE_PATH (for instance in the repository .env file) to the Aseprite executable',
      );
    }
    const key = createHash('sha256')
      .update(readFileSync(absoluteFile))
      .update(`\0${layer}\0${frame}`)
      .digest('hex')
      .slice(0, 32);
    const cached = join(cacheDir, `${key}.png`);
    if (!existsSync(cached)) {
      mkdirSync(cacheDir, { recursive: true });
      const partial = join(cacheDir, `${key}.partial.png`);
      execFileSync(
        asepritePath,
        ['-b', '--layer', layer, '--frame-range', `${frame},${frame}`, absoluteFile, '--save-as', partial],
        { stdio: ['ignore', 'ignore', 'pipe'] },
      );
      renameSync(partial, cached); // atomic: an interrupted export never poisons the cache
    }
    return readPngImage(readFileSync(cached));
  };
}
