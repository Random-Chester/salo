import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest, type Server } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { State } from '../src/lib/types.ts';

// A known board in a throwaway file, written before the handler module reads it.
const DATA_FILE = path.resolve('data/db.http-test.json');
const BUSINESS_ID = 'test-business';
fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
fs.writeFileSync(
  DATA_FILE,
  JSON.stringify({
    businesses: [
      {
        business: {
          id: BUSINESS_ID,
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
    activeBusinessId: BUSINESS_ID,
    rulesVersion: 'test',
  })
);
process.env.SALO_DATA_FILE = DATA_FILE;
delete process.env.SALO_PUBLIC_URL;
// A Vercel deployment names its own origin, so the handler must answer it with no
// SALO_PUBLIC_URL set and build staff links from it.
process.env.VERCEL_PROJECT_PRODUCTION_URL = 'salo-check.vercel.app';

const { handler, TOKEN_WRITES_PER_MINUTE } = await import('./app.ts');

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
  fs.rmSync(DATA_FILE, { force: true });
  fs.rmSync(`${DATA_FILE}.bak`, { force: true });
  fs.rmSync(`${DATA_FILE}.bak2`, { force: true });
});

interface Reply {
  status: number;
  body: string;
  headers: Record<string, string | string[] | undefined>;
}

interface CallOptions {
  headers?: Record<string, string | number>;
  /** A Buffer lets a test send bytes that are not valid UTF-8. */
  body?: string | Buffer;
  /** Send the body chunked instead of with a length. Node drops DELETE bodies otherwise. */
  chunked?: boolean;
  /** Source address, to act as a second client on the machine. */
  from?: string;
}

/** Raw http, because fetch refuses to set Origin and Sec-Fetch-Site. */
function call(method: string, urlPath: string, opts: CallOptions = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const url = new URL(base + urlPath);
    const headers: Record<string, string | number> = { ...opts.headers };
    if (opts.body !== undefined) {
      if (opts.chunked) headers['Transfer-Encoding'] = 'chunked';
      else if (headers['Content-Length'] === undefined) headers['Content-Length'] = Buffer.byteLength(opts.body);
    }
    const req = httpRequest(
      { hostname: url.hostname, port: Number(url.port), path: url.pathname, method, headers, localAddress: opts.from },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
      }
    );
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

async function holidays(): Promise<string[]> {
  const res = await call('GET', '/api/state');
  assert.equal(res.status, 200);
  return (JSON.parse(res.body) as State).holidays.map((h) => h.date);
}

/** The holiday routes answer `{ state }`, unlike `/api/state` itself. */
function stateOf(res: Reply): State {
  return (JSON.parse(res.body) as { state: State }).state;
}

function addHoliday(date: string, headers: Record<string, string> = {}, body?: string): Promise<Reply> {
  return call('POST', '/api/holidays', {
    headers: { 'Content-Type': 'application/json', Origin: base, ...headers },
    body: body ?? JSON.stringify({ date, name: 'Test day', kind: 'special' }),
  });
}

test('a write from a foreign Origin is refused and changes nothing', async () => {
  const res = await addHoliday('2099-01-01', { Origin: 'http://evil.example' });
  assert.equal(res.status, 403);
  assert.match(res.body, /build dev/, 'the refusal names the build that answered');
  assert.ok(!(await holidays()).includes('2099-01-01'));
});

test('a write from another loopback port is refused', async () => {
  const res = await addHoliday('2099-01-07', { Origin: 'http://127.0.0.1:5199' });
  assert.equal(res.status, 403);
  assert.ok(!(await holidays()).includes('2099-01-07'));
});

test('a Vercel deployment answers its own host and builds links from it', async () => {
  const own = await call('GET', '/api/state', { headers: { Host: 'salo-check.vercel.app' } });
  assert.equal(own.status, 200);

  const created = await call('POST', '/api/shifts', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ date: '2026-06-03', start: '09:00', end: '17:00', role: 'Barista' }),
  });
  const shiftId = (JSON.parse(created.body) as { shift: { id: string } }).shift.id;
  const detail = await call('GET', `/api/shifts/${shiftId}`);
  const link = (JSON.parse(detail.body) as { groupLink: string }).groupLink;
  assert.ok(
    link.startsWith('https://salo-check.vercel.app/#/g/'),
    `expected the Vercel origin in ${link}`
  );
});

