// Policy for files tracked by Git in a PUBLIC repository (ADR 0002).
// The Sprout Lands licences forbid redistributing the assets, even modified: no image, audio,
// font or source-art file may be committed unless it lives in a directory explicitly reserved
// for assets the project owns. That directory list is empty until original art exists.

/** Extensions of binary or source-art formats that could carry licensed content. */
export const GUARDED_EXTENSIONS: ReadonlySet<string> = new Set([
  'png',
  'gif',
  'jpg',
  'jpeg',
  'webp',
  'avif',
  'bmp',
  'aseprite',
  'ase',
  'psd',
  'kra',
  'wav',
  'ogg',
  'opus',
  'mp3',
  'flac',
  'ttf',
  'otf',
  'woff',
  'woff2',
  'zip',
  '7z',
  'rar',
]);

/**
 * Directories (POSIX, trailing slash) whose guarded files are allowed because the project owns
 * their rights. Adding one requires a provenance entry in docs/legal/third-party-register.md.
 */
export const OWNED_ASSET_DIRECTORIES: readonly string[] = [];

export interface Violation {
  path: string;
  reason: string;
}

/** Returns the tracked paths that break the policy. Pure function: tested without Git. */
export function findViolations(
  trackedPaths: readonly string[],
  ownedDirectories: readonly string[] = OWNED_ASSET_DIRECTORIES,
): Violation[] {
  const violations: Violation[] = [];
  for (const path of trackedPaths) {
    if (path === 'assets' || path.startsWith('assets/')) {
      violations.push({ path, reason: 'licensed raw packs must never be committed (assets/ is reserved for them)' });
      continue;
    }
    const dot = path.lastIndexOf('.');
    const extension = dot >= 0 ? path.slice(dot + 1).toLowerCase() : '';
    if (!GUARDED_EXTENSIONS.has(extension)) continue;
    if (ownedDirectories.some((dir) => path.startsWith(dir))) continue;
    violations.push({ path, reason: `.${extension} files are only allowed in directories of owned assets` });
  }
  return violations;
}
