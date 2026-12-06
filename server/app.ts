import type { IncomingMessage, ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Db, Holiday } from '../src/lib/types.ts';
import { addHolidayToDb, loadDb, MissingBoardStorage, removeHolidayFromDb, resetDb, saveDb } from './store.ts';
import * as auth from './auth.ts';
import * as svc from './service.ts';
import { bindAddress } from './config.ts';

const DIST = path.resolve(process.cwd(), 'dist');
const MAX_BODY_BYTES = 256 * 1024;

let db: Db | null = null;
let starting: Promise<Db> | null = null;

/**
 * The board is read on the first request, not at import: on a deployment that read is a
 * network call, and a function that is never invoked should not make it.
 */
async function ready(): Promise<Db> {
  if (db) return db;
  starting ??= startBoard().catch((err: unknown) => {
    starting = null;
    throw err;
  });
  return starting;
}

async function startBoard(): Promise<Db> {
  const board = await loadDb();
  // A board saved while a slots>1 shift was half-answered can be marked filled too early.
  const beforeSync = JSON.stringify(board);
  svc.refreshShifts(board);
  let changed = JSON.stringify(board) !== beforeSync;
  // Sessions are signed with this key. It has to outlive a restart, or every sign-in would drop.
  if (!board.sessionSecret) {
    board.sessionSecret = crypto.randomBytes(32).toString('hex');
    changed = true;
  }
  db = board;
  if (changed) await saveDb(board);
  return board;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function json(res: ServerResponse, code: number, data: unknown): void {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(data));
}

/** A JSON body field as text: a non-string counts as absent instead of becoming "[object Object]". */
function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** An error that carries the HTTP status the client should see. */
class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    // Discard a bounded amount so the client can finish writing and still read the 413.
    let drained = 0;
    for await (const chunk of req) {
      drained += (chunk as Buffer).length;
      if (drained > MAX_BODY_BYTES * 8) break;
    }
    throw new HttpError(413, 'That request is too large.');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  let overflow = false;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY_BYTES) {
      // Keep draining so the client can read the 413 instead of seeing a broken pipe.
      overflow = true;
      chunks.length = 0;
      continue;
    }
    chunks.push(buf);
  }
  if (overflow) throw new HttpError(413, 'That request is too large.');
  const bytes = Buffer.concat(chunks);
  if (!bytes.length) {
    // A platform may hand the function an already parsed body instead of the stream;
    // use it rather than treating a real write as an empty one.
    const parsed = (req as IncomingMessage & { body?: unknown }).body;
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    return {};
  }
  let raw: string;
  try {
    // Fatal, not replace-on-error: a Windows-1252 apostrophe (0x92) would otherwise be
    // decoded to U+FFFD and stored as a permanently broken name.
    raw = UTF8.decode(bytes);
  } catch {
    throw new HttpError(400, 'That request must be UTF-8.');
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    // `null`, a bare string or an array is valid JSON but not a body any route can use.
    if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error('Could not read the request.');
  }
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const HOLIDAY_KINDS: Holiday['kind'][] = ['regular', 'special', 'double_regular', 'double_special'];

/** Nobody legitimately answers thirty times a minute; a script guessing tokens does. */
export const TOKEN_WRITES_PER_MINUTE = 30;
const REFILL_PER_MS = TOKEN_WRITES_PER_MINUTE / 60_000;

/**
 * One bucket per address: a burst up to the limit, then a fresh answer every two seconds.
 * A fixed window would let a script spend the allowance twice across the window boundary.
 */
const tokenBuckets = new Map<string, { tokens: number; at: number }>();

