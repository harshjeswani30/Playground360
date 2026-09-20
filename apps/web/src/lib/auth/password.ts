import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * Password hashing.
 *
 * Argon2id is the primary algorithm: it is the current password-hashing
 * competition winner and resists both GPU and side-channel attacks. It is a
 * native module, so it is imported lazily — a machine that cannot build it
 * (some CI images, some Windows setups without build tools) falls back to
 * scrypt, which ships with Node and is still a memory-hard KDF.
 *
 * Stored hashes are self-describing (`$argon2id$…` vs `scrypt$…`), so a
 * deployment can move between the two without invalidating existing passwords,
 * and `needsRehash` upgrades a scrypt hash to Argon2id on the next sign-in.
 */

type Argon2Module = {
  hash: (password: string, options?: Record<string, unknown>) => Promise<string>;
  verify: (hash: string, password: string, options?: Record<string, unknown>) => Promise<boolean>;
  argon2id: number;
};

let argon2Promise: Promise<Argon2Module | null> | null = null;

async function loadArgon2(): Promise<Argon2Module | null> {
  argon2Promise ??= import('argon2')
    .then((module) => (module.default ?? module) as unknown as Argon2Module)
    .catch(() => {
      // eslint-disable-next-line no-console
      console.warn(
        '[auth] argon2 is unavailable; falling back to scrypt. Install build tools for the stronger KDF.',
      );
      return null;
    });
  return argon2Promise;
}

/**
 * OWASP-recommended Argon2id parameters (2024): 19 MiB memory, 2 iterations,
 * 1 degree of parallelism. Memory cost is the dominant defence against
 * GPU-based cracking.
 */
const ARGON2_OPTIONS = {
  type: 2, // argon2id
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const argon2 = await loadArgon2();
  if (argon2) return argon2.hash(password, ARGON2_OPTIONS);

  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export async function verifyPassword(hash: string | null | undefined, password: string): Promise<boolean> {
  if (!hash) {
    // Still burn comparable time so a missing-password account is not
    // distinguishable from a wrong password by response timing.
    await hashPassword(password).catch(() => undefined);
    return false;
  }

  try {
    if (hash.startsWith('$argon2')) {
      const argon2 = await loadArgon2();
      if (!argon2) return false;
      return await argon2.verify(hash, password);
    }

    if (hash.startsWith('scrypt$')) {
      const [, nRaw, rRaw, pRaw, saltRaw, keyRaw] = hash.split('$');
      if (!nRaw || !rRaw || !pRaw || !saltRaw || !keyRaw) return false;

      const salt = Buffer.from(saltRaw, 'base64');
      const expected = Buffer.from(keyRaw, 'base64');
      const derived = scryptSync(password, salt, expected.length, {
        N: Number(nRaw),
        r: Number(rRaw),
        p: Number(pRaw),
      });

      return derived.length === expected.length && timingSafeEqual(derived, expected);
    }

    return false;
  } catch {
    // A malformed or corrupt hash must read as "wrong password", never as an
    // error that could leak which accounts exist.
    return false;
  }
}

/** True when a stored hash should be upgraded on the next successful sign-in. */
export function needsRehash(hash: string | null | undefined): boolean {
  if (!hash) return false;
  return !hash.startsWith('$argon2id$');
}
