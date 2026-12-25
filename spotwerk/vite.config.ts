import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [react(), {
    name: 'spotwerk-api',
    async configureServer(server) {
      const { handleApi } = await import('./server/api.mjs');
      server.middlewares.use((req, res, next) => { handleApi(req, res).then((done: boolean) => { if (!done) next(); }, next); });
    },
  }],
  optimizeDeps: { include: ['react', 'react-dom/client', 'immer', 'mediabunny'] },
  server: { host: '127.0.0.1', port: 4400 },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