/** 0 when the answer may proceed, otherwise how long to wait before trying again. */
function tokenWriteWaitMs(req: IncomingMessage): number {
  const address = clientAddress(req);
  const now = Date.now();
  // Refilled buckets behave like no bucket, so drop them; do it on every call, not only
  // on refusals, or a stream of allowed writes would keep growing the map.
  if (tokenBuckets.size > 200) {
    for (const [key, value] of tokenBuckets) {
      if (value.tokens + (now - value.at) * REFILL_PER_MS >= TOKEN_WRITES_PER_MINUTE) tokenBuckets.delete(key);
    }
  }

  const bucket = tokenBuckets.get(address);
  const tokens = bucket
    ? Math.min(TOKEN_WRITES_PER_MINUTE, bucket.tokens + (now - bucket.at) * REFILL_PER_MS)
    : TOKEN_WRITES_PER_MINUTE;

  if (tokens >= 1) {
    tokenBuckets.set(address, { tokens: tokens - 1, at: now });
    return 0;
  }

  tokenBuckets.set(address, { tokens, at: now });
  return Math.ceil((1 - tokens) / REFILL_PER_MS);
}

/** A Host header or URL host split into a lowercase bare name and its port, if it has one. */
function splitHost(value: string): { name: string; port: string } {
  const lower = value.toLowerCase();
  const ipv6 = lower.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (ipv6) return { name: ipv6[1], port: ipv6[2] ?? '' };
  if (!lower.includes(':')) return { name: lower, port: '' };
  const at = lower.lastIndexOf(':');
  return { name: lower.slice(0, at), port: lower.slice(at + 1) };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);

// Decided once at start-up: the names this server answers to.
const listenName = splitHost(bindAddress().host).name;
const loopbackOnly = LOOPBACK.has(listenName);
const allowedHosts = new Set(LOOPBACK);
if (!loopbackOnly) allowedHosts.add(listenName);
if (process.env.SALO_PUBLIC_URL) {
  try {
    allowedHosts.add(splitHost(new URL(process.env.SALO_PUBLIC_URL).host).name);
  } catch {
    // An unparseable public URL does not widen the allow-list.
  }
}
// Vercel names its own deployment and production hosts, so a deploy answers them even
// when SALO_PUBLIC_URL was never set; otherwise every request would be a 403.
for (const name of [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL]) {
  if (name) allowedHosts.add(splitHost(name).name);
}

/**
 * `name|port`, with localhost/127.0.0.1/[::1] folded together but ports kept apart.
 * A Host header leaves the port out when it is the connection's own, and over https that
 * is 443; calling it 80 is what refused `https://x` writes sent with `Host: x`.
 */
function hostKey(value: string, secure: boolean): string {
  const { name, port } = splitHost(value);
  return `${LOOPBACK.has(name) ? 'loopback' : name}|${port || (secure ? '443' : '80')}`;
}

/**
 * A page that resolves its own name to 127.0.0.1 (DNS rebinding) is same-origin with this
 * server as far as the browser is concerned, so the Origin check alone would let it in.
 * In the default loopback mode the Host must therefore be loopback or a name we configured.
 * Once the operator opts into the network with SALO_HOST, any reachable name is fair game.
 */
function hostAllowed(req: IncomingMessage): boolean {
  // Opened to the network on purpose with SALO_HOST: any reachable name is fair game.
  if (!loopbackOnly) return true;
  const header = req.headers.host;
  return header ? allowedHosts.has(splitHost(header).name) : false;
}

function originKey(url: URL): string {
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  return hostKey(`${url.hostname}:${port}`, url.protocol === 'https:');
}

/**
 * Allowed writers: this server's own origin, plus SALO_PUBLIC_URL (the dev web origin).
 * Another local dev server on a different port is a different origin and is refused.
 */
function isAllowedOrigin(origin: URL, req: IncomingMessage): boolean {
  const allowed = new Set<string>();
  const hostHeader = req.headers.host;
  if (hostHeader) allowed.add(hostKey(hostHeader, isSecureRequest(req)));

  const configured = process.env.SALO_PUBLIC_URL;
  if (configured) {
    try {
      allowed.add(originKey(new URL(configured)));
    } catch {
      // An unparseable public URL simply is not an allowed origin.
    }
  }
  return allowed.has(originKey(origin));
}

/**
 * A browser always sends Origin on a cross-site write; curl and same-origin pages may not.
 */
