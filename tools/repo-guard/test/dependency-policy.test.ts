import { describe, expect, it } from 'vitest';
import { findForbiddenDependencies } from '../src/dependency-policy.ts';

describe('findForbiddenDependencies', () => {
  it('rejects a player application depending on the development tools, in any dependency field', () => {
    const manifests = [
      {
        path: 'apps/client/package.json',
        json: { dependencies: { 'pixi.js': '^8', '@cozy/devtools': 'workspace:*' } },
      },
      { path: 'apps/server/package.json', json: { devDependencies: { '@cozy/devtools': 'workspace:*' } } },
    ];
    expect(findForbiddenDependencies(manifests)).toEqual([
      { path: 'apps/client/package.json', dependency: '@cozy/devtools' },
      { path: 'apps/server/package.json', dependency: '@cozy/devtools' },
    ]);
  });

  it('keeps server code out of the client, while the server may use it', () => {
    const manifests = [
      { path: 'apps/client/package.json', json: { dependencies: { kysely: '^0.28', '@cozy/auth': 'workspace:*' } } },
      { path: 'apps/server/package.json', json: { dependencies: { kysely: '^0.28', '@cozy/auth': 'workspace:*' } } },
    ];
    expect(findForbiddenDependencies(manifests)).toEqual([
      { path: 'apps/client/package.json', dependency: 'kysely' },
      { path: 'apps/client/package.json', dependency: '@cozy/auth' },
    ]);
  });

  it('lets tools and packages depend on them, and ignores malformed manifests', () => {
    const manifests = [
      { path: 'tools/other/package.json', json: { dependencies: { '@cozy/devtools': 'workspace:*' } } },
      { path: 'apps/client/package.json', json: { dependencies: { '@cozy/content': 'workspace:*' } } },
      { path: 'apps/broken/package.json', json: null },
    ];
    expect(findForbiddenDependencies(manifests)).toEqual([]);
  });
});
