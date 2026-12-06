import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// A Vercel function with no board store. The handler must refuse rather than fall back
// to a file inside the deploy bundle that the next cold start would replace.
const DATA_FILE = path.resolve('data/db.no-store-test.json');
process.env.VERCEL = '1';
process.env.VERCEL_ENV = 'production';
process.env.SALO_DATA_FILE = DATA_FILE;
for (const name of [
  'KV_REST_API_URL',
  'KV_REST_API_TOKEN',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
]) {
  delete process.env[name];
}

const { handler } = await import('./app.ts');

let server: Server;
let base = '';

test.before(async () => {
  server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const suffix of ['', '.bak', '.bak2', '.corrupt']) fs.rmSync(`${DATA_FILE}${suffix}`, { force: true });
});

test('a deployment with no board store answers 500 and names what it needs', async () => {
  const res = await fetch(`${base}/api/state`);
  assert.equal(res.status, 500);
  assert.match(res.headers.get('content-type') ?? '', /application\/json/);
  const { error } = (await res.json()) as { error: string };
  assert.match(error, /no durable board storage/);
  assert.match(error, /KV_REST_API_URL and KV_REST_API_TOKEN/);
  assert.match(error, /build dev/, 'the error names the build that answered');
  assert.equal(fs.existsSync(DATA_FILE), false, 'it refused instead of writing a file it would lose');
});
