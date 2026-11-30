import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages,tools}/*/{src,test}/**/*.test.ts'],
    // Tests must not depend on the licensed packs: they are absent from CI and from fresh clones.
    exclude: ['**/node_modules/**', 'assets/**'],
  },
});
