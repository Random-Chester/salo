import crypto from 'node:crypto';
import type { OwnerCredentials } from '../src/lib/types.ts';

/** Long enough to matter, short enough to type on a phone. */
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;

export const SESSION_COOKIE = 'salo_owner';
/** A month, so the owner is not signing in before every shift. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const KEY_LENGTH = 64;

/** scrypt with a per-password salt: a copied db.json does not hand over the password. */
export function hashPassword(password: string): OwnerCredentials {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: crypto.scryptSync(password, salt, KEY_LENGTH).toString('hex') };
}

export function verifyPassword(owner: OwnerCredentials | undefined, password: string): boolean {
  if (!owner?.salt || !owner.hash) return false;
  const expected = Buffer.from(owner.hash, 'hex');
  if (!expected.length) return false;
  let given: Buffer;
  try {
    given = crypto.scryptSync(password, owner.salt, expected.length);
  } catch {
    return false;
  }
  return crypto.timingSafeEqual(expected, given);
}

function sign(secret: string, expiresAt: number): string {
  return crypto.createHmac('sha256', secret).update(`owner|${expiresAt}`).digest('hex');
}

/** The cookie is the session: an expiry, signed with a key that never leaves the server. */
export function issueSession(secret: string, now = Date.now()): string {
  const expiresAt = now + SESSION_TTL_MS;
  return `${expiresAt}.${sign(secret, expiresAt)}`;
}

export function sessionValid(secret: string | undefined, value: string | undefined, now = Date.now()): boolean {
  if (!secret || !value) return false;
  const dot = value.indexOf('.');
  if (dot < 1) return false;
  const expiresAt = Number(value.slice(0, dot));
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;
  const expected = Buffer.from(sign(secret, expiresAt), 'hex');
  const given = Buffer.from(value.slice(dot + 1), 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

export function readCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 1) continue;
    out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}

/** HttpOnly so a script cannot read it; Strict because nothing outside Salo needs it. */
export function sessionCookie(value: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure ? '; Secure' : ''}`;
}

export function clearSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
}
