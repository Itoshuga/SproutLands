import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The atlas is built locally by `pnpm assets:build` into the ignored build/ folder: it is served
// as static files and never copied into the repository.
export default defineConfig({
  publicDir: fileURLToPath(new URL('../../build/assets', import.meta.url)),
  server: { port: 5179 },
  resolve: { alias: { '@licensed-assets': fileURLToPath(new URL('../../assets', import.meta.url)) } },
  build: {
    rollupOptions: {
      input: {
        phaser: fileURLToPath(new URL('phaser.html', import.meta.url)),
        pixi: fileURLToPath(new URL('pixi.html', import.meta.url)),
      },
    },
  },
});
