import { defineConfig } from 'vitest/config';

// Local settings such as DATABASE_URL (integration tests are skipped when it is absent, as in a fresh clone).
try {
  process.loadEnvFile('.env');
} catch {
  // no .env: database-backed tests skip themselves
}

export default defineConfig({
  test: {
    include: ['{apps,packages,tools,spikes}/*/{src,test}/**/*.test.ts'],
    // Tests must not depend on the licensed packs: they are absent from CI and from fresh clones.
    exclude: ['**/node_modules/**', 'assets/**'],
    // Drops the integration tests' database schemas once every file has finished.
    globalSetup: ['./vitest.global-setup.ts'],
  },
});
