import { defineConfig } from 'vite';

/**
 * Vercel looks for functions in `api/`, but a file generated during its own deploy build is
 * not picked up, so the function is committed instead. This build keeps that file current:
 * one plain ESM bundle of `server/vercel.ts` that imports nothing local, so Vercel never has
 * to resolve one of Salo's `.ts` imports itself.
 */
export default defineConfig({
  // api/ holds the one function: copying public/ here would add icon and manifest files.
  publicDir: false,
  build: {
    ssr: 'server/vercel.ts',
    outDir: 'api',
    emptyOutDir: true,
    target: 'node20',
    rollupOptions: { output: { entryFileNames: 'index.mjs' } },
  },
});