function isCrossSite(req: IncomingMessage): boolean {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'same-site' && site !== 'none') return true;

  const origin = req.headers.origin;
  if (!origin) return false;

  try {
    return !isAllowedOrigin(new URL(origin), req);
  } catch {
    return true;
  }
}

/**
 * Writes must be JSON. An HTML form can only send urlencoded, multipart or text/plain,
 * so requiring JSON blocks the "simple request" shape of a cross-site forgery outright.
 * A DELETE may have no body at all; a chunked body has no declared length, so read it.
 */
async function hasJsonBody(req: IncomingMessage): Promise<boolean> {
  const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type === 'application/json') return true;
  if (req.method !== 'DELETE') return false;

  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'That request is too large.');
  }
  return size === 0;
}

async function persist(): Promise<void> {
  await saveDb(db!);
}

/** Behind a TLS proxy the request arrives as http, so trust the forwarded scheme. */
function isSecureRequest(req: IncomingMessage): boolean {
  const forwarded = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase();
  if (forwarded) return forwarded === 'https';
  return (process.env.SALO_PUBLIC_URL ?? '').startsWith('https://');
}

/**
 * The owner's password. A stored hash wins; otherwise SALO_OWNER_PASSWORD can set it from the
 * environment, which closes the first-run window on a public deploy.
 */
function passwordMatches(password: string): boolean {
  const board = db!;
  if (board.owner) return auth.verifyPassword(board.owner, password);
  const expected = process.env.SALO_OWNER_PASSWORD;
  if (!expected) return false;
  // Equal-length digests, so the comparison neither leaks length nor needs a length check.
  const given = crypto.createHash('sha256').update(password, 'utf8').digest();
  const want = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(given, want);
}

const LOGIN_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 15 * 60_000;
const loginTries = new Map<string, { count: number; resetAt: number }>();

function clientAddress(req: IncomingMessage): string {
  // A deployment terminates TLS in a proxy, so the socket address is the proxy for every
  // caller and one bucket would throttle the whole board. The first forwarded hop is the
  // caller. An IPv6-mapped address folds into the same bucket as its plain form.
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  const address = forwarded || req.socket.remoteAddress || 'unknown';
  return address.replace(/^::ffff:/, '');
}

/** 0 while attempts remain, otherwise how long the caller should wait. Slows down guessing. */
function loginWaitMs(req: IncomingMessage): number {
  const now = Date.now();
  if (loginTries.size > 200) {
    for (const [key, value] of loginTries) if (value.resetAt <= now) loginTries.delete(key);
  }
  const entry = loginTries.get(clientAddress(req));
  if (!entry || entry.resetAt <= now) return 0;
  return entry.count >= LOGIN_ATTEMPTS ? entry.resetAt - now : 0;
}

