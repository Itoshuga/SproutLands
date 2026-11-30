// Development tools must never reach players (CLAUDE.md §19): no player-facing application may depend on
// them, directly or as a dev dependency that a bundler could pull in.
export const DEV_ONLY_PACKAGES: readonly string[] = ['@cozy/devtools', '@cozy/perf'];

// Server code and its secrets must never reach the browser (CLAUDE.md §14): the client may not depend on
// the identity or persistence domains, nor on server-side libraries.
export const SERVER_ONLY_PACKAGES: readonly string[] = [
  '@cozy/auth',
  '@cozy/persistence',
  '@cozy/server',
  'better-auth',
  '@colyseus/core',
  '@colyseus/ws-transport',
  'kysely',
  'pg',
];

export interface Manifest {
  readonly path: string;
  readonly json: unknown;
}

const dependencyNames = (json: unknown): string[] => {
  if (typeof json !== 'object' || json === null) return [];
  const record = json as Record<string, unknown>;
  return ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].flatMap((field) => {
    const deps = record[field];
    return typeof deps === 'object' && deps !== null ? Object.keys(deps) : [];
  });
};

/** Application manifests (apps/*) that depend on a development-only package, or a client on server code. */
export function findForbiddenDependencies(manifests: readonly Manifest[]): { path: string; dependency: string }[] {
  return manifests
    .filter((m) => m.path.startsWith('apps/'))
    .flatMap((m) => {
      const forbidden = m.path.startsWith('apps/client/')
        ? [...DEV_ONLY_PACKAGES, ...SERVER_ONLY_PACKAGES]
        : DEV_ONLY_PACKAGES;
      return dependencyNames(m.json)
        .filter((d) => forbidden.includes(d))
        .map((dependency) => ({ path: m.path, dependency }));
    });
}
