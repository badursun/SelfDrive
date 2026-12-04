import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const daemon = `http://127.0.0.1:${process.env.SELFDRIVE_PORT ?? 1881}`;

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5317,
    strictPort: true,
    // the in-app help reads ../docs/help (one source for GitHub and the app)
    fs: { allow: ['..'] },
    proxy: {
      // Keep the browser's Host header: the daemon's same-origin check compares it with Origin.
      '/api': { target: daemon, changeOrigin: false },
      '/ws': { target: daemon.replace('http', 'ws'), ws: true, changeOrigin: false },
      // another machine's screen, relayed by the daemon (api and live socket)
      '^/m/[^/]+/(api|ws)': { target: daemon, ws: true, changeOrigin: false },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