test('a rebound host name cannot read the board', async () => {
  const rebound = await call('GET', '/api/state', { headers: { Host: 'evil.example:8787' } });
  assert.equal(rebound.status, 403);

  const own = await call('GET', '/api/state');
  assert.equal(own.status, 200);
});

test('a rebinding page cannot write even with a matching Origin', async () => {
  const res = await addHoliday('2099-02-02', {
    Host: 'evil.example:8787',
    Origin: 'http://evil.example:8787',
    'Sec-Fetch-Site': 'same-origin',
  });
  assert.equal(res.status, 403);
  assert.ok(!(await holidays()).includes('2099-02-02'));
});

test('a shift role is capped and a nonsense slot count falls back to one', async () => {
  const res = await call('POST', '/api/shifts', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ date: '2026-03-02', start: '09:00', end: '17:00', role: 'x'.repeat(500), slots: 'lots' }),
  });
  assert.equal(res.status, 200);
  const state = JSON.parse((await call('GET', '/api/state')).body) as State;
  const shift = state.shifts.find((s) => s.date === '2026-03-02');
  assert.equal(shift?.role.length, 40);
  assert.equal(shift?.slots, 1);
});

test('an impossible date is refused', async () => {
  const res = await call('POST', '/api/shifts', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ date: '2026-02-31', start: '09:00', end: '17:00' }),
  });
  assert.equal(res.status, 400);
  assert.match(res.body, /A valid date is required/);

  const state = JSON.parse((await call('GET', '/api/state')).body) as State;
  assert.ok(!state.shifts.some((s) => s.date === '2026-02-31'));
});

test('an impossible time is refused', async () => {
  const lateHour = await call('POST', '/api/shifts', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ date: '2026-04-06', start: '25:99', end: '17:00' }),
  });
  assert.equal(lateHour.status, 400);
  assert.match(lateHour.body, /A valid time is required/);

  const shortHour = await call('POST', '/api/shifts', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ date: '2026-04-06', start: '9:00', end: '17:00' }),
  });
  assert.equal(shortHour.status, 400);
  assert.match(shortHour.body, /A valid time is required/);

  const state = JSON.parse((await call('GET', '/api/state')).body) as State;
  assert.ok(!state.shifts.some((s) => s.date === '2026-04-06'), 'nothing was saved for that date');
});

test('a holiday must be a real date', async () => {
  const res = await addHoliday('2026-02-31');
  assert.equal(res.status, 400);
  assert.ok(!(await holidays()).includes('2026-02-31'));
});

test('the minimum wage must be an amount, and may be cleared', async () => {
  const settings = (body: unknown) =>
    call('PUT', '/api/settings', {
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify(body),
    });

  const text = await settings({ minWageCentavos: 'abc' });
  assert.equal(text.status, 400);
  assert.match(text.body, /Minimum wage must be an amount/);

  const negative = await settings({ minWageCentavos: -100 });
  assert.equal(negative.status, 400);
  assert.match(negative.body, /Minimum wage must be an amount/);

  const valid = await settings({ minWageCentavos: 75_500 });
  assert.equal(valid.status, 200);
  const state = JSON.parse((await call('GET', '/api/state')).body) as State;
  assert.equal(state.business?.minWageCentavos, 75_500);

  const cleared = await settings({ minWageCentavos: null });
  assert.equal(cleared.status, 200);
  const after = JSON.parse((await call('GET', '/api/state')).body) as State;
  assert.equal(after.business?.minWageCentavos, null);
});

