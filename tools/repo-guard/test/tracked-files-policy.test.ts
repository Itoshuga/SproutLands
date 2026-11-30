import { describe, expect, it } from 'vitest';
import { findViolations } from '../src/tracked-files-policy.ts';

describe('findViolations', () => {
  it('accepts code, documentation and data files', () => {
    expect(
      findViolations(['README.md', 'packages/shared/src/index.ts', 'docs/assets/generated/asset-manifest.json']),
    ).toEqual([]);
  });

  it('rejects anything under assets/, whatever its type', () => {
    expect(findViolations(['assets/Characters/notes.txt']).map((v) => v.path)).toEqual(['assets/Characters/notes.txt']);
  });

  it('rejects guarded formats anywhere else, case-insensitively', () => {
    const paths = ['apps/client/public/atlas.PNG', 'src/sfx/hit.ogg', 'fonts/pixel.woff2', 'art/source.aseprite'];
    expect(findViolations(paths).map((v) => v.path)).toEqual(paths);
  });

  it('allows guarded formats inside directories of owned assets only', () => {
    const violations = findViolations(['art/original/hat.png', 'artwork/hat.png'], ['art/original/']);
    expect(violations.map((v) => v.path)).toEqual(['artwork/hat.png']);
  });
});
