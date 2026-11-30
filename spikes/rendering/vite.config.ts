import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The atlas is built locally by `pnpm assets:build` into the ignored build/ folder: it is served
// as static files and never copied into the repository.
export default defineConfig({
  publicDir: fileURLToPath(new URL('../../build/assets', import.meta.url)),
  // 127.0.0.1 rather than localhost: browsers then send none of the cookies other local tools leave on
  // "localhost", which can exceed Node's header limit (HTTP 431).
  server: { host: '127.0.0.1', port: 5179, strictPort: true },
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
