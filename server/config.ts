/**
 * Where the API listens. The board is for the owner's own machine, so loopback is the
 * default and opening it to the network has to be asked for with SALO_HOST.
 */
export function bindAddress(env: NodeJS.ProcessEnv = process.env): { host: string; port: number } {
  const port = Number(env.PORT);
  return {
    host: env.SALO_HOST || '127.0.0.1',
    port: Number.isFinite(port) && port > 0 ? port : 8787,
  };
}
