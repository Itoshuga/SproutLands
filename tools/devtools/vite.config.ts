import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Development tools are served on the loopback interface only and are never built for players.
export default defineConfig({
  publicDir: fileURLToPath(new URL('../../build/assets', import.meta.url)),
  server: { host: '127.0.0.1', port: 5190, strictPort: true },
});
