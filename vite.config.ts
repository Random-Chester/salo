import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { buildVersion } from './scripts/build-version.ts';

export default defineConfig({
  // The board shows this build, so a stale deployment is visible at a glance.
  define: { __SALO_VERSION__: JSON.stringify(buildVersion()) },
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://localhost:8787' },
  },
  build: { target: 'es2020' },
});
