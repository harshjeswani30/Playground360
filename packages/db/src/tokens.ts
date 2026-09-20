import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Token hashing for invitations, email verification and password reset.
 *
 * Only the SHA-256 hash is stored. The raw token exists solely in the URL that
 * was emailed, so a database disclosure cannot be replayed into account
 * takeover (§48). SHA-256 (not Argon2) is correct here because these tokens are
 * 256-bit random values — they have no low-entropy search space to protect.
 */

/** 32 random bytes, hex encoded. */
export function generateRawToken(bytes = 32): string {
  return randomBytes(bytes).toString('hex');
}

export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function verifyTokenHash(rawToken: string, storedHash: string): boolean {
  const computed = Buffer.from(hashToken(rawToken), 'hex');
  let stored: Buffer;
  try {
    stored = Buffer.from(storedHash, 'hex');
  } catch {
    return false;
  }
  if (computed.length !== stored.length) return false;
  return timingSafeEqual(computed, stored);
}

/**
 * Hashes an IP address before it is stored.
 *
 * Rate limiting and audit trails need to distinguish callers, not identify
 * them. Salting with the app secret means the stored value is useless for
 * cross-referencing outside this deployment.
 */
export function hashIp(ip: string | null | undefined, salt = process.env.AUTH_SECRET ?? 'dev'): string {
  if (!ip) return 'unknown';
  return createHash('sha256').update(`${salt}:${ip}`, 'utf8').digest('hex').slice(0, 32);
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}
