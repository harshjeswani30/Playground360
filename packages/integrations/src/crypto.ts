import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Token encryption at rest (§30).
 *
 * OAuth refresh tokens are long-lived credentials that grant access to a
 * user's real Microsoft or Google account. They are never stored in plaintext:
 * every value written to `integration_connections` passes through
 * `sealToken` and every value read back through `openToken`.
 *
 * AES-256-GCM is used because it authenticates as well as encrypts — a
 * tampered ciphertext fails to open rather than decrypting to garbage that we
 * would then send to a provider as a bearer token.
 *
 * The key is derived from `INTEGRATION_ENCRYPTION_KEY` (or, failing that, a
 * documented fallback to `AUTH_SECRET`) so a deployment cannot silently run
 * with no encryption at all: `assertEncryptionConfigured()` is called at boot.
 */

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Version prefix so a future key rotation can tell ciphertexts apart. */
const VERSION = 'v1';

let cachedKey: Buffer | null = null;

function encryptionSecret(): string {
  const explicit = process.env.INTEGRATION_ENCRYPTION_KEY?.trim();
  if (explicit) return explicit;

  const fallback = process.env.AUTH_SECRET?.trim();
  if (fallback) return fallback;

  throw new Error(
    'No token encryption key is configured. Set INTEGRATION_ENCRYPTION_KEY (recommended) ' +
      'or AUTH_SECRET before connecting an integration.',
  );
}

function key(): Buffer {
  if (cachedKey) return cachedKey;
  // A salt-free SHA-256 of the secret is correct here: the secret is a
  // high-entropy value from configuration, not a user password, so there is no
  // dictionary to defend against and no per-record salt to store.
  cachedKey = createHash('sha256').update(encryptionSecret(), 'utf8').digest();
  return cachedKey;
}

/** Throws with a clear message when no key material is configured. */
export function assertEncryptionConfigured(): void {
  encryptionSecret();
}

/** Resets the memoised key. Tests only. */
export function resetEncryptionKeyCache(): void {
  cachedKey = null;
}

/**
 * Encrypts a secret for storage.
 *
 * Output format: `v1.<iv>.<tag>.<ciphertext>`, all base64url. Self-describing
 * so the column stays a plain string and a future algorithm change is a
 * version bump rather than a migration.
 */
export function sealToken(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

/**
 * Decrypts a stored secret.
 *
 * Throws when the value is not in our format or fails authentication — a
 * corrupted token must surface as a re-authorization prompt, never as a
 * silent string of garbage sent upstream.
 */
export function openToken(sealed: string): string {
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Stored token is not in the expected sealed format.');
  }

  const iv = Buffer.from(parts[1]!, 'base64url');
  const tag = Buffer.from(parts[2]!, 'base64url');
  const ciphertext = Buffer.from(parts[3]!, 'base64url');

  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error('Stored token has a malformed IV or authentication tag.');
  }

  const decipher = createDecipheriv(ALGORITHM, key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/** True when a value looks like it came from `sealToken`. Never throws. */
export function isSealedToken(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(`${VERSION}.`) && value.split('.').length === 4;
}

/**
 * Constant-time comparison for webhook signatures and OAuth state.
 *
 * Length is compared first because `timingSafeEqual` throws on a length
 * mismatch, and the length itself is not a secret here.
 */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