function noteFailedLogin(req: IncomingMessage): void {
  const address = clientAddress(req);
  const now = Date.now();
  const entry = loginTries.get(address);
  if (!entry || entry.resetAt <= now) loginTries.set(address, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  else entry.count += 1;
}

/** 429 with a Retry-After, for the two auth routes that a stranger can hammer. */
function tooMany(res: ServerResponse, waitMs: number, error: string): void {
  res.setHeader('Retry-After', String(Math.max(1, Math.ceil(waitMs / 1000))));
  json(res, 429, { error });
}

/** 400s when a password is outside the accepted length; true means it was rejected. */
function badPassword(res: ServerResponse, password: string): boolean {
  if (password.length < auth.MIN_PASSWORD_LENGTH) {
    json(res, 400, { error: `Use at least ${auth.MIN_PASSWORD_LENGTH} characters.` });
    return true;
  }
  if (password.length > auth.MAX_PASSWORD_LENGTH) {
    json(res, 400, { error: 'That password is too long.' });
    return true;
  }
  return false;
}

async function api(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
  // This request's loaded board, shadowing the module's: a failed start leaves nothing
  // half-initialised behind for the next request.
  let db = await ready();
  const method = req.method ?? 'GET';
  if (WRITE_METHODS.has(method)) {
    if (isCrossSite(req)) {
      // The one trace of a refused write on a deploy: name the origin and the host it saw.
      console.warn(`[salo] refused a write from ${req.headers.origin ?? 'no origin'} for ${req.headers.host ?? 'no host'}`);
      return json(res, 403, { error: 'This request came from another site.' });
    }
    if (!(await hasJsonBody(req))) return json(res, 415, { error: 'These requests must be JSON.' });
  }
  const parts = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);

  // The staff and group answer routes are the only writes without a session; throttle them.
  const isTokenWrite = method === 'POST' && (parts[0] === 's' || parts[0] === 'g') && parts[2] === 'respond';
  if (isTokenWrite) {
    const waitMs = tokenWriteWaitMs(req);
    if (waitMs > 0) return tooMany(res, waitMs, 'Too many answers from this device. Try again shortly.');
  }

  const cookies = auth.readCookies(req.headers.cookie);
  const signedIn = auth.sessionValid(db.sessionSecret, cookies[auth.SESSION_COOKIE]);
  const passwordSet = Boolean(db.owner || process.env.SALO_OWNER_PASSWORD);

  /** A fresh session for this browser; the secret is the db so a restart keeps it valid. */
  const startSession = (): void => {
    res.setHeader('Set-Cookie', auth.sessionCookie(auth.issueSession(db.sessionSecret!), isSecureRequest(req)));
  };

  if (parts[0] === 'auth') {
    if (pathname === '/api/auth' && method === 'GET') {
      return json(res, 200, { configured: passwordSet, signedIn });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const waitMs = loginWaitMs(req);
      if (waitMs > 0) return tooMany(res, waitMs, 'Too many sign-in attempts. Try again later.');
      const body = await readBody(req);
      const password = text(body.password);
      if (!password || password.length > auth.MAX_PASSWORD_LENGTH || !passwordMatches(password)) {
        noteFailedLogin(req);
        return json(res, 401, { error: 'Wrong password.' });
      }
      loginTries.delete(clientAddress(req));
      startSession();
      return json(res, 200, { state: svc.state(db) });
    }

    // First run only: whoever is at the board creates the password. Deploy with
    // SALO_OWNER_PASSWORD set if the board will be public before the owner gets to it.
    if (pathname === '/api/auth/setup' && method === 'POST') {
      if (passwordSet) return json(res, 409, { error: 'An owner password is already set.' });
      const waitMs = loginWaitMs(req);
      if (waitMs > 0) return tooMany(res, waitMs, 'Too many tries just now. Try again later.');
      const body = await readBody(req);
      const password = text(body.password);
      if (badPassword(res, password)) return;
      db.owner = auth.hashPassword(password);
      await persist();
      startSession();
      return json(res, 200, { state: svc.state(db) });
    }

    if (pathname === '/api/auth/password' && method === 'POST') {
      if (!signedIn) return json(res, 401, { error: 'Sign in first.' });
      const body = await readBody(req);
      const current = text(body.current);
      const next = text(body.password);
      if (!passwordMatches(current)) return json(res, 401, { error: 'Wrong current password.' });
      if (badPassword(res, next)) return;
      db.owner = auth.hashPassword(next);
      // A new signing key ends every other session; this browser gets a fresh cookie.
      db.sessionSecret = crypto.randomBytes(32).toString('hex');
      await persist();
      startSession();
      return json(res, 200, { ok: true });
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      res.setHeader('Set-Cookie', auth.clearSessionCookie(isSecureRequest(req)));
      return json(res, 200, { ok: true });
    }
  }

  // The staff and group links are the point of the app: they answer without an account.
  // Everything else is the owner's board.
  const answerLink = parts[0] === 's' || parts[0] === 'g';
  if (!answerLink && passwordSet && !signedIn) {
    return json(res, 401, { error: 'Sign in to continue.' });
  }

  /** The business this request acts on — 400s with "Finish setup first." when there is none. */
  const store = () => svc.activeStore(db);

  if (pathname === '/api/state' && method === 'GET') return json(res, 200, svc.state(db));

  if (pathname === '/api/business' && method === 'PUT') {
    const body = await readBody(req);
    const business = db.businesses.length ? svc.updateBusiness(store(), body) : svc.createBusiness(db, body);
    await persist();
    return json(res, 200, { business, state: svc.state(db) });
  }

  if (pathname === '/api/businesses' && method === 'POST') {
    const body = await readBody(req);
    const business = svc.createBusiness(db, body);
    await persist();
    return json(res, 200, { business, state: svc.state(db) });
  }

  if (pathname === '/api/businesses/active' && method === 'PUT') {
    const body = await readBody(req);
    svc.switchBusiness(db, text(body.id));
    await persist();
    return json(res, 200, svc.state(db));
  }

  if (parts[0] === 'businesses' && parts[1] && method === 'DELETE') {
    svc.deleteBusiness(db, parts[1]);
    await persist();
    return json(res, 200, svc.state(db));
  }

  if (pathname === '/api/staff' && method === 'POST') {
    const body = await readBody(req);
    const staff = svc.addStaff(store(), body);
    await persist();
    return json(res, 200, { staff, state: svc.state(db) });
  }

  if (parts[0] === 'staff' && parts[1]) {
    if (method === 'PATCH') {
      const body = await readBody(req);
      const staff = svc.updateStaff(store(), parts[1], body);
      await persist();
      return json(res, 200, { staff, state: svc.state(db) });
    }
    if (method === 'DELETE') {
      svc.deleteStaff(store(), parts[1]);
      await persist();
      return json(res, 200, { state: svc.state(db) });
    }
  }

  if (pathname === '/api/shifts' && method === 'POST') {
    const body = await readBody(req);
    const detail = svc.createShift(store(), {
      date: text(body.date),
      start: text(body.start),
      end: text(body.end),
      role: text(body.role, 'Staff'),
      slots: Number(body.slots ?? 1),
      note: text(body.note),
    });
    await persist();
    return json(res, 200, detail);
  }

  if (parts[0] === 'shifts' && parts[1]) {
    const id = parts[1];
    if (method === 'GET' && parts.length === 2) {
      // Reading may expire an old shift in memory; that is saved with the next real write
      // rather than rewriting the board every five seconds while this screen polls.
      return json(res, 200, svc.shiftDetail(store(), id));
    }
    if (method === 'POST' && parts[2] === 'offers') {
      await readBody(req);
      const result = svc.sendOffers(store(), id);
      await persist();
      return json(res, 200, { ...result, detail: svc.shiftDetail(store(), id) });
    }
    if (method === 'POST' && parts[2] === 'resend') {
      const result = svc.sendOffers(store(), id, { onlyPending: true });
      await persist();
      return json(res, 200, { ...result, detail: svc.shiftDetail(store(), id) });
    }
    if (method === 'POST' && parts[2] === 'confirm') {
      const body = await readBody(req);
      const detail = svc.confirmOffer(store(), id, text(body.offerId));
      await persist();
      return json(res, 200, detail);
    }
    if (method === 'POST' && parts[2] === 'close') {
      const detail = svc.closeShift(store(), id);
      await persist();
      return json(res, 200, detail);
    }
    if (method === 'DELETE' && parts.length === 2) {
      svc.deleteShift(store(), id);
      await persist();
      return json(res, 200, { state: svc.state(db) });
    }
  }

  if (parts[0] === 's' && parts[1]) {
    if (method === 'GET') return json(res, 200, svc.staffViewByToken(db, parts[1]));
    if (method === 'POST' && parts[2] === 'respond') {
      const body = await readBody(req);
      const response = body.response === 'no' ? 'no' : 'yes';
      const result = svc.respondByToken(db, parts[1], response);
      await persist();
      return json(res, 200, { ...result, view: svc.staffViewByToken(db, parts[1]) });
    }
  }

  if (parts[0] === 'g' && parts[1]) {
    if (method === 'GET') return json(res, 200, svc.groupViewByToken(db, parts[1]));
    if (method === 'POST' && parts[2] === 'respond') {
      const body = await readBody(req);
      const response = body.response === 'no' ? 'no' : 'yes';
      const result = svc.respondGroupByToken(db, parts[1], text(body.staffId), response);
      await persist();
      return json(res, 200, { ...result, view: svc.groupViewByToken(db, parts[1]) });
    }
  }

  if (pathname === '/api/holidays' && method === 'POST') {
    const body = await readBody(req);
    const kind = text(body.kind, 'special');
    // An unknown kind would still price as a special day, silently changing the cost.
    if (!HOLIDAY_KINDS.includes(kind as Holiday['kind'])) throw new Error('Choose a holiday type.');
    const holiday: Holiday = {
      date: text(body.date),
      name: svc.readableText(text(body.name, 'Holiday').trim(), 80) || 'Holiday',
      kind: kind as Holiday['kind'],
    };
    if (!svc.isRealDate(holiday.date)) throw new Error('A valid date is required.');
    addHolidayToDb(store(), holiday);
    await persist();
    return json(res, 200, { state: svc.state(db) });
  }

  if (parts[0] === 'holidays' && parts[1] && method === 'DELETE') {
    removeHolidayFromDb(store(), decodeURIComponent(parts[1]));
    await persist();
    return json(res, 200, { state: svc.state(db) });
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    const body = await readBody(req);
    const business = svc.updateBusiness(store(), body);
    await persist();
    return json(res, 200, { business, state: svc.state(db) });
  }

  if (pathname === '/api/reset' && method === 'POST') {
    // Keep the owner's password and session key: wiping demo data is not signing out.
    db = await resetDb(db);
    return json(res, 200, svc.state(db));
  }

  if (pathname === '/api/logs/prune' && method === 'POST') {
    const body = await readBody(req);
    const removed = svc.deleteOldLogs(store(), Number(body.days));
    await persist();
    return json(res, 200, { removed, state: svc.state(db) });
  }

  if (pathname === '/api/export.csv') {
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="salo-shifts.csv"',
      'Cache-Control': 'no-store',
    });
    res.end(svc.csv(store()));
    return;
  }

  json(res, 404, { error: 'No such endpoint.' });
}