test('the configured dev origin is allowed', async () => {
  process.env.SALO_PUBLIC_URL = 'http://localhost:5199';
  try {
    const res = await addHoliday('2099-01-08', { Origin: 'http://127.0.0.1:5199' });
    assert.equal(res.status, 200);
    assert.ok(stateOf(res).holidays.some((h) => h.date === '2099-01-08'));
  } finally {
    delete process.env.SALO_PUBLIC_URL;
  }
});

test('a same-origin https write is allowed with no Sec-Fetch-Site header', async () => {
  const res = await addHoliday('2099-01-09', {
    Host: 'salo-check.vercel.app',
    Origin: 'https://salo-check.vercel.app',
    'X-Forwarded-Proto': 'https',
  });
  assert.equal(res.status, 200);
  assert.ok(stateOf(res).holidays.some((h) => h.date === '2099-01-09'));
});

test('a cross-site Sec-Fetch-Site is refused even from a same-origin Origin', async () => {
  const res = await addHoliday('2099-01-02', { 'Sec-Fetch-Site': 'cross-site' });
  assert.equal(res.status, 403);
  assert.ok(!(await holidays()).includes('2099-01-02'));
});

test('a non-JSON write is refused and changes nothing', async () => {
  const res = await addHoliday('2099-01-03', { 'Content-Type': 'text/plain' }, 'date=2099-01-03&name=x');
  assert.equal(res.status, 415);
  assert.ok(!(await holidays()).includes('2099-01-03'));
});

test('a body over the cap is refused and changes nothing', async () => {
  const res = await addHoliday('2099-01-04', {}, JSON.stringify({ date: '2099-01-04', name: 'x'.repeat(300_000) }));
  assert.equal(res.status, 413);
  assert.ok(!(await holidays()).includes('2099-01-04'));
});

test('a same-origin JSON write is allowed', async () => {
  const res = await addHoliday('2099-01-05');
  assert.equal(res.status, 200);
  assert.ok(stateOf(res).holidays.some((h) => h.date === '2099-01-05'));
});

test('an unknown shift or person answers 404, not 400', async () => {
  const shift = await call('GET', '/api/shifts/nope');
  assert.equal(shift.status, 404);

  const deleted = await call('DELETE', '/api/shifts/nope', { headers: { Origin: base } });
  assert.equal(deleted.status, 404);

  const person = await call('PATCH', '/api/staff/nope', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ name: 'Nobody' }),
  });
  assert.equal(person.status, 404);
  assert.match(person.body, /Person not found/);
});

test('an unknown business or offer answers 404 too', async () => {
  const active = await call('PUT', '/api/businesses/active', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ id: 'nope' }),
  });
  assert.equal(active.status, 404);

  const removed = await call('DELETE', '/api/businesses/nope', { headers: { Origin: base } });
  assert.equal(removed.status, 404);

  const created = await call('POST', '/api/shifts', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ date: '2026-05-04', start: '09:00', end: '17:00', role: 'Barista' }),
  });
  const shiftId = (JSON.parse(created.body) as { shift: { id: string } }).shift.id;
  const offer = await call('POST', `/api/shifts/${shiftId}/confirm`, {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ offerId: 'nope' }),
  });
  assert.equal(offer.status, 404);
  assert.match(offer.body, /That answer was not found/);
});

test('a holiday name is capped at 80 characters', async () => {
  const date = '2099-03-01';
  const res = await addHoliday(date, {}, JSON.stringify({ date, name: 'N'.repeat(5000), kind: 'special' }));
  assert.equal(res.status, 200);
  const stored = stateOf(res).holidays.find((h) => h.date === date);
  assert.ok(stored, 'holiday was stored');
  assert.equal(stored.name.length, 80);
});

test('a body that is not UTF-8 is refused, not saved with replacement characters', async () => {
  const before = await call('GET', '/api/state');

  // 0x92 is the Windows-1252 apostrophe, what a Windows editor or shell emits for ’.
  const res = await call('PUT', '/api/business', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: Buffer.from('{"name":"Nena\x92s Carinderia"}', 'latin1'),
  });

  assert.equal(res.status, 400);
  assert.match(res.body, /UTF-8/);
  assert.equal((await call('GET', '/api/state')).body, before.body, 'the board was not touched');
});

