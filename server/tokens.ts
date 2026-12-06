import crypto from 'node:crypto';

/**
 * Signed, single-purpose links. The token names its business and is signed with that
 * business's secret, so a link keeps working whichever business happens to be selected,
 * and cannot be forged or reused for a different shift/person. `subject` is a staff id,
 * or the literal "group" for the one-tap link the owner drops into Viber/Messenger.
 */
export function makeToken(secret: string, businessId: string, shiftId: string, subject: string, days = 14): string {
  const exp = Date.now() + days * 86_400_000;
  const payload = `${businessId}|${shiftId}|${subject}|${exp}`;
  const encoded = Buffer.from(payload, 'utf8').toString('base64url');
  return `${encoded}.${sign(secret, encoded)}`;
}

export interface TokenPayload {
  businessId: string;
  shiftId: string;
  subject: string;
  exp: number;
}

/** The business id a token claims. Only a lookup hint until readToken() checks the signature. */
export function tokenBusinessId(token: string): string | null {
  return payloadParts(token)[0] ?? null;
}

export function readToken(secret: string, token: string): TokenPayload | null {
  const [encoded, mac] = token.split('.');
  if (!encoded || !mac) return null;
  const expected = sign(secret, encoded);
  if (mac.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;

  const [businessId, shiftId, subject, exp] = payloadParts(token);
  if (!businessId || !shiftId || !subject) return null;
  const expiresAt = Number(exp);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return null;
  return { businessId, shiftId, subject, exp: expiresAt };
}

/** Four fields, or nothing: older three-field tokens are treated as invalid and re-minted. */
function payloadParts(token: string): string[] {
  const encoded = token.split('.')[0];
  if (!encoded) return [];
  try {
    const parts = Buffer.from(encoded, 'base64url').toString('utf8').split('|');
    return parts.length === 4 ? parts : [];
  } catch {
    return [];
  }
}

function sign(secret: string, input: string): string {
  return crypto.createHmac('sha256', secret).update(input).digest('base64url').slice(0, 22);
}
