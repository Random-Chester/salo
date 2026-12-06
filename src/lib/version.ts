/**
 * The build this page came from, injected by the Vite configs. `npm run dev`, `npm test`
 * and `tsc` build no bundle, so they read "dev" — and so does CI, which is why the
 * committed Vercel function keeps matching a local build byte for byte.
 */
declare const __SALO_VERSION__: string | undefined;

const injected = typeof __SALO_VERSION__ === 'string' ? __SALO_VERSION__ : '';

/** A short commit on a Vercel deployment, "dev" anywhere else. */
export const VERSION = injected || 'dev';
