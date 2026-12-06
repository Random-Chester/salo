import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const DATA_FILE = path.resolve('data/db.board-store-test.json');

// A stand-in for an Upstash-compatible REST endpoint: GET /get/:key, POST /set/:key.
const values = new Map<string, string>();
const kv: Server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://storage.invalid');
  if (req.headers.authorization !== 'Bearer test-token') {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'bad token' }));
    return;
  }
  const [, command, key] = url.pathname.split('/');
  const name = decodeURIComponent(key ?? '');
  if (command === 'get') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ result: values.get(name) ?? null }));
    return;
  }
  if (command === 'set') {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      values.set(name, body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ result: 'OK' }));
    });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'no such command' }));
});

let base = '';

test.before(async () => {
  await new Promise<void>((resolve) => kv.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(kv.address() as AddressInfo).port}`;
});

test.after(async () => {
  await new Promise<void>((resolve) => kv.close(() => resolve()));
  for (const suffix of ['', '.bak', '.bak2', '.corrupt']) fs.rmSync(`${DATA_FILE}${suffix}`, { force: true });
});

const { fileStorage, kvStorage } = await import('./board-storage.ts');

test('the file store steps the previous board back and restores it after a torn save', async () => {
  const store = fileStorage(DATA_FILE);
  await store.save('{"board": "one"}');
  await store.save('{"board": "two"}');
  await store.save('{"board": "three"}');

  assert.equal(await store.readMain(), '{"board": "three"}');
  assert.equal(await store.readBackup(1), '{"board": "two"}');
  assert.equal(await store.readBackup(2), '{"board": "one"}');

  // A write cut short leaves an unparseable board; the generation stays.
  fs.writeFileSync(DATA_FILE, '{"board":');
  await store.setAside();
  await store.restore((await store.readBackup(1))!);

  assert.equal(await store.readMain(), '{"board": "two"}');
  assert.equal(fs.readFileSync(`${DATA_FILE}.corrupt`, 'utf8'), '{"board":');
  assert.equal(await store.readBackup(1), '{"board": "two"}', 'the restored generation is untouched');
});

test('the kv store keeps the same three generations, one key each', async () => {
  const store = kvStorage(base, 'test-token');
  await store.save('{"board": "one"}');
  await store.save('{"board": "two"}');
  await store.save('{"board": "three"}');

  assert.equal(await store.readMain(), '{"board": "three"}');
  assert.equal(await store.readBackup(1), '{"board": "two"}');
  assert.equal(await store.readBackup(2), '{"board": "one"}');
  assert.equal(values.get('salo:board'), '{"board": "three"}', 'the board is one key');
});

test('the kv store sets a torn board aside and restores the previous one', async () => {
  const store = kvStorage(base, 'test-token');
  values.set('salo:board', '{"board":');
  await store.setAside();
  await store.restore((await store.readBackup(1))!);

  assert.equal(await store.readMain(), '{"board": "two"}');
  assert.equal(values.get('salo:board.corrupt'), '{"board":');
});

test('a store that refuses the token fails the save instead of pretending it was written', async () => {
  const store = kvStorage(base, 'not-the-token');
  await assert.rejects(() => store.save('{"board": "four"}'));
  assert.equal(values.get('salo:board'), '{"board": "two"}', 'the board was not changed');
});
