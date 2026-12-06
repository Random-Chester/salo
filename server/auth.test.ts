import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest, type Server } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { AuthStatus, State } from '../src/lib/types.ts';
import {
  SESSION_COOKIE,
  clearSessionCookie,
  hashPassword,
  issueSession,
  readCookies,
  sessionCookie,
  sessionValid,
  verifyPassword,
} from './auth.ts';

test('a stored password verifies only against itself', () => {
  const owner = hashPassword('carinderia-2026');
  assert.notEqual(owner.hash, 'carinderia-2026', 'the hash is not the password');
  assert.equal(verifyPassword(owner, 'carinderia-2026'), true);
  assert.equal(verifyPassword(owner, 'carinderia-2025'), false);
  assert.equal(verifyPassword(owner, ''), false);
  assert.equal(verifyPassword(undefined, 'carinderia-2026'), false);
  assert.equal(verifyPassword({ salt: owner.salt, hash: '' }, 'carinderia-2026'), false);
});

test('two passwords with the same text get different salts', () => {
  assert.notEqual(hashPassword('same-password').hash, hashPassword('same-password').hash);
});

test('a session is valid until it expires, and a changed expiry is refused', () => {
  const secret = 'session-secret';
  const now = Date.now();
  const session = issueSession(secret, now);
  assert.equal(sessionValid(secret, session, now), true);
  assert.equal(sessionValid(secret, session, now + 31 * 24 * 60 * 60 * 1000), false);
  assert.equal(sessionValid('another-secret', session, now), false);
  assert.equal(sessionValid(secret, undefined), false);
  assert.equal(sessionValid(undefined, session), false);

  const [expiry, signature] = session.split('.');
  const moved = `${Number(expiry) + 60_000}.${signature}`;
  assert.equal(sessionValid(secret, moved, now), false, 'a longer expiry breaks the signature');
  assert.equal(sessionValid(secret, `nonsense.${signature}`), false);
  assert.equal(sessionValid(secret, `${expiry}.`), false);
});

test('cookies are read from one header, and the session cookie is HttpOnly', () => {
  const parsed = readCookies('a=1; salo_owner=x.y; b=2');
  assert.equal(parsed.a, '1');
  assert.equal(parsed[SESSION_COOKIE], 'x.y');
  assert.equal(parsed.b, '2');
  assert.deepEqual(readCookies(undefined), {});

  assert.match(sessionCookie('v', true), /HttpOnly/);
  assert.match(sessionCookie('v', true), /SameSite=Strict/);
  assert.match(sessionCookie('v', true), /Secure/);
  assert.ok(!/Secure/.test(sessionCookie('v', false)), 'loopback http must still be able to store it');
  assert.match(clearSessionCookie(false), /Max-Age=0/);
});

// An owner password from the environment keeps the board shut from the very first request.
const DATA_FILE = path.resolve('data/db.auth-test.json');
fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
fs.writeFileSync(
  DATA_FILE,
  JSON.stringify({
    businesses: [
      {
        business: {
          id: 'auth-business',
          name: 'Test Carinderia',
          type: 'food',
          headcount: 7,
          region: 'R6',
          minWageCentavos: null,
          cutoffDays: 15,
          restDay: 0,
          honorExemptPremiums: false,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        secret: 'test-secret',
        staff: [],
        holidays: [],
        shifts: [],
        offers: [],
      },
    ],
    activeBusinessId: 'auth-business',
    rulesVersion: 'test',
  })
);
process.env.SALO_DATA_FILE = DATA_FILE;
process.env.SALO_OWNER_PASSWORD = 'owner-password-1';
delete process.env.SALO_PUBLIC_URL;

const { handler } = await import('./app.ts');

let server: Server;
let base = '';

test.before(async () => {
  server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const suffix of ['', '.bak', '.bak2']) fs.rmSync(`${DATA_FILE}${suffix}`, { force: true });
});

interface Reply {
  status: number;
  body: string;
  cookie: string | undefined;
}

/** Raw http so the test can send Origin and a Cookie header of its own. */
function call(method: string, urlPath: string, body?: unknown, cookie?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const url = new URL(base + urlPath);
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string | number> = { Origin: base };
    if (payload !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    if (cookie) headers.Cookie = cookie;
    const req = httpRequest(
      { hostname: url.hostname, port: Number(url.port), path: url.pathname, method, headers },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: text,
            cookie: Array.isArray(res.headers['set-cookie']) ? res.headers['set-cookie'][0] : res.headers['set-cookie'],
          })
        );
      }
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** The value a browser would send back, without the cookie attributes. */
function cookieValue(setCookie: string | undefined): string {
  assert.ok(setCookie, 'a session cookie was set');
  return setCookie.split(';')[0];
}

