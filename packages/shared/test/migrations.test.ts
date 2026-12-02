// The library of reference documents (data model §8): one stored document per past schema version,
// migrated and compared with the expected result at every change. Updating an expected file is a
// deliberate act, reviewed like a data migration.
import { describe, expect, it } from 'vitest';
import {
  ISLAND_SCHEMA_VERSION,
  IslandMigrationError,
  migrateIslandDocument,
  type PlacementRule,
  validateIslandDocument,
} from '../src/index.ts';
import v1 from './fixtures/island-v1.json' with { type: 'json' };
import v1Migrated from './fixtures/island-v1.migrated.json' with { type: 'json' };
import v2 from './fixtures/island-v2.json' with { type: 'json' };
import v2Migrated from './fixtures/island-v2.migrated.json' with { type: 'json' };
import v3 from './fixtures/island-v3.json' with { type: 'json' };
import v3Migrated from './fixtures/island-v3.migrated.json' with { type: 'json' };
import v4 from './fixtures/island-v4.json' with { type: 'json' };
import v4Migrated from './fixtures/island-v4.migrated.json' with { type: 'json' };

/** Every past schema version: its stored reference and the current document it must migrate to. */
const REFERENCES: Readonly<Record<number, { readonly stored: unknown; readonly migrated: unknown }>> = {
  1: { stored: v1, migrated: v1Migrated },
  2: { stored: v2, migrated: v2Migrated },
  3: { stored: v3, migrated: v3Migrated },
  4: { stored: v4, migrated: v4Migrated },
};

// Validation needs placement rules; the real ones live in @cozy/content (which depends on this package).
const catalog = (def: string): PlacementRule | undefined =>
  def.startsWith('decor.')
    ? { footprint: { width: 1, height: 1 }, blocking: false, on: 'water' }
    : def.startsWith('resource.')
      ? { footprint: { width: 1, height: 1 }, blocking: /tree|rock/.test(def), on: 'ground' }
      : undefined;

describe('island document migrations', () => {
  const versions = Object.keys(REFERENCES).map(Number);

  it('keeps a reference document for every past schema version', () => {
    expect(versions.sort()).toEqual(Array.from({ length: ISLAND_SCHEMA_VERSION - 1 }, (_, i) => i + 1));
  });

  for (const version of versions) {
    it(`migrates the version ${version} reference to the expected, valid current document`, () => {
      const reference = REFERENCES[version];
      const { document, from } = migrateIslandDocument(reference?.stored);
      expect(from).toBe(version);
      expect(document).toEqual(reference?.migrated);
      expect(document.schemaVersion).toBe(ISLAND_SCHEMA_VERSION);
      expect(validateIslandDocument(document, catalog)).toEqual([]);
    });
  }

  it('leaves a current document untouched', () => {
    const current = v1Migrated;
    expect(migrateIslandDocument(current)).toEqual({ document: current, from: ISLAND_SCHEMA_VERSION });
  });

  it('refuses a version it does not know rather than guessing', () => {
    const doc = v1 as Record<string, unknown>;
    for (const schemaVersion of [0, ISLAND_SCHEMA_VERSION + 1, '1', undefined, 1.5]) {
      expect(() => migrateIslandDocument({ ...doc, schemaVersion })).toThrow(IslandMigrationError);
    }
    expect(() => migrateIslandDocument(null)).toThrow(IslandMigrationError);
  });
});