test('the token answer routes rate limit a burst per address', async (t) => {
  const statuses: number[] = [];
  for (let i = 0; i < TOKEN_WRITES_PER_MINUTE + 10; i += 1) {
    const res = await call('POST', '/api/s/not-a-real-token/respond', {
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ response: 'yes' }),
    });
    statuses.push(res.status);
  }

  const firstBlocked = statuses.indexOf(429);
  assert.equal(
    firstBlocked,
    TOKEN_WRITES_PER_MINUTE,
    `expected the limit at request ${TOKEN_WRITES_PER_MINUTE + 1}, saw ${statuses.join(',')}`
  );
  assert.ok(statuses.slice(firstBlocked).every((status) => status === 429));

  const blocked = await call('POST', '/api/g/not-a-real-token/respond', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ staffId: 'x', response: 'yes' }),
  });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers['retry-after']) >= 1, 'the 429 says how long to wait');

  assert.ok(
    statuses.slice(0, firstBlocked).every((status) => status === 400),
    'an unknown link is a 400 until the limit kicks in'
  );

  let otherAddress: Reply;
  try {
    otherAddress = await call('POST', '/api/g/not-a-real-token/respond', {
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ staffId: 'x', response: 'yes' }),
      from: '127.0.0.2',
    });
  } catch {
    return t.skip('this machine has no 127.0.0.2 loopback alias to send from');
  }
  assert.equal(otherAddress.status, 400, 'a second local address has its own bucket');

  const stillWorks = await addHoliday('2099-04-01');
  assert.equal(stillWorks.status, 200, 'other endpoints are not throttled');
});

test('a bodyless DELETE is allowed', async () => {
  await addHoliday('2099-02-01');
  const res = await call('DELETE', '/api/holidays/2099-02-01', { headers: { Origin: base } });
  assert.equal(res.status, 200);
  assert.ok(!(await holidays()).includes('2099-02-01'));
});

test('a DELETE carrying a JSON body is allowed', async () => {
  await addHoliday('2099-02-02');
  const res = await call('DELETE', '/api/holidays/2099-02-02', {
    headers: { 'Content-Type': 'application/json; charset=utf-8', Origin: base },
    body: JSON.stringify({ reason: 'test' }),
  });
  assert.equal(res.status, 200);
  assert.ok(!(await holidays()).includes('2099-02-02'));
});

test('a DELETE with a chunked non-JSON body is refused', async () => {
  await addHoliday('2099-02-03');
  const res = await call('DELETE', '/api/holidays/2099-02-03', {
    headers: { 'Content-Type': 'text/plain', Origin: base },
    body: 'date=2099-02-03',
    chunked: true,
  });
  assert.equal(res.status, 415);
  assert.ok((await holidays()).includes('2099-02-03'));
});

test('a profile field that is not a real value is refused and changes nothing', async () => {
  const settings = (body: unknown) =>
    call('PUT', '/api/settings', {
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify(body),
    });
  const before = (JSON.parse((await call('GET', '/api/state')).body) as State).business;

  for (const body of [{ headcount: 'abc' }, { cutoffDays: 20 }, { type: 'fastfood' }, { region: 'XX' }, { restDay: 9 }]) {
    const res = await settings(body);
    assert.equal(res.status, 400, `${JSON.stringify(body)} must be refused`);
  }

  const after = (JSON.parse((await call('GET', '/api/state')).body) as State).business;
  assert.deepEqual(after, before, 'the refused writes changed nothing');
});

test('a new business with a nonsense field is refused and not created', async () => {
  const before = (JSON.parse((await call('GET', '/api/state')).body) as State).businesses.length;
  const res = await call('POST', '/api/businesses', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ name: 'Second shop', headcount: 'abc' }),
  });
  assert.equal(res.status, 400);
  const after = (JSON.parse((await call('GET', '/api/state')).body) as State).businesses.length;
  assert.equal(after, before, 'no half-made business was left behind');
});

