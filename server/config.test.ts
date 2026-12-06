import test from 'node:test';
import assert from 'node:assert/strict';
import { bindAddress } from './config.ts';

test('the API listens on loopback unless asked otherwise', () => {
  assert.deepEqual(bindAddress({}), { host: '127.0.0.1', port: 8787 });
  assert.deepEqual(bindAddress({ PORT: '9000' }), { host: '127.0.0.1', port: 9000 });
});

test('LAN access is an explicit opt-in', () => {
  assert.deepEqual(bindAddress({ SALO_HOST: '0.0.0.0' }), { host: '0.0.0.0', port: 8787 });
  assert.deepEqual(bindAddress({ SALO_HOST: '192.168.1.6', PORT: '8788' }), { host: '192.168.1.6', port: 8788 });
});

test('a nonsense PORT falls back to 8787', () => {
  assert.equal(bindAddress({ PORT: 'abc' }).port, 8787);
  assert.equal(bindAddress({ PORT: '0' }).port, 8787);
  assert.equal(bindAddress({ PORT: '-1' }).port, 8787);
});
