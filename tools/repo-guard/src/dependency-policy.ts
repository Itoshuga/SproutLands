// Development tools must never reach players (CLAUDE.md §19): no player-facing application may depend on
// them, directly or as a dev dependency that a bundler could pull in.
export const DEV_ONLY_PACKAGES: readonly string[] = ['@cozy/devtools', '@cozy/perf'];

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

/** Application manifests (apps/*) that depend on a development-only package. */
export function findForbiddenDependencies(manifests: readonly Manifest[]): { path: string; dependency: string }[] {
  return manifests
    .filter((m) => m.path.startsWith('apps/'))
    .flatMap((m) =>
      dependencyNames(m.json)
        .filter((d) => DEV_ONLY_PACKAGES.includes(d))
        .map((dependency) => ({ path: m.path, dependency })),
    );
}