test('staff pay, rest day and lists must be real values', async () => {
  const post = (body: unknown) =>
    call('POST', '/api/staff', {
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify(body),
    });

  assert.equal((await post({ name: 'Ana', mobile: '09171234567', dailyRateCentavos: 'abc' })).status, 400);
  assert.equal((await post({ name: 'Ana', mobile: '09171234567', restDay: 9 })).status, 400);
  assert.equal((await post({ name: 'Ana', mobile: '09171234567', dailyRateCentavos: 52_000, roles: 'Barista' })).status, 400);

  const created = await post({ name: 'Ana', mobile: '09171234567', dailyRateCentavos: 52_000, roles: ['Barista'] });
  assert.equal(created.status, 200);
  const id = (JSON.parse(created.body) as { staff: { id: string } }).staff.id;

  const patch = (body: unknown) =>
    call('PATCH', `/api/staff/${id}`, {
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify(body),
    });
  assert.equal((await patch({ roles: 'Barista' })).status, 400);
  assert.equal((await patch({ unavailableWeekdays: ['Mon'] })).status, 400);
  assert.equal((await patch({ dailyRateCentavos: 'abc' })).status, 400);

  const stored = (JSON.parse((await call('GET', '/api/state')).body) as State).staff.find((s) => s.id === id)!;
  assert.deepEqual(stored.roles, ['Barista'], 'a refused patch left the record alone');
  assert.equal(stored.dailyRateCentavos, 52_000);
});

test('a JSON body that is not an object is refused', async () => {
  const res = await call('POST', '/api/logs/prune', {
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: 'null',
  });
  assert.equal(res.status, 400);
  assert.match(res.body, /Could not read the request/);
});

test('opening a shift asks nobody, and an answered shift cannot be reopened', async () => {
  const write = { 'Content-Type': 'application/json', Origin: base };
  const created = await call('POST', '/api/shifts', {
    headers: write,
    body: JSON.stringify({ date: '2026-07-01', start: '09:00', end: '17:00', role: 'Barista' }),
  });
  assert.equal(created.status, 200);
  const shiftId = (JSON.parse(created.body) as { shift: { id: string } }).shift.id;

  const opened = await call('POST', `/api/shifts/${shiftId}/open`, { headers: write, body: '{}' });
  assert.equal(opened.status, 200);
  const detail = JSON.parse(opened.body) as { shift: { status: string }; groupLink: string };
  assert.equal(detail.shift.status, 'offered');
  assert.match(detail.groupLink, /#\/g\//, 'the one group link is on the answer');
  const state = JSON.parse((await call('GET', '/api/state')).body) as State;
  assert.equal(state.shifts.find((s) => s.id === shiftId)!.status, 'offered');

  // Staff answer on the group link, not on a link this server sent anyone.
  const shareToken = state.shifts.find((s) => s.id === shiftId)!.shareToken;
  const staff = await call('POST', '/api/staff', {
    headers: write,
    body: JSON.stringify({ name: 'Ana', mobile: '09171234567', dailyRateCentavos: 50_000 }),
  });
  assert.equal(staff.status, 200);
  const staffId = (JSON.parse(staff.body) as { staff: { id: string } }).staff.id;
  // A forwarded address, so this answer has its own bucket after the throttle test above.
  const answer = await call('POST', `/api/g/${shareToken}/respond`, {
    headers: { ...write, 'X-Forwarded-For': '203.0.113.7' },
    body: JSON.stringify({ staffId, response: 'yes' }),
  });
  assert.equal(answer.status, 200);

  const reopened = await call('POST', `/api/shifts/${shiftId}/open`, { headers: write, body: '{}' });
  assert.equal(reopened.status, 400);
  assert.match(reopened.body, /already has its answer/);
  const after = JSON.parse((await call('GET', '/api/state')).body) as State;
  assert.equal(after.shifts.find((s) => s.id === shiftId)!.status, 'filled', 'the answer stands');
});
