import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The game reads the atlas and sounds built by `pnpm assets:build` (licensed: never committed). In
// development, the API is proxied so that the session cookie belongs to the game's own origin.
export default defineConfig({
  publicDir: fileURLToPath(new URL('../../build/assets', import.meta.url)),
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:2567', xfwd: true },
      // The game server (Colyseus) under the same origin; the proxy strips the /game prefix.
      '/game': { target: 'http://127.0.0.1:2568', ws: true, rewrite: (path) => path.replace(/^\/game/, '') },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2023',
    // The licences of every library bundled for the players, served beside the game at /licenses.md: the
    // MIT licence asks that its notice go with copies of the software (decision D-19, question L7).
    license: { fileName: 'licenses.md' },
  },
});