test('the board answers 401 until the owner signs in', async () => {
  const board = await call('GET', '/api/state');
  assert.equal(board.status, 401);
  assert.match(board.body, /Sign in/);

  const exportCsv = await call('GET', '/api/export.csv');
  assert.equal(exportCsv.status, 401);

  const write = await call('POST', '/api/holidays', { date: '2099-05-01', name: 'Test', kind: 'special' });
  assert.equal(write.status, 401);
});

test('staff link routes stay open to anyone holding the link', async () => {
  const staff = await call('GET', '/api/s/not-a-real-token');
  assert.notEqual(staff.status, 401, 'an answer link must not ask for the owner password');
  const group = await call('POST', '/api/g/not-a-real-token/respond', { staffId: 'x', response: 'yes' });
  assert.notEqual(group.status, 401);
});

test('the auth status says a password is set and nobody is signed in', async () => {
  const res = await call('GET', '/api/auth');
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body) as AuthStatus, { configured: true, signedIn: false });
});

test('a wrong password is refused and hands out no session', async () => {
  const res = await call('POST', '/api/auth/login', { password: 'not-the-password' });
  assert.equal(res.status, 401);
  assert.equal(res.cookie, undefined);
  assert.equal((await call('GET', '/api/state')).status, 401);
});

test('the right password signs in, and the session opens the board', async () => {
  const res = await call('POST', '/api/auth/login', { password: 'owner-password-1' });
  assert.equal(res.status, 200);
  const cookie = cookieValue(res.cookie);
  assert.match(res.cookie!, /HttpOnly/);
  assert.equal((JSON.parse(res.body) as { state: State }).state.business?.name, 'Test Carinderia');

  const board = await call('GET', '/api/state', undefined, cookie);
  assert.equal(board.status, 200);

  const status = await call('GET', '/api/auth', undefined, cookie);
  assert.deepEqual(JSON.parse(status.body) as AuthStatus, { configured: true, signedIn: true });

  const write = await call('POST', '/api/holidays', { date: '2099-06-01', name: 'Test', kind: 'special' }, cookie);
  assert.equal(write.status, 200);
});

test('a tampered session cookie is refused', async () => {
  const res = await call('POST', '/api/auth/login', { password: 'owner-password-1' });
  const [value] = cookieValue(res.cookie).split('=');
  const forged = `${value}=${Number(Date.now() + 99_999_999)}.${'0'.repeat(64)}`;
  assert.equal((await call('GET', '/api/state', undefined, forged)).status, 401);
});

test('a first-run setup is refused once a password exists', async () => {
  const res = await call('POST', '/api/auth/setup', { password: 'another-password' });
  assert.equal(res.status, 409);
  assert.equal((await call('POST', '/api/auth/login', { password: 'another-password' })).status, 401);
});

test('changing the password needs the session and the current password', async () => {
  const signIn = await call('POST', '/api/auth/login', { password: 'owner-password-1' });
  const cookie = cookieValue(signIn.cookie);

  const wrong = await call('POST', '/api/auth/password', { current: 'nope', password: 'brand-new-pass' }, cookie);
  assert.equal(wrong.status, 401);

  const changed = await call('POST', '/api/auth/password', { current: 'owner-password-1', password: 'brand-new-pass' }, cookie);
  assert.equal(changed.status, 200);

  assert.equal((await call('POST', '/api/auth/login', { password: 'owner-password-1' })).status, 401);
  const fresh = await call('POST', '/api/auth/login', { password: 'brand-new-pass' });
  assert.equal(fresh.status, 200);

  // The old cookie was signed with the previous key, so it is dead too.
  assert.equal((await call('GET', '/api/state', undefined, cookie)).status, 401);
  assert.equal((await call('GET', '/api/state', undefined, cookieValue(fresh.cookie))).status, 200);
});

test('signing out clears the cookie', async () => {
  const res = await call('POST', '/api/auth/logout', {});
  assert.equal(res.status, 200);
  assert.match(res.cookie!, /Max-Age=0/);
});
