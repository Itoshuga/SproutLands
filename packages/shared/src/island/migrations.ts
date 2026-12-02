// Migrations of the island document (data model §8): pure functions vN → vN+1, applied in order when an
// island is loaded, so that a player never has to start over after an update. Each past version keeps a
// reference document in test/fixtures, replayed by the tests at every change.
import { type IslandDocument, ISLAND_SCHEMA_VERSION, type PlacedThing } from './document.ts';

/** Schema version 1 (lot 2.2): resources had no state, and there was no soil nor crop. */
interface IslandDocumentV1 extends Omit<IslandDocument, 'schemaVersion' | 'resources' | 'soil' | 'crops' | 'objects'> {
  readonly schemaVersion: 1;
  readonly resources: readonly PlacedThing[];
}

type Migration = (doc: Record<string, unknown>) => Record<string, unknown>;

/** MIGRATIONS[n] turns version n + 1 into version n + 2. */
const MIGRATIONS: readonly Migration[] = [
  // 1 → 2: resources gain a state (hits, regrowth); a version 1 resource is simply standing, untouched.
  (doc) => ({ ...(doc as unknown as IslandDocumentV1), schemaVersion: 2 }),
  // 2 → 3: tilled soil and crops arrive; an island of version 2 has neither yet.
  (doc) => ({ ...doc, schemaVersion: 3, soil: [], crops: [] }),
  // 3 → 4: placed objects arrive; the workbench is provided when the island wakes (objects.ts), since
  // where it fits depends on the content.
  (doc) => ({ ...doc, schemaVersion: 4, objects: [] }),
  // 4 → 5: things lie on the ground (lot 4.9); an island of version 4 has nothing lying there yet.
  (doc) => ({ ...doc, schemaVersion: 5, drops: [] }),
];

export class IslandMigrationError extends Error {
  override readonly name = 'IslandMigrationError';
}

/**
 * Brings a stored island document up to the current schema version. Returns the document and the version
 * it was stored in; throws on a version it does not know (newer than this code, or not a number).
 */
export function migrateIslandDocument(stored: unknown): { document: IslandDocument; from: number } {
  const doc = stored as Record<string, unknown> | null;
  const from = typeof doc?.['schemaVersion'] === 'number' ? doc['schemaVersion'] : NaN;
  if (!doc || !Number.isInteger(from) || from < 1 || from > ISLAND_SCHEMA_VERSION) {
    throw new IslandMigrationError(`unknown island schema version ${String(doc?.['schemaVersion'])}`);
  }
  let current = doc;
  for (let version = from; version < ISLAND_SCHEMA_VERSION; version++) {
    const step = MIGRATIONS[version - 1];
    if (!step) throw new IslandMigrationError(`no migration from schema version ${version}`);
    current = step(current);
  }
  return { document: current as unknown as IslandDocument, from };
}
