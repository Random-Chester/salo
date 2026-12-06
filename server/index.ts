import { createServer } from 'node:http';
import { handler } from './app.ts';
import { bindAddress } from './config.ts';

const { host, port } = bindAddress();
// node:http ignores the handler's promise; awaiting it here would only hide request errors.
const server = createServer((req, res) => {
  void handler(req, res);
});

server.listen(port, host, () => {
  console.log(`[salo] api on http://${host}:${port}`);
  console.log('[salo] sharing: links only, nothing is sent by the server');
  // Every staff and group link is built from this, so a deploy without it hands out
  // localhost links that nobody's phone can open.
  if (!process.env.SALO_PUBLIC_URL) {
    console.warn('[salo] SALO_PUBLIC_URL is not set — share links will point at localhost.');
  }
});