function serveStatic(res: ServerResponse, pathname: string): void {
  const indexPath = path.join(DIST, 'index.html');
  if (!fs.existsSync(indexPath)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><meta charset="utf-8"><title>Salo</title><body style="font-family:system-ui;padding:2rem;background:#FBF5EC;color:#201D18"><h1>Salo API</h1><p>The API is running on this port. In development, open <a href="http://127.0.0.1:5173">127.0.0.1:5173</a>. For the production build: <code>npm run build</code>, then restart this process.</p></body>'
    );
    return;
  }
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.join(DIST, path.normalize(safePath).replace(/^([/\\])+/, ''));
  // relative() rather than a prefix test: a sibling folder like dist-old must not pass.
  const relative = path.relative(DIST, filePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  fs.createReadStream(indexPath).pipe(res);
}

/** The status a client should see for whatever a route, a request or the board store threw. */
function errorStatus(err: unknown): number {
  if (err instanceof HttpError) return err.status;
  // A board store the deployment never configured is this server's fault: a 500, not a 400.
  if (err instanceof MissingBoardStorage) return 500;
  if (err instanceof svc.NotFound) return 404;
  return 400;
}

/** One request, start to finish. Exported so tests can drive it without a listener. */
export async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    if (!hostAllowed(req)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end('Forbidden host');
      return;
    }
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith('/api/')) {
      await api(req, res, pathname);
      return;
    }
    serveStatic(res, pathname);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Something went wrong.';
    const status = errorStatus(err);
    if (!res.headersSent) json(res, status, { error: message });
    else res.end();
  }
}
